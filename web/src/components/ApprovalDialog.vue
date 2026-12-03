<script setup lang="ts">
import ErrorNotice from '@/components/app/ErrorNotice.vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { ApiError } from '@/api/problem'
import type { Approval, ApprovalKind } from '@/api/types'
import FormField from '@/components/app/FormField.vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { useApprovalRulesStore } from '@/stores/approvalRules'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import { toMinor } from '@/utils/checkin'
import { formatMoney } from '@/utils/format'

/**
 * The shared "Approval" dialog: every correction (adjustment, reversal, void, refund) needs the approver's own
 * credentials. The approver may be the person who is signed in (their email is prefilled) or someone else.
 * It is a Dialog (focus stays inside, Escape cancels); a click outside does not close it, so a typed password is not lost by a slip.
 * The password lives only in this component's state: it is handed to `approve` once and cleared, never stored.
 *
 * It says the rule of the property for the correction it asks for (docs/architecture/32-distinct-approver.md): `kind` names the kind of approval and `amount`, when the screen knows it, the amount of the
 * correction. When the rule asks for someone other than the person who is signed in, their email is not prefilled; a tenant administrator is the exception and the line says so.
 *
 * `own` is the flag Own of the server's approval request (internal/iam/approval.go Verify): the use case lets the person who acts approve their own without a password, and the screen passes it
 * only when that person holds the approver permission. Then, when the rule in force for the kind and the amount does not ask for someone else (FREE, or DISTINCT_ABOVE with the amount at or
 * under the limit; asksForSomeoneElse in internal/iam/approvalrules.go), the server does not look at credentials: the fields are hidden and the button emits `approveOwn`. If the server still
 * answers APPROVAL_REQUIRED (the rule changed meanwhile), the fields come back at once with a short line, the rules are read again, and the person approves again with credentials; the screen
 * keeps everything else it asked for. `ownRefused` opens the dialog in that state at once: a screen that closed it after an own approval and got APPROVAL_REQUIRED back opens it again with it.
 */
const props = defineProps<{
  title: string
  message?: string
  busy?: boolean
  error?: ApiError | null
  kind?: ApprovalKind
  amount?: string
  own?: boolean
  ownRefused?: boolean
}>()
const emit = defineEmits<{ approve: [approval: Approval]; approveOwn: []; cancel: [] }>()

const auth = useAuthStore()
const properties = usePropertyStore()
const rules = useApprovalRulesStore()
const ownEmail = auth.me?.user.email ?? ''
const email = ref(ownEmail)
const touched = ref(false)
const isAdmin = computed(() => auth.me?.user.is_tenant_admin === true)
const password = ref('')
const passwordBox = ref<{ $el: HTMLInputElement } | null>(null)

// What the rule says for this correction: `none` (free), `distinct` (always someone else), `above` (someone else, the amount is above the limit), `within` (the person may approve their own, the amount
// is not above the limit) or `limit` (the rule has a limit and the screen does not know the amount).
const rule = computed(() => rules.ruleOf(props.kind))
const line = computed<{ mode: 'none' | 'distinct' | 'above' | 'within' | 'limit'; limit: string }>(() => {
  const r = rule.value
  if (!r || r.rule === 'FREE') return { mode: 'none', limit: '' }
  if (r.rule === 'DISTINCT') return { mode: 'distinct', limit: '' }
  const limit = formatMoney(r.threshold)
  if (props.amount === undefined) return { mode: 'limit', limit }
  return { mode: toMinor(props.amount, 3) > toMinor(r.threshold, 3) ? 'above' : 'within', limit }
})
const asksOther = computed(() => line.value.mode === 'distinct' || line.value.mode === 'above')

// The server refused an approval without credentials (APPROVAL_REQUIRED): from then on the fields are shown, whatever the rules read here say.
const refused = ref(props.ownRefused === true)
// No credentials are needed: the use case lets the person approve their own, the rule of the kind is known, and it does not ask for someone else for this amount (an unknown amount under a
// limit is not enough).
const selfOnly = computed(() => props.own === true && !refused.value && rule.value !== undefined && (line.value.mode === 'none' || line.value.mode === 'within'))

// The email is the person's own unless the rule asks for someone else (an administrator keeps theirs: they may approve their own, and it is recorded).
function settleEmail(): void {
  if (!touched.value && asksOther.value && !isAdmin.value) email.value = ''
}
watch(asksOther, settleEmail)
onMounted(() => {
  if (properties.currentId !== null) void rules.load(properties.currentId).then(settleEmail)
  settleEmail()
})

// The fallback: the fields come back with a line that says why, the rules are read again (the email follows them) and the password is focused.
watch(() => props.error, (e) => {
  if (e?.code !== 'APPROVAL_REQUIRED' || !selfOnly.value) return
  refused.value = true
  if (properties.currentId !== null) void rules.load(properties.currentId, true).then(settleEmail)
  void nextTick(() => passwordBox.value?.$el.focus())
})

// The password is where the approver starts typing (the e-mail is usually prefilled).
function focusPassword(event: Event): void {
  if (selfOnly.value) return // no field: the dialog focuses its first button
  event.preventDefault()
  passwordBox.value?.$el.focus()
}

function submit(): void {
  if (selfOnly.value) {
    emit('approveOwn')
    return
  }
  const approval = { email: email.value.trim(), password: password.value }
  password.value = ''
  emit('approve', approval)
}

function cancel(): void {
  password.value = ''
  emit('cancel')
}
</script>

<template>
  <Dialog :open="true" @update:open="(value) => { if (!value) cancel() }">
    <DialogContent class="max-w-md p-5" @open-auto-focus="focusPassword" @interact-outside.prevent>
      <form novalidate data-testid="approval-dialog" @submit.prevent="submit">
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription class="mb-3 mt-1">{{ selfOnly ? t('approval.own') : (message ?? t('approval.message')) }}</DialogDescription>
        <p v-if="line.mode !== 'none'" class="mb-3 rounded-md border border-border bg-muted px-3 py-2 text-sm" data-testid="approval-rule" :data-rule="line.mode">
          <template v-if="line.mode === 'within'">{{ t('approval.rule.within', { limit: line.limit }) }}</template>
          <template v-else-if="line.mode === 'limit'">{{ t('approval.rule.limit', { limit: line.limit }) }}</template>
          <template v-else-if="isAdmin">{{ line.mode === 'above' ? t('approval.rule.aboveAdmin', { limit: line.limit }) : t('approval.rule.distinctAdmin') }}</template>
          <template v-else>{{ line.mode === 'above' ? t('approval.rule.above', { limit: line.limit }) : t('approval.rule.distinct') }}</template>
        </p>
        <p v-if="refused" class="mb-3 rounded-md border border-border bg-muted px-3 py-2 text-sm" role="alert" data-testid="approval-refused">{{ t('approval.ownRefused') }}</p>
        <ErrorNotice v-if="error && !(refused && error.code === 'APPROVAL_REQUIRED')" :error="error" inline data-testid="approval-error">
          <p v-if="error.code === 'APPROVAL_SAME_USER'" class="m-0 mt-1 text-sm" data-testid="approval-same-user">
            {{ error.context.threshold ? t('approval.rule.above', { limit: formatMoney(String(error.context.threshold)) }) : t('approval.rule.distinct') }}
          </p>
        </ErrorNotice>
        <div v-if="!selfOnly" class="flex flex-col gap-3">
          <FormField :label="t('approval.email')">
            <template #default="{ id }"><Input :id="id" v-model="email" name="approval_email" type="email" autocomplete="off" @input="touched = true" /></template>
          </FormField>
          <FormField :label="t('approval.password')">
            <template #default="{ id }"><Input :id="id" ref="passwordBox" v-model="password" name="approval_password" type="password" autocomplete="off" /></template>
          </FormField>
        </div>
        <div class="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" data-testid="approval-cancel" @click="cancel">{{ t('common.cancel') }}</Button>
          <Button type="submit" :disabled="busy || (!selfOnly && (!email || !password))" data-testid="approval-submit">{{ t('approval.approve') }}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>
</template>
