import type {
  ArrivalsReport, CashierReport, DailySummaryReport, FreeRoomsReport, HousekeepingDirtyRoomsReport, HousekeepingProductivityReport, MaintenanceReport, RevenueReport,
  StatisticsReport, StayListReport, TaxReport,
} from '@/api/types'
import { ref, watch } from 'vue'
import { t, te } from '@/i18n'
import { labelOf } from '@/i18n/labels'
import { percentText } from '@/utils/banquetMoney'
import { formatDate, formatDateTime, formatMoney, formatNumber, formatPercent } from '@/utils/format'
import { statusText } from '@/utils/status'
import { methodName } from './day/dayLabels'

/** A report as the screen shows it: a title, the inputs it needs, and how its answer becomes a table. */
export type ReportKey = 'revenue' | 'tax' | 'cashier' | 'statistics' | 'daily-summary' | 'arrivals' | 'departures' | 'in-house' | 'housekeeping-productivity' | 'housekeeping-dirty-rooms' | 'maintenance' | 'free-rooms' | 'free-rooms-by-reason' | 'free-rooms-by-kind'

/**
 * What the values of a column are, which decides how they are shown: `money` with the decimals of the currency, `count` and `number` (a count, an average
 * of minutes or hours) grouped with their own decimals, `percent` with a % sign, `rate` a tax or service rate with a % sign and without the zeros that say
 * nothing ("11.0000" is "11%"), `date` a business date, `text` as it is, and `figure` a text that is already
 * written out (two counts with a slash, an amount with a count) but sits with the numbers. Every kind but `text` and `date` is right aligned.
 */
export type ColumnKind = 'text' | 'date' | 'money' | 'count' | 'number' | 'percent' | 'rate' | 'figure'

/** A cell that is not of the kind of its column: the value column of the daily summary holds a date, counts, amounts and a percentage. */
export interface Cell {
  value: string
  kind: ColumnKind
}
export type CellValue = string | Cell

export interface Table {
  columns: string[]
  /** The kind of each column, in the order of `columns`. */
  kinds: ColumnKind[]
  rows: CellValue[][]
  footer?: CellValue[]
  note?: string
}

export interface ReportDef {
  key: ReportKey
  /** The title and the hint are read when they are shown, so they follow the language of the moment. */
  title: () => string
  input: 'range' | 'date' | 'hours' | 'none'
  hint: () => string
  /** Builds the table in the language of the moment: call it again when the language changes. */
  table: (data: never) => Table
}

/** Whether a column of this kind is right aligned. */
export const alignsRight = (kind: ColumnKind | undefined): boolean => kind !== undefined && kind !== 'text' && kind !== 'date'

/** A cell as the screen shows it, by its own kind or else the kind of its column. A footer label ("Total") in a date column is not a date and stays as it is. */
export function cellText(cell: CellValue | undefined, columnKind: ColumnKind | undefined): string {
  if (cell === undefined) return ''
  const { value, kind } = typeof cell === 'string' ? { value: cell, kind: columnKind ?? 'text' } : cell
  switch (kind) {
    case 'money': return formatMoney(value)
    case 'count':
    case 'number': return formatNumber(value)
    case 'percent': return formatPercent(value)
    case 'rate': return percentText(value)
    case 'date': return formatDate(value)
    default: return value
  }
}

/** The longest range a report takes, in days, both ends counted: the server's `MaxRangeDays` (internal/reports/model.go). */
export const MAX_RANGE_DAYS = 366

/**
 * Why the server would refuse a range of business dates (internal/reports/service.go `checkRange`): an end before the start, or more than 366 days.
 * The text goes under the To field, where the server puts its own refusal; undefined while the range is fine or not complete.
 */
export function rangeError(from: string, to: string): string | undefined {
  const day = (d: string): number => Date.parse(`${d}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(day(from)) || Number.isNaN(day(to))) return undefined
  if (to < from) return t('reports.rangeOrder')
  if ((day(to) - day(from)) / 86_400_000 + 1 > MAX_RANGE_DAYS) return t('reports.rangeTooLong', { days: MAX_RANGE_DAYS })
  return undefined
}

/**
 * The range check of a report page: `accepted()` is asked before the report (or its CSV or PDF) is fetched, and when the range would be refused it sends
 * nothing and `refusal` holds the reason, which the page shows under To. A change of the dates takes the reason away. `applies` leaves out the reports
 * of one date of a page that has both.
 */
export function useRangeCheck(range: () => { from: string; to: string }, applies: () => boolean = () => true) {
  const refusal = ref<string | undefined>()
  watch(() => [range().from, range().to, applies()], () => {
    refusal.value = undefined
  })
  function accepted(): boolean {
    const { from, to } = range()
    refusal.value = applies() ? rangeError(from, to) : undefined
    return !refusal.value
  }
  return { refusal, accepted }
}

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
/** The texts of the reports are `reportDefs.<name>`; the names are typed by the language files. */
const r = (key: string, params?: Record<string, unknown>): string => t(`reportDefs.${key}` as 'reportDefs.total', params as never)
/** A code in the words of the page (`<prefix><code>` in the language files); a code without words is shown as it is. */
const named = (prefix: string, code: string | null | undefined): string => {
  if (!code) return ''
  const key = `${prefix}${code}`
  return te(key) ? t(key as never) : code
}
const cell = (value: unknown, kind: ColumnKind): Cell => ({ value: s(value), kind })
/** Two or three counts in one cell ("100 / 2 / 1"). */
const counts = (...n: number[]): Cell => cell(n.map((x) => formatNumber(x)).join(' / '), 'figure')

/** The kind of a room in a list: nothing for a paid room, the name for a complimentary or house use one. */
const kind = (k: string): string => (k === 'PAID' ? '' : t(`occupancy.kind_${k}` as 'occupancy.kind_PAID'))

/** What the value of the free rooms rests on, and what is missing from it. */
function freeNote(d: FreeRoomsReport): string {
  const parts = [d.reference_plan ? r('freeReferenceNote', { plan: d.reference_plan }) : r('freeNoReference')]
  if (d.totals.missing_nights > 0) parts.push(r('freeMissing', { n: d.totals.missing_nights }))
  return parts.join(' ')
}

export const reports: ReportDef[] = [
  {
    key: 'daily-summary', title: () => r('dailySummary'), input: 'date', hint: () => r('dailySummaryHint'),
    table: (d: DailySummaryReport) => {
      const sum = d.summary
      if (!sum) return { columns: [r('businessDate'), r('status')], kinds: ['date', 'text'], rows: [[d.business_date, statusText(d.status)]], note: r('noSummary') }
      // one column of values of many kinds: a value that is not an amount says what it is
      return {
        columns: [r('measure'), r('value')], kinds: ['text', 'money'], note: d.live ? r('liveNote') : undefined,
        rows: [
          [r('businessDate'), cell(d.business_date, 'date')], [r('status'), cell(statusText(d.status), 'figure')],
          [r('roomsTotals'), counts(sum.rooms.total, sum.rooms.out_of_order, sum.rooms.out_of_service)],
          [r('occupiedRooms'), cell(sum.rooms.occupied, 'count')], [r('compRooms'), cell(sum.rooms.complimentary, 'count')], [r('houseUseRooms'), cell(sum.rooms.house_use, 'count')], [r('roomNightsSold'), cell(sum.rooms.sold, 'count')],
          [r('arrDepNoShow'), counts(sum.arrivals, sum.departures, sum.no_shows)],
          [r('roomRevenueNet'), sum.room_revenue.net], [r('serviceCharge'), sum.room_revenue.service], [r('tax'), sum.room_revenue.tax],
          [r('occupancyPercent'), cell(sum.occupancy_percent, 'percent')], ['ADR', sum.adr], ['RevPAR', sum.revpar],
          ...sum.payments_by_method.map((m) => [r('paymentsBy', { method: methodName(m.method) }), m.net]),
        ],
      }
    },
  },
  {
    key: 'revenue', title: () => r('revenue'), input: 'range', hint: () => r('revenueHint'),
    table: (d: RevenueReport) => ({
      columns: [r('type'), r('chargeCode'), r('account'), r('items'), r('net'), r('service'), r('tax'), r('total')], kinds: ['text', 'text', 'text', 'count', 'money', 'money', 'money', 'money'],
      rows: d.by_charge_code.map((l) => [named('chargeCodes.type_', l.charge_type), `${l.charge_code} · ${l.name}`, s(l.revenue_account_code), s(l.items), l.net_amount, l.service_charge, l.tax, l.total]),
      footer: [r('total'), '', '', s(d.totals.items), d.totals.net_amount, d.totals.service_charge, d.totals.tax, d.totals.total],
    }),
  },
  {
    key: 'tax', title: () => r('taxTitle'), input: 'range', hint: () => r('taxHint'),
    table: (d: TaxReport) => ({
      columns: [r('type'), r('code'), r('name'), r('ratePercent'), r('account'), r('items'), r('base'), r('amount')], kinds: ['text', 'text', 'text', 'rate', 'text', 'count', 'money', 'money'],
      rows: [...d.taxes, ...d.service_charges].map((l) => [l.component_type === 'TAX' ? r('tax') : r('serviceKind'), l.code, l.name, l.rate, s(l.gl_account_code), s(l.items), l.base_amount, l.amount]),
      footer: [r('taxTotal'), '', '', '', '', '', '', d.tax_total],
      note: r('serviceTotalNote', { amount: formatMoney(d.service_charge_total) }),
    }),
  },
  {
    key: 'cashier', title: () => r('cashier'), input: 'range', hint: () => r('cashierHint'),
    table: (d: CashierReport) => ({
      columns: [r('businessDate'), r('method'), r('payments'), r('refunds'), r('net'), r('count'), r('voided')], kinds: ['date', 'text', 'money', 'money', 'money', 'count', 'figure'],
      rows: d.lines.map((l) => [l.business_date, methodName(l.payment_method), l.payments, l.refunds, l.net, s(l.count), `${formatMoney(l.voided)} (${formatNumber(l.voided_count)})`]),
      footer: [r('net'), '', '', '', d.net, '', ''],
    }),
  },
  {
    key: 'statistics', title: () => r('statistics'), input: 'range', hint: () => r('statisticsHint'),
    table: (d: StatisticsReport) => ({
      columns: [r('businessDate'), r('rooms'), r('occupied'), r('complimentary'), r('houseUse'), r('sold'), r('arrivals'), r('departures'), r('noShows'), r('roomRevenue'), r('occShort'), 'ADR', 'RevPAR'],
      kinds: ['date', 'count', 'count', 'count', 'count', 'count', 'count', 'count', 'count', 'money', 'percent', 'money', 'money'],
      rows: d.days.map((x) => [x.business_date, `${x.rooms_total - x.rooms_out_of_order - x.rooms_house_use}`, s(x.rooms_occupied), s(x.rooms_complimentary), s(x.rooms_house_use), s(x.room_nights_sold), s(x.arrivals), s(x.departures), s(x.no_shows), x.room_revenue, x.occupancy_percent, x.adr, x.revpar]),
      footer: [r('total'), s(d.totals.available_room_nights), s(d.totals.occupied_room_nights), s(d.totals.complimentary_room_nights), s(d.totals.house_use_room_nights), s(d.totals.room_nights_sold), '', '', '', d.totals.room_revenue, d.totals.occupancy_percent, d.totals.adr, d.totals.revpar],
    }),
  },
  {
    key: 'arrivals', title: () => r('arrivalsTitle'), input: 'date', hint: () => r('arrivalsHint'),
    table: (d: ArrivalsReport) => ({
      columns: [r('reservation'), r('status'), r('guest'), r('roomType'), r('room'), r('departure'), r('party'), r('kind')], kinds: ['text', 'text', 'text', 'text', 'text', 'date', 'text', 'text'],
      rows: d.rows.map((a) => [a.confirmation_number, statusText(a.status), a.guest, a.room_type, s(a.room), a.departure_date, `${a.adult_count}+${a.child_count}`, kind(a.occupancy_kind)]),
    }),
  },
  {
    key: 'departures', title: () => r('departuresTitle'), input: 'date', hint: () => r('departuresHint'),
    table: (d: StayListReport) => ({
      columns: [r('stay'), r('status'), r('guest'), r('room'), r('arrival'), r('departure'), r('balance'), r('kind')], kinds: ['text', 'text', 'text', 'text', 'date', 'date', 'money', 'text'],
      rows: d.rows.map((x) => [x.stay_number, statusText(x.status), x.guest, s(x.room), x.arrival_date, x.departure_date, x.balance, kind(x.occupancy_kind)]),
    }),
  },
  {
    key: 'in-house', title: () => r('inHouse'), input: 'none', hint: () => r('inHouseHint'),
    table: (d: StayListReport) => ({
      columns: [r('stay'), r('guest'), r('room'), r('arrival'), r('departure'), r('party'), r('balance'), r('kind')], kinds: ['text', 'text', 'text', 'date', 'date', 'text', 'money', 'text'],
      rows: d.rows.map((x) => [x.stay_number, x.guest, s(x.room), x.arrival_date, x.departure_date, `${x.adult_count}+${x.child_count}`, x.balance, kind(x.occupancy_kind)]),
    }),
  },
  {
    key: 'free-rooms', title: () => r('freeRooms'), input: 'range', hint: () => r('freeRoomsHint'),
    table: (d: FreeRoomsReport) => ({
      columns: [r('reservation'), r('guest'), r('roomType'), r('room'), r('freeRatePlan'), r('kind'), r('freeReason'), r('freeNights'), r('freeValue')], kinds: ['text', 'text', 'text', 'text', 'text', 'text', 'text', 'count', 'money'], note: freeNote(d),
      rows: d.lines.map((l) => [l.confirmation_number, l.guest, l.room_type, s(l.room), l.rate_plan, kind(l.occupancy_kind) || l.occupancy_kind, l.reason, s(l.nights), l.value]),
      footer: [r('total'), '', '', '', '', '', '', s(d.totals.nights), d.totals.value],
    }),
  },
  {
    key: 'free-rooms-by-reason', title: () => r('freeByReason'), input: 'range', hint: () => r('freeByReasonHint'),
    table: (d: FreeRoomsReport) => ({
      columns: [r('freeReason'), r('freeRoomsCount'), r('freeNights'), r('freeValue')], kinds: ['text', 'count', 'count', 'money'], note: freeNote(d),
      rows: d.by_reason.map((g) => [g.key, s(g.rooms), s(g.nights), g.value]),
      footer: [r('total'), s(d.totals.rooms), s(d.totals.nights), d.totals.value],
    }),
  },
  {
    key: 'free-rooms-by-kind', title: () => r('freeByKind'), input: 'range', hint: () => r('freeByKindHint'),
    table: (d: FreeRoomsReport) => ({
      columns: [r('kind'), r('freeRoomsCount'), r('freeNights'), r('freeValue')], kinds: ['text', 'count', 'count', 'money'], note: freeNote(d),
      rows: d.by_kind.map((g) => [t(`occupancy.kind_${g.key}` as 'occupancy.kind_PAID'), s(g.rooms), s(g.nights), g.value]),
      footer: [r('total'), s(d.totals.rooms), s(d.totals.nights), d.totals.value],
    }),
  },
  {
    key: 'housekeeping-productivity', title: () => r('hkProductivity'), input: 'range', hint: () => r('hkProductivityHint'),
    table: (d: HousekeepingProductivityReport) => ({
      columns: [r('businessDate'), r('housekeeper'), r('cleaned'), r('inspected'), r('tasksDone'), r('tasksSkipped'), r('avgMinutes')], kinds: ['date', 'text', 'count', 'count', 'count', 'count', 'number'],
      rows: d.lines.map((l) => [l.business_date, l.user, s(l.rooms_cleaned), s(l.rooms_inspected), s(l.tasks_done), s(l.tasks_skipped), l.avg_task_minutes]),
      note: d.people.length ? r('overRange', { people: d.people.map((p) => r('person', { user: p.user, cleaned: p.rooms_cleaned, done: p.tasks_done, days: p.days_worked })).join('; ') }) : undefined,
    }),
  },
  {
    key: 'housekeeping-dirty-rooms', title: () => r('dirtyRooms'), input: 'hours', hint: () => r('dirtyRoomsHint'),
    table: (d: HousekeepingDirtyRoomsReport) => ({
      columns: [r('room'), r('floor'), r('type'), r('status'), r('sinceLocal'), r('hours'), r('occupancy'), r('priority'), 'DND', r('block')], kinds: ['text', 'text', 'text', 'text', 'text', 'count', 'text', 'text', 'text', 'text'],
      rows: d.rows.map((x) => [x.room_number, s(x.floor), x.room_type, statusText(x.status), x.since_at ? formatDateTime(x.since_at) : x.since, s(x.hours), statusText(x.occupancy), named('maintenance.pr', x.priority), x.dnd ? r('yes') : '', labelOf('blockType', x.block)]),
    }),
  },
  {
    key: 'maintenance', title: () => r('maintenance'), input: 'range', hint: () => r('maintenanceHint'),
    table: (d: MaintenanceReport) => ({
      columns: [r('category'), r('reported'), r('resolved'), r('cancelled'), r('stillOpen'), r('avgHours')], kinds: ['text', 'count', 'count', 'count', 'count', 'number'],
      rows: d.lines.map((l) => [named('maintenance.cat', l.category), s(l.reported), s(l.resolved), s(l.cancelled), s(l.still_open), l.avg_hours_to_resolve]),
      footer: [r('total'), s(d.totals.reported), s(d.totals.resolved), s(d.totals.cancelled), s(d.totals.still_open), d.totals.avg_hours_to_resolve],
      note: r('backlog', { open: d.backlog.open_now, high: d.backlog.high_priority, hours: d.backlog.oldest_hours }),
    }),
  },
]
