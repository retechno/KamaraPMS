import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { setDisplayTimeZone } from '@/utils/format'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import { setMoneyDecimals } from '@/utils/format'
import ReportsView from './ReportsView.vue'

let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }))

const revenue = {
  from: '2026-09-24', to: '2026-09-30',
  by_charge_code: [
    { charge_code: 'ROOM', name: 'Room', charge_type: 'ROOM', revenue_account_code: '4-1100', items: 3, net_amount: '3000000', service_charge: '0', tax: '0', total: '3000000' },
    { charge_code: 'MINIBAR', name: 'Minibar', charge_type: 'OTHER', revenue_account_code: null, items: 1, net_amount: '100000', service_charge: '10000', tax: '12100', total: '122100' },
  ],
  by_charge_type: [], totals: { items: 4, net_amount: '3100000', service_charge: '10000', tax: '12100', total: '3122100' },
}

function mountView(permissions = ['report.view']) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  GET = vi.fn().mockResolvedValue({ data: revenue })
  // the page links to the reports of the day, so it needs a router
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(ReportsView, { global: { plugins: [pinia, router] } })
}

describe('ReportsView', () => {
  beforeEach(() => {
    GET = vi.fn()
  })

  it('runs a range report for the last week up to the business date and shows rows and totals', async () => {
    const w = mountView()
    await flushPromises()
    expect((w.get('input[name=from]').element as HTMLInputElement).value).toBe('2026-09-24')
    expect((w.get('input[name=to]').element as HTMLInputElement).value).toBe('2026-09-30')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls[0]).toEqual(['/api/v1/properties/{propertyId}/reports/revenue', { params: { path: { propertyId: 7 }, query: { from: '2026-09-24', to: '2026-09-30' } } }])
    expect(w.get('[data-testid=result]').text()).toContain('MINIBAR · Minibar')
    expect(w.get('[data-testid=result]').text()).toContain('4-1100')
    expect(w.get('[data-testid=footer]').text()).toContain('3,122,100')
  })

  it('uses a date for dated reports and no input for in-house, and says when there is nothing', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('select[name=report]').setValue('departures')
    expect(w.find('input[name=from]').exists()).toBe(false)
    GET.mockResolvedValue({ data: { date: '2026-09-30', rows: [] } })
    await w.get('input[name=date]').setValue('2026-10-01')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls[0]?.[0]).toBe('/api/v1/properties/{propertyId}/reports/departures')
    expect(GET.mock.calls[0]?.[1]).toMatchObject({ params: { query: { date: '2026-10-01' } } })
    expect(w.find('[data-testid=empty]').exists()).toBe(true)
    await w.get('select[name=report]').setValue('in-house')
    expect(w.find('input[name=date]').exists()).toBe(false)
    expect(w.find('input[name=from]').exists()).toBe(false)
  })

  it('downloads the CSV through the same query with format=csv', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    URL.createObjectURL = vi.fn().mockReturnValue('blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    GET.mockResolvedValue({ data: 'charge_type,charge_code\nROOM,ROOM\n' })
    await w.get('[data-testid=csv]').trigger('click')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1]).toMatchObject({ parseAs: 'text', params: { query: { from: '2026-09-24', to: '2026-09-30', format: 'csv', lang: 'en' } } })
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('shows the server refusal and needs the permission', async () => {
    const w = mountView()
    await flushPromises()
    GET.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'range' }))
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=form-error]').text()).toContain('VALIDATION_FAILED')
    expect(w.find('[data-testid=result]').exists()).toBe(false)
    const denied = mountView(['guest.read'])
    await flushPromises()
    expect(denied.find('[data-testid=no-access]').exists()).toBe(true)
  })

  it('runs the housekeeping productivity report over a range', async () => {
    const w = mountView()
    await flushPromises()
    GET.mockResolvedValue({ data: {
      from: '2026-09-24', to: '2026-09-30',
      lines: [{ business_date: '2026-09-30', user_id: 9, user: 'Sari', rooms_cleaned: 5, rooms_inspected: 0, tasks_done: 4, tasks_skipped: 1, avg_task_minutes: '32.5' }],
      people: [{ user_id: 9, user: 'Sari', days_worked: 1, rooms_cleaned: 5, rooms_inspected: 0, tasks_done: 4, tasks_skipped: 1, avg_task_minutes: '32.5' }],
    } })
    await w.get('select[name=report]').setValue('housekeeping-productivity')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls[0]?.[0]).toBe('/api/v1/properties/{propertyId}/reports/housekeeping-productivity')
    expect(GET.mock.calls[0]?.[1].params.query).toEqual({ from: '2026-09-24', to: '2026-09-30' })
    expect(w.get('[data-testid=result]').text()).toContain('Sari')
    expect(w.get('[data-testid=result]').text()).toContain('32.5')
    expect(w.get('[data-testid=note]').text()).toContain('Sari cleaned 5, finished 4 task(s) on 1 day(s)')
  })

  it('asks for the hours for the rooms that are not clean yet', async () => {
    setDisplayTimeZone('Asia/Makassar')
    onTestFinished(() => setDisplayTimeZone(null))
    const w = mountView()
    await flushPromises()
    GET.mockResolvedValue({ data: { min_hours: 4, rows: [
      { room_number: '101', floor: '1', room_type: 'DLX', status: 'DIRTY', since: '2026-09-30 01:00 UTC', since_at: '2026-09-30T01:00:00Z', hours: 30, occupancy: 'OCCUPIED', priority: 'HIGH', dnd: true, block: 'OOO' },
    ] } })
    await w.get('select[name=report]').setValue('housekeeping-dirty-rooms')
    expect(w.find('input[name=from]').exists()).toBe(false)
    await w.get('input[name=min_hours]').setValue(4)
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls[0]?.[1].params.query).toEqual({ min_hours: '4' })
    const text = w.get('[data-testid=result]').text()
    expect(text).toContain('101')
    // the status, the occupancy, the priority and the block in words, not their codes
    for (const words of ['Dirty', 'Occupied', 'High', 'yes', 'Out of order']) expect(text).toContain(words)
    for (const code of ['DIRTY', 'OCCUPIED', 'HIGH', 'OOO']) expect(text).not.toContain(code)
    // D2b #8 (_laporan 359): since_at (RFC 3339, UTC) on the clock of the property (Asia/Makassar, UTC+8), never the UTC text
    expect(text).toContain('30 Sep 2026 09:00')
    expect(text).not.toContain('UTC')
  })

  it('shows the maintenance summary with its backlog', async () => {
    const w = mountView()
    await flushPromises()
    GET.mockResolvedValue({ data: {
      from: '2026-09-24', to: '2026-09-30',
      lines: [{ category: 'PLUMBING', reported: 3, resolved: 1, cancelled: 1, still_open: 1, avg_hours_to_resolve: '4.0' }],
      totals: { category: 'Total', reported: 3, resolved: 1, cancelled: 1, still_open: 1, avg_hours_to_resolve: '4.0' },
      backlog: { open_now: 2, high_priority: 1, oldest_hours: 26 },
    } })
    await w.get('select[name=report]').setValue('maintenance')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=result]').text()).toContain('Plumbing')
    expect(w.get('[data-testid=footer]').text()).toContain('Total')
    expect(w.get('[data-testid=note]').text()).toContain('Open now: 2 (1 high priority); the oldest has waited 26 hour(s).')
  })
})

describe('ReportsView, what is seen is what is sent', () => {
  it('does not load while a date is half typed, and says why', async () => {
    const w = mountView()
    await flushPromises()
    const before = GET.mock.calls.length
    await w.get('[data-testid=filters] input[data-slot=date-input-text]').setValue('3/2')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })
})

describe('ReportsView, every column in its own format', () => {
  const summary = {
    business_date: '2026-11-23', status: 'CLOSED', live: false,
    summary: {
      rooms: { total: 1200, out_of_order: 2, out_of_service: 1, occupied: 75, complimentary: 1, house_use: 0, sold: 74 },
      arrivals: 12, departures: 10, no_shows: 1,
      room_revenue: { net: '7500000.000', service: '0.000', tax: '0.000' },
      occupancy_percent: '75.00', adr: '1000000.000', revpar: '750000.000',
      payments_by_method: [{ method: 'CASH', net: '2500000.000' }, { method: 'CARD', net: '100.500' }],
    },
  }

  it('shows the daily summary with a date, a status, counts, a percentage and amounts, each as it is', async () => {
    const w = mountView()
    setMoneyDecimals(2) // a currency with cents: the counts must not get them
    try {
      await flushPromises()
      GET.mockResolvedValue({ data: summary })
      await w.get('select[name=report]').setValue('daily-summary')
      await w.get('[data-testid=filters]').trigger('submit')
      await flushPromises()
      const cells = w.findAll('[data-testid=result] tbody tr').map((tr) => tr.findAll('td').map((td) => td.text()))
      const value = (measure: string) => cells.find((c) => c[0] === measure)?.[1]
      expect(value('Business date')).toBe('23 Nov 2026')
      expect(value('Status')).toBe('Closed')
      expect(value('Rooms (total / out of order / out of service)')).toBe('1,200 / 2 / 1')
      expect(value('Occupied rooms')).toBe('75')
      expect(value('Occupancy %')).toBe('75.00%')
      expect(value('Room revenue (net)')).toBe('7,500,000.00')
      expect(value('Payments Cash (net)')).toBe('2,500,000.00')
      expect(value('Payments Card (net)')).toBe('100.50')
    } finally {
      setMoneyDecimals(null)
    }
  })

  it('shows the statistics with counts, a percentage and amounts, and the cashier and revenue reports with names, not codes', async () => {
    const w = mountView()
    await flushPromises()
    GET.mockResolvedValue({ data: {
      days: [{ business_date: '2026-09-30', rooms_total: 10, rooms_out_of_order: 1, rooms_house_use: 1, rooms_occupied: 6, rooms_complimentary: 2, room_nights_sold: 4, arrivals: 3, departures: 2, no_shows: 0, room_revenue: '4000000', occupancy_percent: '75.00', adr: '1000000', revpar: '500000' }],
      totals: { available_room_nights: 8, occupied_room_nights: 6, complimentary_room_nights: 2, house_use_room_nights: 1, room_nights_sold: 4, room_revenue: '4000000', occupancy_percent: '75.00', adr: '1000000', revpar: '500000' },
    } })
    await w.get('select[name=report]').setValue('statistics')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    const row = w.get('[data-testid=result] tbody tr').findAll('td').map((td) => td.text())
    expect(row[0]).toBe('30 Sep 2026')
    expect(row[9]).toBe('4,000,000')
    expect(row[10]).toBe('75.00%')
    expect(w.get('[data-testid=footer]').text()).toContain('75.00%')

    GET.mockResolvedValue({ data: { from: '2026-09-24', to: '2026-09-30', lines: [{ business_date: '2026-09-30', payment_method: 'BANK_TRANSFER', payments: '500000', refunds: '0', net: '500000', count: 2, voided: '100000', voided_count: 1 }], net: '500000' } })
    await w.get('select[name=report]').setValue('cashier')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    const cashier = w.get('[data-testid=result] tbody tr').findAll('td').map((td) => td.text())
    expect(cashier.slice(0, 2)).toEqual(['30 Sep 2026', 'Bank transfer'])
    expect(cashier[6]).toBe('100,000 (1)')

    GET.mockResolvedValue({ data: revenue })
    await w.get('select[name=report]').setValue('revenue')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(w.findAll('[data-testid=result] tbody tr').map((tr) => tr.findAll('td')[0]!.text())).toEqual(['Room', 'Other'])
  })

  it('names the status of the arrivals in words', async () => {
    const w = mountView()
    await flushPromises()
    GET.mockResolvedValue({ data: { date: '2026-09-30', rows: [{ confirmation_number: 'RES1', status: 'CHECKED_IN', guest: 'Siti', room_type: 'DLX', room: '101', departure_date: '2026-10-02', adult_count: 2, child_count: 0, occupancy_kind: 'PAID' }] } })
    await w.get('select[name=report]').setValue('arrivals')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    const row = w.get('[data-testid=result] tbody tr').findAll('td').map((td) => td.text())
    expect(row[1]).toBe('Checked in')
    expect(row[5]).toBe('2 Oct 2026')
  })
})

describe('ReportsView, the range as the server checks it', () => {
  it('does not send a range over 366 days or one that ends before it starts, and says why under To', async () => {
    const w = mountView()
    await flushPromises()
    const before = GET.mock.calls.length
    await w.get('input[name=from]').setValue('2025-09-29')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('A report covers at most 366 days.')
    expect(w.findAll('[data-testid=filters] input[data-slot=date-input-text]')[1]!.attributes('aria-invalid')).toBe('true')
    await w.get('input[name=from]').setValue('2026-10-01')
    expect(w.text()).not.toContain('A report covers at most 366 days.')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('To is on or after From.')
    // 366 days, both ends counted, is what the server still takes
    await w.get('input[name=from]').setValue('2025-09-30')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before + 1)
  })

  it('shows the refusal of the server under To too, with one Indonesian text for it', async () => {
    const w = mountView()
    await flushPromises()
    GET.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the range is invalid', errors: [{ field: 'to', code: 'OUT_OF_RANGE', message: 'at most 366 days' }] }))
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('at most 366 days')
    setLocale('id')
    try {
      await flushPromises()
      expect(w.text()).toContain('Di luar rentang yang diizinkan.')
    } finally {
      setLocale('en')
    }
  })
})
