<script setup lang="ts">
import ErrorNotice from '@/components/app/ErrorNotice.vue'
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '@/api/client'
import { ApiError } from '@/api/problem'
import EmptyState from '@/components/app/EmptyState.vue'
import FormField from '@/components/app/FormField.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DateInput } from '@/components/ui/date-input'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { currentLocale, t } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import { addDays } from '@/utils/dates'
import { guardForm } from '@/utils/forms'
import { permissionName } from '@/utils/permissions'
import { type ReportDef, type ReportKey, type Table, alignsRight, cellText, reports, useRangeCheck } from './reportDefs'

const auth = useAuthStore()
const property = usePropertyStore()

const key = ref<ReportKey>('revenue')
const range = reactive({ from: '', to: '', date: '', minHours: 0 })
// The answer is kept as the server sent it and laid out on demand, so a change of language re-labels the table.
const data = ref<unknown>(null)
const error = ref<ApiError | null>(null)
const busy = ref(false)

const pid = computed(() => property.currentId)
const businessDate = computed(() => property.clock?.business_date ?? '')
const allowed = computed(() => auth.can('report.view', pid.value))
// The reports of the day and of the night audit pack (doc 38) have a screen of their own; the Z report needs the cashier permission too.
const dayReports = computed(() => [
  { to: '/reports/daily-flash', key: 'flash' },
  { to: '/reports/cancellations', key: 'cancellations' },
  { to: '/reports/guest-ledger', key: 'guestLedger' },
  { to: '/reports/deposit-ledger', key: 'depositLedger' },
  { to: '/reports/corrections', key: 'corrections' },
  ...(auth.can('cashier.shift_manage', pid.value) ? [{ to: '/reports/z-reports', key: 'z' }] : []),
] as const)
const def = computed<ReportDef>(() => reports.find((r) => r.key === key.value) ?? reports[0]!)
const table = computed<Table | null>(() => (data.value ? def.value.table(data.value as never) : null))
// The server refuses an end before the start and a range of more than 366 days (internal/reports/service.go checkRange): the page says it under To
// when the report is asked for, and sends nothing. A change of the dates takes the message away.
const { refusal: rangeRefusal, accepted: rangeAccepted } = useRangeCheck(() => range, () => def.value.input === 'range')
const toError = computed(() => rangeRefusal.value ?? error.value?.fieldMessage('to'))

watch(businessDate, (bd) => {
  if (!bd) return
  range.date ||= bd
  range.to ||= bd
  range.from ||= addDays(bd, -6)
}, { immediate: true })

function query(format?: 'csv'): Record<string, string | undefined> {
  const q: Record<string, string | undefined> = {}
  if (def.value.input === 'range') Object.assign(q, { from: range.from, to: range.to })
  if (def.value.input === 'date') q.date = range.date
  if (def.value.input === 'hours') q.min_hours = String(Math.max(0, Math.trunc(Number(range.minHours) || 0)))
  if (format) {
    q.format = format
    q.lang = currentLocale() // the column names of the CSV follow the language of the page
  }
  return q
}

// The report paths are fixed strings; the typed client needs the literal, so the call goes through one cast.
async function fetchReport(format?: 'csv'): Promise<unknown> {
  const propertyId = pid.value
  if (propertyId === null) return undefined
  const get = api.GET as unknown as (path: string, init: object) => Promise<{ data?: unknown }>
  const init = { params: { path: { propertyId }, query: query(format) }, ...(format ? { parseAs: 'text' } : {}) }
  const { data } = await get(`/api/v1/properties/{propertyId}/reports/${key.value}`, init)
  return data
}

async function run(): Promise<void> {
  if (!rangeAccepted()) return
  busy.value = true
  error.value = null
  try {
    data.value = (await fetchReport()) ?? null
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
    data.value = null
  } finally {
    busy.value = false
  }
}

async function download(): Promise<void> {
  if (!rangeAccepted()) return
  busy.value = true
  error.value = null
  try {
    const text = await fetchReport('csv')
    const url = URL.createObjectURL(new Blob([String(text ?? '')], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${key.value}-${range.from || range.date || businessDate.value}${def.value.input === 'range' ? `_${range.to}` : ''}.csv`
    a.click()
    URL.revokeObjectURL(url)
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
  } finally {
    busy.value = false
  }
}

watch([key, pid], () => {
  data.value = null
  error.value = null
})
</script>

<template>
  <PageHeader :title="t('reports.title')" />

  <ErrorNotice v-if="error" :error="error" inline data-testid="form-error" />
  <p v-if="pid === null" class="muted">{{ t('setup.selectProperty') }}</p>
  <p v-else-if="!allowed" class="muted" data-testid="no-access">{{ t('reports.noAccess', { permission: permissionName('report.view') }) }}</p>

  <template v-else>
    <Card class="mb-4 p-4" data-testid="day-reports">
      <h2 class="mb-2 mt-0 text-sm font-semibold">{{ t('dayReports.hub.title') }}</h2>
      <ul class="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="r in dayReports" :key="r.key">
          <RouterLink :to="r.to" class="block rounded-md border border-border px-3 py-2 text-sm hover:bg-accent/50" :data-testid="`day-report-${r.key}`">
            <span class="font-medium">{{ t(`dayReports.hub.${r.key}` as 'dayReports.hub.flash') }}</span>
            <span class="block text-xs text-muted-foreground">{{ t(`dayReports.hub.${r.key}Hint` as 'dayReports.hub.flashHint') }}</span>
          </RouterLink>
        </li>
      </ul>
    </Card>

    <Card class="mb-4">
      <form class="flex flex-wrap items-end gap-x-4 gap-y-6 px-4 pb-8 pt-4" novalidate data-testid="filters" @submit.prevent="guardForm($event) && run()">
        <FormField class="w-72" :label="t('reports.report')">
          <template #default="{ id }">
            <NativeSelect :id="id" v-model="key" name="report">
              <option v-for="r in reports" :key="r.key" :value="r.key">{{ r.title() }}</option>
            </NativeSelect>
          </template>
        </FormField>
        <template v-if="def.input === 'range'">
          <FormField :label="t('reports.from')"><template #default="{ id }"><DateInput :id="id" v-model="range.from" name="from" /></template></FormField>
          <FormField :label="t('reports.to')" :error="toError"><template #default="{ id, invalid }"><DateInput :id="id" v-model="range.to" name="to" :aria-invalid="invalid" /></template></FormField>
        </template>
        <FormField v-else-if="def.input === 'date'" :label="t('reports.date')"><template #default="{ id }"><DateInput :id="id" v-model="range.date" name="date" /></template></FormField>
        <FormField v-else-if="def.input === 'hours'" :label="t('reports.minHours')"><template #default="{ id }"><Input :id="id" v-model.number="range.minHours" name="min_hours" type="number" min="0" /></template></FormField>
        <Button type="submit" :disabled="busy" data-testid="run">{{ t('reports.run') }}</Button>
        <Button type="button" variant="outline" :disabled="busy || !table" data-testid="csv" @click="download">{{ t('reports.csv') }}</Button>
        <small class="basis-full text-xs text-muted-foreground">{{ def.hint() }} {{ t('reports.businessDates') }}</small>
      </form>
    </Card>

    <Card v-if="table" data-testid="result">
      <CardContent class="pt-4">
        <p v-if="table.note" class="mb-3 mt-0 text-sm text-muted-foreground" data-testid="note">{{ table.note }}</p>
        <EmptyState v-if="!table.rows.length" :description="t('emptyState.changeSelection')" :title="t('reports.empty')" data-testid="empty" />
        <div v-else class="overflow-x-auto">
          <table class="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th v-for="(c, i) in table.columns" :key="c" :class="['whitespace-nowrap border-b border-border px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground', alignsRight(table.kinds[i]) ? 'text-right' : 'text-left']">{{ c }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, ri) in table.rows" :key="ri" class="border-b border-border hover:bg-accent/50">
                <td v-for="(c, i) in r" :key="i" :class="['px-3 py-2', alignsRight(table.kinds[i]) && 'text-right tabular-nums']">{{ cellText(c, table.kinds[i]) }}</td>
              </tr>
            </tbody>
            <tfoot v-if="table.footer">
              <tr data-testid="footer" class="font-semibold">
                <th v-for="(c, i) in table.footer" :key="i" :class="['px-3 py-2', alignsRight(table.kinds[i]) ? 'text-right tabular-nums' : 'text-left']">{{ cellText(c, i === 0 ? 'text' : table.kinds[i]) }}</th>
              </tr>
            </tfoot>
          </table>
        </div>
      </CardContent>
    </Card>
  </template>
</template>
