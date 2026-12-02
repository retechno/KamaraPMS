import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import GeneralLedgerView from './GeneralLedgerView.vue'
import ReconciliationView from './ReconciliationView.vue'
import StatementView from './StatementView.vue'
import TrialBalanceView from './TrialBalanceView.vue'

let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }))

const download = vi.fn()
const openPdf = vi.fn()
vi.mock('@/utils/documents', async (orig) => ({ ...(await orig<typeof import('@/utils/documents')>()), openPdf: (...a: unknown[]) => openPdf(...a) }))
vi.mock('./reportApi', async (orig) => ({ ...(await orig<typeof import('./reportApi')>()), downloadCsv: (...a: unknown[]) => download(...a) }))

const acc = { id: 1, code: '1110', name: 'Cash on hand', account_type: 'ASSET', normal_side: 'DEBIT', is_postable: true, is_active: true }
const row = (code: string, over: Record<string, unknown> = {}) => ({
  account_id: 1, code, name: 'Cash on hand', account_type: 'ASSET', opening_debit: '0', opening_credit: '0', debit: '300000', credit: '60000', closing_debit: '240000', closing_credit: '0', ...over,
})

const answers: Record<string, unknown> = {
  '/trial-balance': {
    from: '2026-09-30', to: '2026-09-30', rows: [row('1110'), row('2310', { debit: '0', credit: '300000', closing_debit: '0', closing_credit: '300000' })],
    totals: row('', { debit: '300000', credit: '360000', closing_debit: '240000', closing_credit: '300000' }),
  },
  '/ledger': {
    from: '2026-09-30', to: '2026-09-30', account: acc, opening_balance: '0', total_debit: '300000', total_credit: '60000', closing_balance: '240000', truncated: false,
    lines: [{ journal_date: '2026-09-30', journal_id: 4, journal_number: 'JV000001', journal_type: 'DAY_CLOSE', description: 'Payments CASH', debit: '300000', credit: '0', balance: '300000' }],
  },
  '/income-statement': {
    from: '2026-09-01', to: '2026-09-30', net_income: '1000',
    lines: [
      { key: 'H_REVENUE', title: 'Operating revenue', kind: 'HEADING', amount: '0', accounts: [] },
      { key: 'REV_FB', title: 'Food and beverage', kind: 'GROUP', amount: '1100', accounts: [{ account_id: 1, code: '4210', name: 'Food revenue', amount: '100' }, { account_id: 2, code: '4230', name: 'Minibar revenue', amount: '1000' }] },
      { key: 'REV_ROOMS', title: 'Rooms', kind: 'GROUP', amount: '500', accounts: [{ account_id: 3, code: '4110', name: 'Room revenue', amount: '500' }] },
      { key: 'GOP', title: 'Gross operating profit', kind: 'TOTAL', amount: '1000', accounts: [] },
      { key: 'NET_INCOME', title: 'Net income', kind: 'TOTAL', amount: '1000', accounts: [] },
    ],
  },
  '/cash-flow': {
    from: '2026-09-01', to: '2026-09-30', net_income: '700', operating: '100', investing: '-500', financing: '1000', unclassified: '0', net_change: '600', opening_cash: '0', closing_cash: '600', difference: '0', reconciled: true,
    lines: [
      { key: 'H_OPERATING', title: 'Operating activities', kind: 'HEADING', amount: '0', accounts: [] },
      { key: 'NET_INCOME', title: 'Net income', kind: 'GROUP', amount: '700', accounts: [] },
      { key: 'RECEIVABLES', title: 'Receivables', kind: 'GROUP', amount: '-700', accounts: [{ account_id: 9, code: '1230', name: 'Other receivables', amount: '-700' }] },
      { key: 'OPERATING', title: 'Net cash from operating activities', kind: 'SUBTOTAL', amount: '100', accounts: [] },
      { key: 'CLOSING_CASH', title: 'Cash at the end of the period', kind: 'TOTAL', amount: '600', accounts: [] },
    ],
  },
  '/balance-sheet': { as_of: '2026-09-30', lines: [{ key: 'TOTAL_ASSETS', title: 'Total assets', kind: 'TOTAL', amount: '5', accounts: [] }], total_assets: '5', total_liabilities: '3', total_equity: '1', difference: '1' },
  '/reconciliation': {
    as_of: '2026-09-30', start_date: '2026-09-30', pending_days: 0, includes_open_day: false, reconciled: true,
    controls: [{ key: 'GUEST_LEDGER', title: 'Guest ledger', account: '1210 Guest ledger', ledger: '700', source: '700', difference: '0', basis: 'folios' }],
  },
}

function mountView(component: object, permissions = ['accounting.view'], routeName = '', over: Record<string, unknown> = {}, openDay = '') {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  usePropertyStore().currentId = 7
  if (openDay) usePropertyStore().clock = { business_date: openDay } as never
  GET = vi.fn(async (path: string) => {
    const hit = Object.keys({ ...answers, ...over }).find((k) => path.endsWith(k))
    if (hit) return { data: { ...answers, ...over }[hit] }
    return { data: { data: [acc] } } // the list of accounts
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', name: routeName || 'x', component: { template: '<div />' } }] })
  return router.push('/').then(async () => {
    await router.isReady()
    return mount(component, { global: { plugins: [pinia, router] } })
  })
}

describe('report views', () => {
  beforeEach(() => {
    GET = vi.fn()
    download.mockReset()
    openPdf.mockReset()
  })

  it('shows the trial balance with its totals and exports it', async () => {
    const w = await mountView(TrialBalanceView)
    await flushPromises()
    expect(w.get('[data-testid=row-1110]').text()).toContain('240,000')
    expect(w.get('[data-testid=totals]').text()).toContain('360,000')
    await w.get('input[name=from]').setValue('2026-09-01')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ from: '2026-09-01', to: '2026-09-30' }) // the end was filled with the period the report showed
    await w.get('[data-testid=export]').trigger('click')
    expect(download.mock.calls[0]?.[0]).toBe('/api/v1/properties/{propertyId}/accounting/trial-balance')
    expect(download.mock.calls[0]?.[2]).toBe('trial-balance-2026-09-30.csv')
    await w.get('[data-testid=pdf]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/accounting/trial-balance.pdf?from=2026-09-01&to=2026-09-30')
  })

  it('shows what the server refuses in a range', async () => {
    const w = await mountView(TrialBalanceView)
    await flushPromises()
    GET.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the range is invalid', errors: [{ field: 'to', code: 'BEFORE_FROM', message: 'the end is before the start' }] } as never))
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=report-error]').text()).toContain('the end is before the start')
  })

  it('shows the ledger of the chosen account with running balances', async () => {
    const w = await mountView(GeneralLedgerView)
    await flushPromises()
    expect(w.find('[data-testid=ledger]').exists()).toBe(false) // nothing until an account is chosen
    await w.get('select[name=account]').setValue(1)
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.path).toEqual({ propertyId: 7, id: 1 })
    expect(w.get('[data-testid=entry-0]').text()).toContain('JV000001')
    expect(w.get('[data-testid=closing]').text()).toContain('240,000')
    await w.get('[data-testid=export]').trigger('click')
    expect(download.mock.calls[0]?.[2]).toBe('ledger-1110.csv')
    await w.get('[data-testid=pdf]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/accounting/accounts/1/ledger.pdf?from=2026-09-30&to=2026-09-30')
  })

  it('opens the ledger of the account and the month a journal line sent it to', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions: ['accounting.view'] }] } as never
    usePropertyStore().currentId = 7
    GET = vi.fn(async (path: string) => (path.endsWith('/ledger') ? { data: answers['/ledger'] } : { data: { data: [acc] } }))
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
    await router.push('/accounting/ledger?account=1&from=2026-09-01&to=2026-09-30')
    const w = mount(GeneralLedgerView, { global: { plugins: [pinia, router] } })
    await flushPromises()
    expect((w.get('select[name=account]').element as HTMLSelectElement).value).toBe('1')
    expect((w.get('input[name=from]').element as HTMLInputElement).value).toBe('2026-09-01')
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ from: '2026-09-01', to: '2026-09-30' })
    expect(w.find('[data-testid=ledger]').exists()).toBe(true)
  })

  it('lays the income statement out by group and total', async () => {
    const w = await mountView(StatementView, ['accounting.view'], 'accounting-income-statement')
    await flushPromises()
    expect(GET.mock.calls.some((c) => String(c[0]).endsWith('/income-statement'))).toBe(true)
    expect(w.get('[data-testid=line-GOP]').text()).toContain('Gross operating profit')
    expect(w.text()).toContain('Minibar revenue') // a group with several accounts lists them
    expect(w.text()).not.toContain('Room revenue') // a group with one shows its total only
    expect(w.get('[data-testid=line-REV_ROOMS]').text()).toContain('500')
    await w.get('input[name=to]').setValue('2026-09-15')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ from: '2026-09-01', to: '2026-09-15' })
    await w.get('[data-testid=pdf]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/accounting/income-statement.pdf?from=2026-09-01&to=2026-09-15')
  })

  it('lays the cash flow statement out and warns when it differs from the cash', async () => {
    const w = await mountView(StatementView, ['accounting.view'], 'accounting-cash-flow')
    await flushPromises()
    expect(GET.mock.calls.some((c) => String(c[0]).endsWith('/cash-flow'))).toBe(true)
    expect(w.get('h1').text()).toBe('Cash flow statement')
    expect(w.get('[data-testid=line-OPERATING]').text()).toContain('100')
    expect(w.get('[data-testid=line-CLOSING_CASH]').text()).toContain('600')
    expect(w.find('[data-testid=imbalance]').exists()).toBe(false)
    expect(w.find('input[name=from]').exists()).toBe(true)
    await w.get('[data-testid=pdf]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/accounting/cash-flow.pdf?from=2026-09-01&to=2026-09-30')
    await w.get('[data-testid=export]').trigger('click')
    expect(download.mock.calls.at(-1)?.[2]).toBe('cash-flow.csv')
    await w.get('select[name=method]').setValue('DIRECT')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ from: '2026-09-01', to: '2026-09-30', method: 'DIRECT' })
    expect(w.get('[data-testid=range]').text()).toContain('Direct method')
    await w.get('[data-testid=pdf]').trigger('click')
    expect(openPdf).toHaveBeenLastCalledWith('/api/v1/properties/7/accounting/cash-flow.pdf?from=2026-09-01&to=2026-09-30&method=DIRECT')
    await w.get('select[name=method]').setValue('INDIRECT')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ from: '2026-09-01', to: '2026-09-30', method: undefined })
    const bad = await mountView(StatementView, ['accounting.view'], 'accounting-cash-flow', { '/cash-flow': { ...(answers['/cash-flow'] as object), reconciled: false, difference: '25' } })
    await flushPromises()
    expect(bad.get('[data-testid=imbalance]').text()).toContain('differs from the change of the cash accounts by 25')
  })

  it('shows the proceeds of the sale of fixed assets on a line of their own under investing, and the purchases without the accumulated depreciation', async () => {
    const lines = [
      { key: 'H_INVESTING', title: 'Investing activities', kind: 'HEADING', amount: '0', accounts: [] },
      { key: 'FIXED_ASSETS', title: 'Purchase of property and equipment', kind: 'GROUP', amount: '-24000000', accounts: [{ account_id: 5, code: '1530', name: 'Furniture', amount: '-24000000' }] },
      { key: 'DISPOSAL_PROCEEDS', title: 'Proceeds from sale of fixed assets', kind: 'GROUP', amount: '30000000', accounts: [] },
      { key: 'FIXED_ASSETS_OTHER', title: 'Other movements of property and equipment', kind: 'GROUP', amount: '500', accounts: [] },
      { key: 'INVESTING', title: 'Net cash from investing activities', kind: 'SUBTOTAL', amount: '6000500', accounts: [] },
    ]
    const w = await mountView(StatementView, ['accounting.view'], 'accounting-cash-flow', { '/cash-flow': { ...(answers['/cash-flow'] as object), lines } })
    await flushPromises()
    expect(w.get('[data-testid=line-DISPOSAL_PROCEEDS]').text()).toContain('Proceeds from sale of fixed assets')
    expect(w.get('[data-testid=line-DISPOSAL_PROCEEDS]').text()).toContain('30,000,000')
    expect(w.get('[data-testid=line-FIXED_ASSETS_OTHER]').text()).toContain('Other movements of property and equipment')
    expect(w.get('[data-testid=line-FIXED_ASSETS]').text()).not.toContain('159')
  })

  it('warns when the balance sheet does not balance', async () => {
    const w = await mountView(StatementView, ['accounting.view'], 'accounting-balance-sheet')
    await flushPromises()
    expect(GET.mock.calls.some((c) => String(c[0]).endsWith('/balance-sheet'))).toBe(true)
    expect(w.get('[data-testid=imbalance]').text()).toContain('out of balance by 1')
    await w.get('input[name=as_of]').setValue('2026-09-30')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ as_of: '2026-09-30' })
    await w.get('[data-testid=pdf]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/accounting/balance-sheet.pdf?as_of=2026-09-30')
  })

  it('reports whether the books agree with the folios', async () => {
    const w = await mountView(ReconciliationView)
    await flushPromises()
    expect(w.find('[data-testid=reconciled]').exists()).toBe(true)
    expect(w.get('[data-testid=control-GUEST_LEDGER]').text()).toContain('700')
    const bad = await mountView(ReconciliationView, ['accounting.view'], '', {
      '/reconciliation': { ...(answers['/reconciliation'] as object), reconciled: false, pending_days: 2, includes_open_day: true },
    })
    await flushPromises()
    expect(bad.find('[data-testid=not-reconciled]').exists()).toBe(true)
    expect(bad.get('[data-testid=pending]').text()).toContain('2 closed business day')
    expect(bad.find('[data-testid=open-day]').exists()).toBe(true)
  })

  describe('the control accounts of an open day', () => {
    const rows = [
      { key: 'GUEST_LEDGER', title: 'Guest ledger', account: '1210 Piutang tamu', ledger: '4150000', source: '-3750000', difference: '7900000', basis: 'What the folios owe' },
      { key: 'SOMETHING_NEW', title: 'New control', account: '9999 X', ledger: '1', source: '0', difference: '1', basis: 'a new basis' },
    ]
    const behind = { as_of: '2026-10-13', start_date: '2026-10-12', pending_days: 0, includes_open_day: true, reconciled: false, controls: rows }
    const query = () => GET.mock.calls.find((c) => String(c[0]).endsWith('/reconciliation'))?.[1].params.query

    it('opens on the last closed day, and shows the open day when asked', async () => {
      const w = await mountView(ReconciliationView, ['accounting.view'], '', {}, '2026-10-13')
      await flushPromises()
      expect(query()).toEqual({ as_of: '2026-10-12' })
      expect((w.get('input[name=as_of]').element as HTMLInputElement).value).toBe('2026-10-12')
      await w.get('[data-testid=as-of-open]').trigger('click')
      await flushPromises()
      expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ as_of: '2026-10-13' })
    })

    it('says the day is still open, in the colour of a warning, and not that the books do not agree', async () => {
      const w = await mountView(ReconciliationView, ['accounting.view'], '', { '/reconciliation': behind }, '2026-10-13')
      await flushPromises()
      expect(w.get('[data-testid=open-day-warning]').text()).toBe("The business day is still open: today's transactions are not in the journals yet.")
      expect(w.find('[data-testid=not-reconciled]').exists()).toBe(false)
      expect(w.get('[data-testid=control-GUEST_LEDGER]').classes()).toContain('text-warning-text')
      expect(w.get('[data-testid=control-GUEST_LEDGER]').classes()).not.toContain('text-destructive')
      expect(w.get('[data-testid=control-GUEST_LEDGER]').text()).toMatch(/7[.,]900[.,]000/) // the difference is still shown
    })

    it('still says "not reconciled", in red, for a closed day or when closed days have no journal', async () => {
      const closed = await mountView(ReconciliationView, ['accounting.view'], '', { '/reconciliation': { ...behind, includes_open_day: false } })
      await flushPromises()
      expect(closed.find('[data-testid=not-reconciled]').exists()).toBe(true)
      expect(closed.find('[data-testid=open-day-warning]').exists()).toBe(false)
      expect(closed.get('[data-testid=control-GUEST_LEDGER]').classes()).toContain('text-destructive')
      const pending = await mountView(ReconciliationView, ['accounting.view'], '', { '/reconciliation': { ...behind, pending_days: 1 } })
      await flushPromises()
      expect(pending.find('[data-testid=not-reconciled]').exists()).toBe(true)
      expect(pending.get('[data-testid=control-GUEST_LEDGER]').classes()).toContain('text-destructive')
    })

    it('names the rows in the language of the page by their code, and keeps the text of the server for a code it does not know', async () => {
      await setLocale('id')
      const w = await mountView(ReconciliationView, ['accounting.view'], '', { '/reconciliation': behind })
      await flushPromises()
      expect(w.get('[data-testid=control-GUEST_LEDGER]').text()).toContain('Buku besar tamu')
      expect(w.get('[data-testid=control-GUEST_LEDGER]').text()).not.toContain('What the folios owe')
      expect(w.get('[data-testid=control-SOMETHING_NEW]').text()).toContain('New control')
      expect(w.get('[data-testid=control-SOMETHING_NEW]').text()).toContain('a new basis')
      await setLocale('en')
    })

    it('names the rows of the stock in the language of the page: the stock of an inventory account, and goods received not invoiced', async () => {
      // As internal/accounting/reports.go:505-508 writes them: "Inventory " + the name of the account, or the bare name for goods received not invoiced.
      const stock = [
        { key: 'INVENTORY_1310', title: 'Inventory Persediaan makanan', account: '1310 Persediaan makanan', ledger: '5', source: '5', difference: '0', basis: 'The stock ledger, valued by the category of the items, up to the date' },
        { key: 'INVENTORY_2130', title: 'Barang diterima belum ditagih', account: '2130 Barang diterima belum ditagih', ledger: '2', source: '2', difference: '0', basis: 'Goods received less returns, less the bills and the credit notes on the account, from the stock tables and the bills, up to the date' },
      ]
      try {
        await setLocale('id')
        const w = await mountView(ReconciliationView, ['accounting.view'], '', { '/reconciliation': { ...behind, controls: stock } })
        await flushPromises()
        const food = w.get('[data-testid=control-INVENTORY_1310]').text()
        expect(food).toContain('Stok: Persediaan makanan')
        expect(food).toContain('Buku stok, dinilai menurut kategori barangnya')
        expect(food).not.toMatch(/Inventory|stock ledger/)
        const grni = w.get('[data-testid=control-INVENTORY_2130]').text()
        expect(grni).toContain('Barang diterima belum ditagih')
        expect(grni).not.toContain('Stok:')
        expect(grni).toContain('Barang diterima dikurangi retur')
        expect(grni).not.toContain('Goods received')
      } finally {
        await setLocale('en')
      }
    })
  })

  it('shows the dates inside the text of a ledger entry as dates of the language', async () => {
    const ledger = answers['/ledger'] as { lines: object[] }
    const w = await mountView(GeneralLedgerView, ['accounting.view'], '', { '/ledger': { ...ledger, lines: [{ ...ledger.lines[0], description: 'Day close 2026-11-24' }] } })
    await flushPromises()
    await w.get('select[name=account]').setValue(1)
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=entry-0]').text()).toContain('Day close 24 Nov 2026')
    expect(w.get('[data-testid=entry-0]').text()).not.toContain('2026-11-24')
  })

  it('needs accounting.view', async () => {
    for (const component of [TrialBalanceView, GeneralLedgerView, ReconciliationView]) {
      const w = await mountView(component, [])
      await flushPromises()
      expect(w.find('[data-testid=no-access]').exists()).toBe(true)
      expect(GET).not.toHaveBeenCalled()
    }
  })
})

describe('report views, what is seen is what is sent', () => {
  it.each([
    ['the general ledger', GeneralLedgerView, ''],
    ['the trial balance', TrialBalanceView, ''],
    ['the reconciliation', ReconciliationView, ''],
  ])('%s does not load while a date is half typed, and says why', async (_name, component) => {
    GET = vi.fn()
    const w = await mountView(component)
    await flushPromises()
    const before = GET.mock.calls.length
    await w.get('form input[data-slot=date-input-text]').setValue('3/2')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })
})
