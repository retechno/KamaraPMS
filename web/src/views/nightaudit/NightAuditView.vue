<script setup lang="ts">
import { CheckCircle2, RefreshCw, Wallet } from 'lucide-vue-next'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { api } from '@/api/client'
import { ApiError } from '@/api/problem'
import type { CheckOutResult, NightAuditPackManifest, NightAuditPreview, NightAuditResult, StayDetail } from '@/api/types'
import DataTable, { type Column } from '@/components/app/DataTable.vue'
import ReadinessFindings from '@/components/accounting/ReadinessFindings.vue'
import ErrorNotice from '@/components/app/ErrorNotice.vue'
import type { RowAction } from '@/components/app/rowActions'
import FormField from '@/components/app/FormField.vue'
import KpiCard from '@/components/app/KpiCard.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import StepCard from '@/components/app/StepCard.vue'
import CheckOutWizard from '@/components/CheckOutWizard.vue'
import StayActions from '@/components/StayActions.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/composables/useToast'
import { t, te } from '@/i18n'
import { labelOf } from '@/i18n/labels'
import { methodName } from '@/views/reports/day/dayLabels'
import { openPdf } from '@/utils/documents'
import { findingText } from '@/utils/findings'
import { useAuthStore } from '@/stores/auth'
import { useNightAuditStore } from '@/stores/nightAudit'
import { usePropertyStore } from '@/stores/property'
import { formatBalance } from '@/utils/format'
import { actionLabelKey, actionVariant, owesAtCheckOut } from '@/utils/inHouse'
import { chargeIssueCount, pendingSteps, type AuditStep } from '@/utils/nightAuditReadiness'

const auth = useAuthStore()
const property = usePropertyStore()
const audit = useNightAuditStore()
const route = useRoute()

const preview = ref<NightAuditPreview | null>(null)
const result = ref<NightAuditResult | null>(null)
/** The pack the run just built, read back from the archive for who may read it. */
const pack = ref<NightAuditPackManifest | null>(null)
const error = ref<ApiError | null>(null)
/** The failure of the run itself stays on the page: closing the day is the one refusal that has to be read and acted on, where the steps below show what blocks it. The other failures are toasts. */
const failedRun = ref(false)
const notice = ref('')
const busy = ref(false)
const confirmRun = ref(false)
const noShow = reactive({ selected: [] as number[], confirm: false, reason: '' })

const pid = computed(() => property.currentId)
const can = (p: string) => auth.can(p, pid.value)
const packOk = computed(() => pack.value?.sections.filter((s) => s.status === 'OK').length ?? 0)

async function loadPack(date: string): Promise<void> {
  const propertyId = pid.value
  pack.value = null
  if (propertyId === null || !can('nightaudit.pack_view')) return
  try {
    const { data } = await api.GET('/api/v1/properties/{propertyId}/night-audit/packs/{date}', { params: { path: { propertyId, date } } })
    pack.value = (data as NightAuditPackManifest | undefined) ?? null
  } catch {
    pack.value = null // the result of the close stands without it
  }
}

async function packPdf(): Promise<void> {
  if (pid.value === null || !pack.value) return
  try {
    await openPdf(`/api/v1/properties/${pid.value}/night-audit/packs/${pack.value.business_date}.pdf`)
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
    failedRun.value = false
  }
}
const blockers = computed(() => preview.value?.blockers)
const arrivals = computed(() => blockers.value?.unresolved_arrivals ?? [])
const departures = computed(() => blockers.value?.unresolved_departures ?? [])
const accountingBlockers = computed(() => blockers.value?.accounting_readiness ?? [])
const outletBlockers = computed(() => blockers.value?.outlet_bills ?? [])
const stockBlockers = computed(() => blockers.value?.stock ?? [])
const openShifts = computed(() => blockers.value?.open_shifts ?? [])
/** Where a stock finding is dealt with: a count in the counts, a sale that failed to come off the stock in the costing page (its queue: retry or cancel), the amenities in theirs, the rest on the inventory home. */
const stockLink = (code: string): string => (code === 'INVENTORY_COUNT_OPEN' ? '/inventory/counts' : code === 'INVENTORY_QUEUE_FAILED' ? '/inventory/costing' : code.startsWith('AMENITY') ? '/inventory/amenities' : '/inventory')
const chargeIssues = computed(() => chargeIssueCount(preview.value))
/** Why the day cannot close, in the order of the steps, each one a link to its step: the one list that stands above the button. */
const reasons = computed(() => {
  const p = preview.value
  if (!p) return []
  const list: { id: AuditStep; label: string }[] = []
  if (p.time_guard_ok === false) list.push({ id: 'guard', label: t('nightAudit.reasonGuard') })
  if (arrivals.value.length) list.push({ id: 'arrivals', label: t('nightAudit.reasonArrivals', { n: arrivals.value.length }) })
  if (departures.value.length) list.push({ id: 'departures', label: t('nightAudit.reasonDepartures', { n: departures.value.length }) })
  if (chargeIssues.value) list.push({ id: 'charges', label: t('nightAudit.reasonCharges', { n: chargeIssues.value }) })
  if (openShifts.value.length) list.push({ id: 'shifts', label: t('nightAudit.reasonShifts', { n: openShifts.value.length }) })
  return list
})
const someSelected = computed(() => noShow.selected.length > 0 && noShow.selected.length < arrivals.value.length)
const allSelected = computed(() => arrivals.value.length > 0 && noShow.selected.length === arrivals.value.length)

// How many steps still need someone: the clock, the arrivals, the departures, the room charges and the cashier shifts. The chip of the top bar and the Today card say the same, from the same rule.
const attention = computed(() => pendingSteps(preview.value).count)

/** Marking no-shows needs nightaudit.no_show (internal/nightaudit/service.go NoShows): without it there is nothing to tick, so no boxes and no "select all". */
const canNoShow = computed(() => can('nightaudit.no_show'))
const arrivalColumns = computed<Column<(typeof arrivals.value)[number]>[]>(() => [
  ...(canNoShow.value ? [{ key: 'select', label: '', class: 'w-8' }] : []),
  { key: 'confirmation_number', label: t('nightAudit.reservation') },
  { key: 'guest', label: t('nightAudit.guest') },
  { key: 'room_type', label: t('nightAudit.room') },
  { key: 'arrival_date', label: t('nightAudit.arrival'), format: 'date' as const },
])
const departureColumns = computed<Column<(typeof departures.value)[number]>[]>(() => [
  { key: 'stay_number', label: t('nightAudit.stay') },
  { key: 'guest', label: t('nightAudit.guest') },
  { key: 'room', label: t('nightAudit.room') },
  { key: 'departure_date', label: t('nightAudit.departure'), format: 'date' as const },
  { key: 'balance', label: t('nightAudit.balance'), align: 'right' as const, card: 'money' as const },
  ...(can('frontdesk.checkout') || can('reservation.update') ? [{ key: 'actions', label: t('nightAudit.actions'), align: 'right' as const }] : []),
])

// ---- the unfinished departures: the check-out and the extension are done here, in a sheet, and the steps are read again after
type Departure = NonNullable<NightAuditPreview['blockers']['unresolved_departures']>[number]
type Work = 'checkout' | 'extend'
const work = ref<{ kind: Work; row: Departure; detail: StayDetail | null } | null>(null)
const opening = ref(false)
const workOpen = computed({
  get: () => !!work.value?.detail,
  set: (v: boolean) => {
    if (!v) work.value = null
  },
})

const balanceText = (d: Departure): string => (!d.balance ? '—' : d.balance.status === 'NO_FOLIO' ? t('today.noFolio') : formatBalance(d.balance.amount)) // a preview without a balance (an older server) shows a dash

/** The actions of a row of the table and of its card: the check-out is the main one (its label and look say that the guest owes money), the extension is next to it, or in the menu on a phone. */
function departureActions(d: Departure): RowAction[] {
  const acts: RowAction[] = []
  if (can('frontdesk.checkout')) {
    const owes = owesAtCheckOut(d)
    acts.push({
      key: 'checkOut', label: t(actionLabelKey('checkOut', d)), primary: true, variant: actionVariant('checkOut', d), icon: owes ? Wallet : undefined, iconClass: 'text-warning-text',
      disabled: opening.value, testId: `check-out-${d.stay_id}`, onSelect: () => void openWork('checkout', d),
    })
  }
  if (can('reservation.update')) {
    acts.push({ key: 'extend', label: t('frontDesk.inHouse.action.extend'), primary: true, disabled: opening.value, testId: `extend-${d.stay_id}`, onSelect: () => void openWork('extend', d) })
  }
  return acts
}

async function readStay(row: Departure): Promise<StayDetail | null> {
  const propertyId = pid.value
  if (propertyId === null) return null
  const { data } = await api.GET('/api/v1/properties/{propertyId}/stays/{id}', { params: { path: { propertyId, id: row.stay_id } } })
  return data ?? null
}

async function openWork(kind: Work, row: Departure): Promise<void> {
  opening.value = true
  try {
    const detail = await readStay(row)
    if (!detail) throw new Error('no stay')
    work.value = { kind, row, detail }
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : t('today.stayNotLoaded'))
  } finally {
    opening.value = false
  }
}

/** The stay changed under the sheet (a conflict): the stay in the sheet and the steps are read again; the error stays where it was shown. */
async function reread(): Promise<void> {
  const current = work.value
  if (current) {
    try {
      const detail = await readStay(current.row)
      if (detail && work.value === current) work.value = { ...current, detail }
    } catch {
      // the sheet keeps what it has; the failure that brought us here is on screen
    }
  }
  await load()
}

async function checkedOut(r: CheckOutResult): Promise<void> {
  work.value = null
  toast.success(t('stay.checkedOut', { n: r.posted_room_charges.length }))
  await load()
}

async function changed(message: string): Promise<void> {
  if (!message) return reread() // a conflict: nothing was changed
  work.value = null
  toast.success(message)
  await load()
}

async function load(): Promise<void> {
  const propertyId = pid.value
  if (propertyId === null || !can('nightaudit.run')) return
  busy.value = true
  try {
    const { data } = await api.GET('/api/v1/properties/{propertyId}/night-audit/preview', { params: { path: { propertyId } } })
    preview.value = data ?? null
    audit.set(propertyId, preview.value) // the chip and the Today card read what this page has just read
    void scrollToStep()
    // The selection offered is what the staff sees now; a line that has gone is dropped.
    noShow.selected = noShow.selected.filter((id) => arrivals.value.some((a) => a.reservation_room_id === id))
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
  } finally {
    busy.value = false
  }
}

/** A link from the chip or from Today leads to the first step that needs someone (#arrivals, #departures, #charges, #guard). */
let scrolled = false
async function scrollToStep(): Promise<void> {
  const id = route.hash.replace(/^#/, '')
  if (!id || scrolled) return
  scrolled = true // once: a refresh does not pull the page back
  await nextTick()
  document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
}
/** Why a night cannot be charged, or a posted night should not exist (internal/expected), in words; a code without a text stays as it is. */
// a charge error may come without a reason (optional in the API): nothing is written then, as before
const chargeReason = (code?: string): string => (!code ? '' : te(`nightAudit.chargeReason.${code}`) ? t(`nightAudit.chargeReason.${code}`) : code)
/** A reason above the run button leads to its step on this same page: the router does not scroll, and a link to the hash the address already has does not even navigate. */
function showStep(id: AuditStep): void {
  document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
}

function toggleAll(): void {
  noShow.selected = allSelected.value ? [] : arrivals.value.map((a) => a.reservation_room_id)
}

async function markNoShows(): Promise<void> {
  const propertyId = pid.value
  if (propertyId === null || !preview.value) return
  busy.value = true
  error.value = null
  failedRun.value = false
  notice.value = ''
  try {
    const { data } = await api.POST('/api/v1/properties/{propertyId}/night-audit/no-shows', {
      params: { path: { propertyId } },
      body: { business_date: preview.value.business_date, reservation_room_ids: noShow.selected, confirm: noShow.confirm, reason: noShow.reason || undefined },
    })
    notice.value = t('nightAudit.marked', { n: data?.marked.length ?? 0 })
    noShow.selected = []
    noShow.confirm = false
    noShow.reason = ''
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
  } finally {
    busy.value = false
  }
  await load() // after a NO_SHOW_SET_CHANGED the list is refreshed, nothing was marked
}

async function run(): Promise<void> {
  const propertyId = pid.value
  if (propertyId === null || !preview.value) return
  busy.value = true
  error.value = null
  failedRun.value = true
  notice.value = ''
  try {
    const { data } = await api.POST('/api/v1/properties/{propertyId}/night-audit/run', {
      params: { path: { propertyId } }, body: { business_date: preview.value.business_date },
    })
    result.value = data ?? null
    confirmRun.value = false
    if (data) await loadPack(data.closed_business_date)
    await property.refreshClock()
    await load()
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
    confirmRun.value = false
    await load()
  } finally {
    busy.value = false
  }
}

watch(pid, () => {
  preview.value = null
  result.value = null
  pack.value = null
  void load()
}, { immediate: true })
</script>

<template>
  <PageHeader :title="t('nightAudit.title')">
    <template v-if="preview" #marks>
      <Badge variant="secondary" data-testid="audit-date">{{ $date(preview.business_date) }}</Badge>
      <Badge v-if="!result" :variant="attention ? 'warning' : 'success'" data-testid="readiness">
        {{ attention ? t('nightAudit.notReady', { n: attention }) : t('nightAudit.ready') }}
      </Badge>
    </template>
    <template #actions>
      <Button variant="outline" size="sm" :disabled="busy" data-testid="refresh" @click="load">
        <RefreshCw :class="busy && 'animate-spin'" />{{ t('common.refresh') }}
      </Button>
    </template>
  </PageHeader>

  <ErrorNotice :error="error" :inline="failedRun" />
  <p v-if="notice" class="notice" role="status" data-testid="notice">{{ notice }}</p>
  <p v-if="pid === null" class="muted">{{ t('nightAudit.selectProperty') }}</p>
  <p v-else-if="!can('nightaudit.run')" class="muted" data-testid="no-access">{{ t('nightAudit.noAccess') }}</p>

  <template v-else>
    <Card v-if="result" class="mb-4 border-success/40" data-testid="result">
      <CardHeader class="flex-row items-center gap-3">
        <CheckCircle2 class="size-6 text-success-text" aria-hidden="true" />
        <div>
          <CardTitle>{{ t('nightAudit.closedTitle', { date: $date(result.closed_business_date) }) }}</CardTitle>
          <p class="m-0 mt-0.5 text-sm text-muted-foreground">
            {{ t('nightAudit.newDateIs') }} <strong class="text-foreground" data-testid="new-date">{{ $date(result.new_business_date) }}</strong>. {{ t('nightAudit.chargesPosted', { n: result.room_charges_posted }) }}
          </p>
        </div>
      </CardHeader>
      <CardContent>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3" data-testid="summary">
          <KpiCard
            :label="t('nightAudit.occupied')"
            :value="$percent(result.summary.occupancy_percent)"
            :hint="t('nightAudit.occupiedValue', { occupied: result.summary.rooms.occupied, available: result.summary.rooms.total - result.summary.rooms.out_of_order, pct: $percent(result.summary.occupancy_percent) })"
          />
          <KpiCard :label="t('nightAudit.movements')" :value="`${result.summary.arrivals} / ${result.summary.departures} / ${result.summary.no_shows}`" />
          <KpiCard :label="t('nightAudit.revenue')" :value="$money(result.summary.room_revenue.net)" />
          <KpiCard :label="t('nightAudit.adr')" :value="$money(result.summary.adr)" />
          <KpiCard :label="t('nightAudit.revpar')" :value="$money(result.summary.revpar)" />
          <KpiCard v-for="m in result.summary.payments_by_method" :key="m.method" :label="t('nightAudit.payments', { method: methodName(m.method) })" :value="$money(m.net)" />
        </div>
        <div v-if="pack" class="mt-4 flex flex-wrap items-center gap-3 border-t pt-3 text-sm" data-testid="pack">
          <strong>{{ t('nightAudit.packTitle') }}</strong>
          <Badge :variant="pack.status === 'COMPLETE' ? 'success' : 'warning'" data-testid="pack-status">{{ pack.status === 'COMPLETE' ? t('nightAudit.packComplete') : t('nightAudit.packPartial') }}</Badge>
          <span class="text-muted-foreground">{{ t('nightAudit.packSections', { ok: packOk, n: pack.sections.length }) }} · {{ t('nightAudit.packBuilt', { ms: pack.build_ms }) }}</span>
          <span class="text-muted-foreground" data-testid="pack-mail">
            {{ pack.email_enabled ? t('nightAudit.packMailQueued', { n: pack.mail_queued + pack.mail_sent + pack.mail_failed }) : t('nightAudit.packMailOff') }}
          </span>
          <span class="ml-auto flex gap-2">
            <Button variant="outline" size="sm" data-testid="pack-pdf" @click="packPdf">{{ t('nightAudit.packPdf') }}</Button>
            <Button variant="outline" size="sm" as-child><RouterLink to="/night-audit/archive" data-testid="pack-archive">{{ t('nightAudit.packOpen') }}</RouterLink></Button>
          </span>
        </div>
      </CardContent>
    </Card>

    <template v-if="preview">
      <StepCard :step="1" :title="t('nightAudit.stepTime')" :state="preview.time_guard_ok ? 'ok' : 'blocked'" id="guard" data-testid="guard">
        <p v-if="preview.time_guard_ok" class="m-0 text-sm">{{ t('nightAudit.timeOk') }}</p>
        <p v-else class="alert warning m-0" data-testid="too-early">
          {{ t('nightAudit.tooEarly', { from: $dateTime(preview.night_audit_allowed_from), now: $dateTime(preview.property_local_time) }) }}
        </p>
      </StepCard>

      <StepCard :step="2" :title="t('nightAudit.stepArrivals')" :state="arrivals.length ? 'blocked' : 'ok'" :summary="`(${arrivals.length})`" id="arrivals" data-testid="arrivals">
        <p v-if="!arrivals.length" class="m-0 text-sm text-muted-foreground" data-testid="no-arrivals">{{ t('nightAudit.allArrived') }}</p>
        <template v-else>
          <p class="mb-3 mt-0 text-sm text-muted-foreground">
            {{ t('nightAudit.arrivalsHelpBefore') }} <RouterLink to="/arrivals">{{ t('frontDesk.page.arrivals') }}</RouterLink>{{ t('nightAudit.arrivalsHelpAfter') }}
          </p>
          <DataTable :columns="arrivalColumns" :rows="arrivals" row-key="reservation_room_id" :row-test-id="(a) => `arrival-${a.reservation_room_id}`">
            <template #header-select>
              <Checkbox :model-value="allSelected" :indeterminate="someSelected" :aria-label="t('nightAudit.selectAll')" data-testid="select-all" @change="toggleAll" />
            </template>
            <template #cell-select="{ row }">
              <Checkbox v-model="noShow.selected" :value="row.reservation_room_id" :aria-label="t('nightAudit.selectOne', { number: row.confirmation_number })" />
            </template>
            <template #cell-confirmation_number="{ row }"><RouterLink :to="`/reservations/${row.reservation_id}`">{{ row.confirmation_number }}</RouterLink></template>
            <template #cell-room_type="{ row }">{{ row.room_type }}<template v-if="row.room"> · {{ row.room }}</template></template>
          </DataTable>
          <form v-if="canNoShow" class="mt-4 flex flex-wrap items-end gap-4" novalidate data-testid="noshow-form" @submit.prevent="markNoShows">
            <FormField class="min-w-56 flex-1" :label="t('nightAudit.noShowReason')">
              <template #default="{ id }"><Input :id="id" v-model="noShow.reason" name="reason" maxlength="500" /></template>
            </FormField>
            <Checkbox v-model="noShow.confirm" name="confirm" label-class="pb-2 text-sm">{{ t('nightAudit.noShowConfirm') }}</Checkbox>
            <Button type="submit" variant="outline" :disabled="busy || !noShow.selected.length || !noShow.confirm" data-testid="mark-no-shows">
              {{ t('nightAudit.markNoShow', { n: noShow.selected.length }) }}
            </Button>
          </form>
        </template>
      </StepCard>

      <StepCard :step="3" :title="t('nightAudit.stepDepartures')" :state="departures.length ? 'blocked' : 'ok'" :summary="`(${departures.length})`" id="departures" data-testid="departures">
        <p v-if="!departures.length" class="m-0 text-sm text-muted-foreground">{{ t('nightAudit.nobodyOverdue') }}</p>
        <template v-else>
          <p class="mb-3 mt-0 text-sm text-muted-foreground">{{ t('nightAudit.departuresHelp') }}</p>
          <DataTable :columns="departureColumns" :rows="departures" row-key="stay_id" :row-test-id="(s) => `departure-${s.stay_id}`" cards :row-actions="departureActions">
            <template #cell-stay_number="{ row }"><RouterLink :to="`/stays/${row.stay_id}`">{{ row.stay_number }}</RouterLink></template>
            <template #cell-room="{ row }">{{ row.room || '—' }}</template>
            <template #cell-balance="{ row }">
              <span :class="owesAtCheckOut(row) && 'font-medium text-warning-text'" :data-testid="`departure-balance-${row.stay_id}`" :data-owes="owesAtCheckOut(row)">{{ balanceText(row) }}</span>
            </template>
          </DataTable>
        </template>
      </StepCard>

      <StepCard :step="4" :title="t('nightAudit.stepCharges')" :state="chargeIssues ? 'blocked' : 'ok'" id="charges" data-testid="charges">
        <p class="m-0 text-sm" data-testid="charge-counts">
          {{ t('nightAudit.chargeCountsBefore', { missing: preview.missing_charges.count, tonight: preview.tonight_charges.count, total: $money(preview.tonight_charges.total) }) }}
          <RouterLink to="/room-charges">{{ t('nav.items.roomCharges') }}</RouterLink> {{ t('nightAudit.chargeCountsAfter') }}
        </p>
        <div v-if="blockers?.charge_errors.length" class="alert mb-0 mt-3" data-testid="charge-errors">
          <strong>{{ t('nightAudit.chargeErrors', { n: blockers.charge_errors.length }) }}</strong>
          <ul class="m-0 mt-1 pl-5">
            <li v-for="c in blockers.charge_errors" :key="`${c.stay_id}-${c.service_date}`">
              <RouterLink :to="`/stays/${c.stay_id}`">{{ c.stay_number }}</RouterLink> {{ $date(c.service_date) }}: {{ chargeReason(c.reason) }}
            </li>
          </ul>
        </div>
        <div v-if="blockers?.invalid_charges.length" class="alert mb-0 mt-3" data-testid="invalid-charges">
          <strong>{{ t('nightAudit.invalidCharges', { n: blockers.invalid_charges.length }) }}</strong>
          <ul class="m-0 mt-1 pl-5">
            <li v-for="c in blockers.invalid_charges" :key="c.folio_item_id">
              <RouterLink :to="`/stays/${c.stay_id}`">{{ c.stay_number }}</RouterLink> {{ $date(c.service_date) }} ({{ chargeReason(c.reason) }}): {{ t('nightAudit.reverseOnFolio') }}
            </li>
          </ul>
        </div>
        <div v-if="outletBlockers.length" class="alert mb-0 mt-3" data-testid="outlet-bills-blockers">
          <strong>{{ t('nightAudit.outletBillsBlock', { n: outletBlockers.length }) }}</strong>
          <ul class="m-0 mt-1 pl-5">
            <li v-for="b in outletBlockers" :key="`${b.code}-${b.ref ?? ''}`" :data-testid="`outlet-${b.code}`">{{ findingText(b, 'blocker') }}</li>
          </ul>
        </div>
        <div v-if="stockBlockers.length" class="alert mb-0 mt-3" data-testid="stock-blockers">
          <strong>{{ t('nightAudit.stockBlock', { n: stockBlockers.length }) }}</strong>
          <ul class="m-0 mt-1 pl-5">
            <li v-for="b in stockBlockers" :key="`${b.code}-${b.ref ?? ''}`" :data-testid="`stock-${b.code}`">{{ findingText(b, 'blocker') }} <RouterLink :to="stockLink(b.code)">{{ t('nightAudit.stockOpen') }}</RouterLink></li>
          </ul>
        </div>
        <div v-if="accountingBlockers.length" class="alert mb-0 mt-3" data-testid="accounting-readiness">
          <strong>{{ t('nightAudit.accountingNotReady', { n: accountingBlockers.length }) }}</strong>
          <ReadinessFindings :items="accountingBlockers" />
          <RouterLink v-if="auth.can('accounting.view', property.currentId)" to="/accounting/readiness" class="mt-1 inline-block text-sm" data-testid="accounting-readiness-link">{{ t('readiness.openPage') }}</RouterLink>
        </div>
      </StepCard>

      <StepCard :step="5" :title="t('nightAudit.stepShifts')" :state="openShifts.length ? 'blocked' : 'ok'" :summary="`(${openShifts.length})`" id="shifts" data-testid="shifts">
        <div v-if="openShifts.length" class="alert mb-0" data-testid="open-shifts">
          <strong>{{ t('nightAudit.openShiftsBlock', { n: openShifts.length }) }}</strong>
          <ul class="m-0 mt-1 pl-5">
            <li v-for="sh in openShifts" :key="sh.id" :data-testid="`open-shift-${sh.number}`">{{ t('nightAudit.openShift', { number: sh.number, drawer: sh.drawer, user: sh.user_name }) }} <RouterLink to="/cashier/shifts">{{ t('nightAudit.stockOpen') }}</RouterLink></li>
          </ul>
        </div>
        <p v-else class="m-0 text-sm text-muted-foreground" data-testid="shifts-none">{{ t('nightAudit.shiftsNone') }}</p>
      </StepCard>

      <Card v-if="preview.warnings.stale_drafts.length || preview.warnings.open_folios_of_cancelled_reservations.length || (preview.warnings.open_group_masters ?? []).length || (preview.warnings.group_masters_closed ?? []).length || preview.warnings.blocks_ending.length || (preview.warnings.pack_incomplete ?? []).length || (preview.warnings.pack_delivery_failed ?? []).length || (preview.warnings.outlet_bills ?? []).length || (preview.warnings.stock ?? []).length" class="mb-4" data-testid="warnings">
        <CardHeader><CardTitle>{{ t('nightAudit.warnings') }} <small class="font-normal text-muted-foreground">{{ t('nightAudit.warningsNote') }}</small></CardTitle></CardHeader>
        <CardContent>
          <ul class="m-0 pl-5 text-sm">
            <li v-for="d in preview.warnings.stale_drafts" :key="d.reservation_room_id">{{ t('nightAudit.staleDraft', { number: d.confirmation_number, date: $date(d.arrival_date) }) }}</li>
            <li v-for="f in preview.warnings.open_folios_of_cancelled_reservations" :key="f.folio_id">
              {{ t('nightAudit.openFolioBefore') }} <RouterLink :to="`/folios/${f.folio_id}`">{{ f.folio_number }}</RouterLink> {{ t('nightAudit.openFolioAfter', { number: f.confirmation_number, balance: $money(f.balance) }) }}
            </li>
            <li v-if="preview.warnings.open_folios_of_cancelled_reservations.length" data-testid="open-folios-all"><RouterLink :to="{ path: '/folios', query: { cancelled_with_balance: 'true' } }">{{ t('nightAudit.openFoliosAll') }}</RouterLink></li>
            <li v-for="c in preview.warnings.group_masters_closed ?? []" :key="c.group_id" :data-testid="`closed-master-${c.group_id}`">
              {{ c.folio_number ? t('groupMaster.warnMasterClosed', { group: c.group_code, folio: c.folio_number, n: c.stays }) : t('groupMaster.warnMasterMissing', { group: c.group_code, n: c.stays }) }}
            </li>
            <li v-for="m in preview.warnings.open_group_masters ?? []" :key="m.folio_id" :data-testid="`open-master-${m.folio_id}`">
              {{ t('groupMaster.warnOpen', { group: m.group_code, folio: m.folio_number, balance: $money(m.balance) }) }} <RouterLink :to="`/folios/${m.folio_id}`">{{ m.folio_number }}</RouterLink>
            </li>
            <li v-for="o in preview.warnings.outlet_bills ?? []" :key="`${o.code}-${o.ref ?? ''}`" :data-testid="`outlet-bills-${o.code}`">
              {{ findingText(o, 'warning') }}
              <template v-if="o.code.startsWith('BANQUET_')"><RouterLink v-if="can('banquet.manage') || can('banquet.confirm')" to="/banquet/unposted" :data-testid="`outlet-bills-link-${o.code}`">{{ t('nightAudit.banquetUnpostedOpen') }}</RouterLink></template>
              <RouterLink v-else to="/pos/floor">{{ t('nightAudit.outletBillsOpen') }}</RouterLink>
            </li>
            <li v-for="o in preview.warnings.stock ?? []" :key="`${o.code}-${o.ref ?? ''}`" :data-testid="`stock-${o.code}`">
              {{ findingText(o, 'warning') }} <RouterLink :to="stockLink(o.code)">{{ t('nightAudit.stockOpen') }}</RouterLink>
            </li>
            <li v-for="d in preview.warnings.pack_incomplete ?? []" :key="d" :data-testid="`pack-incomplete-${d}`">
              {{ t('nightAudit.packIncomplete', { date: $date(d) }) }} <RouterLink v-if="can('nightaudit.pack_view')" to="/night-audit/archive">{{ t('nightAudit.packOpen') }}</RouterLink>
            </li>
            <li v-for="f in preview.warnings.pack_delivery_failed ?? []" :key="f.business_date" :data-testid="`pack-delivery-failed-${f.business_date}`">
              {{ t('nightAudit.packDeliveryFailed', { date: $date(f.business_date), addresses: f.addresses.join(', ') }) }} <RouterLink v-if="can('nightaudit.pack_view')" to="/night-audit/archive">{{ t('nightAudit.packOpen') }}</RouterLink>
            </li>
            <li v-for="b in preview.warnings.blocks_ending" :key="b.block_id">{{ t('nightAudit.blockEnds', { type: labelOf('blockType', b.block_type), room: b.room, date: $date(b.end_date) }) }}</li>
          </ul>
        </CardContent>
      </Card>

      <StepCard :step="6" :title="t('nightAudit.stepRun')" :state="preview.can_run ? 'pending' : 'blocked'" data-testid="run">
        <div v-if="!preview.can_run" class="mb-3" data-testid="cannot-run">
          <p class="m-0 text-sm text-muted-foreground">{{ reasons.length ? t('nightAudit.heldBy') : t('nightAudit.resolveFirst') }}</p>
          <ul v-if="reasons.length" class="m-0 mt-1 pl-5 text-sm" data-testid="cannot-run-reasons">
            <li v-for="r in reasons" :key="r.id" :data-testid="`reason-${r.id}`"><RouterLink :to="{ path: '/night-audit', hash: `#${r.id}` }" @click="showStep(r.id)">{{ r.label }}</RouterLink></li>
          </ul>
        </div>
        <Checkbox v-model="confirmRun" name="confirm_run" label-class="text-sm" :disabled="!preview.can_run">{{ t('nightAudit.confirmRun', { date: $date(preview.business_date) }) }}</Checkbox>
        <div class="mt-4 flex justify-end">
          <Button :disabled="busy || !preview.can_run || !confirmRun" data-testid="run-audit" @click="run">{{ t('nightAudit.run') }}</Button>
        </div>
      </StepCard>
    </template>
  </template>

  <Sheet v-model:open="workOpen">
    <SheetContent v-if="work?.detail" class="p-6" data-testid="departure-sheet">
      <SheetTitle class="text-lg">{{ t(work.kind === 'checkout' ? 'today.checkOutTitle' : 'nightAudit.extendTitle', { guest: work.row.guest }) }}</SheetTitle>
      <SheetDescription class="mt-1">{{ t('today.checkOutSubtitle', { stay: work.row.stay_number, room: work.row.room || '—' }) }}</SheetDescription>
      <CheckOutWizard v-if="work.kind === 'checkout'" :detail="work.detail" class="mt-4" @done="checkedOut" @failed="reread" @paid="reread" @cancel="work = null" />
      <StayActions v-else :detail="work.detail" initial="extend" class="mt-4" @changed="changed" />
    </SheetContent>
  </Sheet>
</template>
