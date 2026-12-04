import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import AgingView from './AgingView.vue'
import BillsView from './BillsView.vue'
import PaymentsView from './PaymentsView.vue'
import SuppliersView from './SuppliersView.vue'

let GET = vi.fn()
let POST = vi.fn()
let PATCH = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a), PATCH: (...a: unknown[]) => PATCH(...a) } }))

const supplier = (id: number, code: string, over: Record<string, unknown> = {}) => ({
  id, code, name: `Supplier ${code}`, payment_terms_days: 30, default_account_id: null, is_active: true, outstanding: '0', created_at: '2026-09-30T00:00:00Z', ...over,
})
const suppliers = [supplier(1, 'PLN', { default_account_id: 5, default_account_code: '6510', default_account_name: 'Electricity', outstanding: '1500000' }), supplier(2, 'OLD', { is_active: false })]
const accounts = [
  { id: 5, code: '6510', name: 'Electricity', account_type: 'EXPENSE', is_postable: true, is_active: true },
  { id: 6, code: '1420', name: 'Prepaid taxes', account_type: 'ASSET', is_postable: true, is_active: true },
  { id: 7, code: '4110', name: 'Room revenue', account_type: 'REVENUE', is_postable: true, is_active: true },
]
const bill = (id: number, number: string, over: Record<string, unknown> = {}) => ({
  id, bill_number: number, supplier_id: 1, supplier_code: 'PLN', supplier_name: 'Supplier PLN', supplier_invoice_number: `INV-${id}`, bill_date: '2026-09-30', due_date: '2026-10-30',
  total: '1000000', paid: '0', outstanding: '1000000', status: 'POSTED', payment_status: 'UNPAID', journal_id: 9, journal_number: 'JV000009', void_journal_id: null, voided_at: null,
  created_at: '2026-09-30T00:00:00Z', ...over,
})
const bills = [bill(1, 'BILL000001'), bill(2, 'BILL000002', { status: 'VOIDED', payment_status: 'VOIDED', outstanding: '0' })]
const payment = (id: number, number: string, over: Record<string, unknown> = {}) => ({
  id, payment_number: number, supplier_id: 1, supplier_code: 'PLN', supplier_name: 'Supplier PLN', payment_date: '2026-09-30', amount: '400000', payment_method: 'BANK_TRANSFER',
  status: 'POSTED', journal_id: 12, journal_number: 'JV000012', void_journal_id: null, voided_at: null, created_at: '2026-09-30T00:00:00Z', ...over,
})

let openDay = '' // the business date of the property, when a test needs the clock
function mountView(component: object, permissions = ['payables.view', 'payables.manage', 'payables.post', 'accounting.view'], query = '/', override?: (path: string) => unknown) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, email: 'a@b.c', is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  usePropertyStore().currentId = 7
  if (openDay) usePropertyStore().clock = { business_date: openDay } as never
  GET = vi.fn(async (path: string) => {
    const overridden = override?.(path)
    if (overridden !== undefined) return overridden
    if (path.endsWith('/open-bills')) return { data: { data: [{ bill_id: 1, bill_number: 'BILL000001', supplier_invoice_number: 'INV-1', bill_date: '2026-09-30', due_date: '2026-10-30', total: '1000000', outstanding: '600000' }, { bill_id: 3, bill_number: 'BILL000003', supplier_invoice_number: 'INV-3', bill_date: '2026-09-30', due_date: '2026-11-30', total: '500000', outstanding: '500000' }] } }
    if (path.endsWith('/suppliers')) return { data: { data: suppliers } }
    if (path.endsWith('/bills/{id}')) return { data: bill(1, 'BILL000001', { paid: '400000', lines: [{ line_no: 1, account_id: 5, account_code: '6510', account_name: 'Electricity', amount: '1000000' }] }) }
    if (path.endsWith('/bills')) return { data: { data: bills } }
    if (path.endsWith('/payments/{id}')) return { data: payment(1, 'SPAY000001', { allocations: [{ bill_id: 1, bill_number: 'BILL000001', supplier_invoice_number: 'INV-1', amount: '400000' }] }) }
    if (path.endsWith('/payments')) return { data: { data: [payment(1, 'SPAY000001')] } }
    if (path.endsWith('/aging')) {
      const z = { CURRENT: '0', DAYS_1_30: '0', DAYS_31_60: '0', DAYS_61_90: '0', DAYS_OVER_90: '0' }
      return { data: { as_of: '2026-10-02', total: '1500000', unapplied_credit: '0', net: '1500000', buckets: { ...z, CURRENT: '500000', DAYS_1_30: '1000000' }, suppliers: [{ supplier_id: 1, supplier_code: 'PLN', supplier_name: 'Supplier PLN', total: '1500000', unapplied_credit: '0', net: '1500000', credits: [], buckets: { ...z, CURRENT: '500000', DAYS_1_30: '1000000' }, bills: [{ bill_id: 1, bill_number: 'BILL000001', supplier_invoice_number: 'INV-1', bill_date: '2026-09-30', due_date: '2026-09-30', days_overdue: 2, outstanding: '1000000' }] }] } }
    }
    return { data: { data: accounts } } // the chart
  })
  POST = vi.fn().mockResolvedValue({ data: { bill_number: 'BILL000004', payment_number: 'SPAY000002' } })
  PATCH = vi.fn().mockResolvedValue({ data: {} })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return router.push(query).then(async () => {
    await router.isReady()
    return mount(component, { global: { plugins: [pinia, router], stubs: { ApprovalDialog: { name: 'ApprovalDialog', emits: ['approve', 'cancel'], template: '<div data-testid="approval" />' } } } })
  })
}

describe('payables views', () => {
  beforeEach(() => {
    GET = vi.fn()
    POST = vi.fn()
    PATCH = vi.fn()
  })

  it('lists suppliers with what is owed and hides the inactive ones', async () => {
    const w = await mountView(SuppliersView)
    await flushPromises()
    expect(w.get('[data-testid=supplier-PLN]').text()).toContain('6510 - Electricity')
    expect(w.get('[data-testid=owed]').text()).toBe('1,500,000')
    expect(w.find('[data-testid=supplier-OLD]').exists()).toBe(false)
    await w.get('input[name=inactive]').setValue(true)
    expect(w.find('[data-testid=supplier-OLD]').exists()).toBe(true)
  })

  it('creates and edits a supplier and shows a refusal', async () => {
    const w = await mountView(SuppliersView)
    await flushPromises()
    await w.get('[data-testid=new-supplier]').trigger('click')
    await w.get('input[name=code]').setValue('PAM')
    await w.get('input[name=name]').setValue('PAM Water')
    await w.get('input[name=payment_terms_days]').setValue('14')
    await w.get('select[name=default_account_id]').setValue(5)
    await w.get('[data-testid=supplier-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1].body).toMatchObject({ code: 'PAM', name: 'PAM Water', payment_terms_days: 14, default_account_id: 5, is_active: true })
    expect(w.get('[data-testid=notice]').text()).toContain('saved')
    await w.get('[data-testid=edit-PLN]').trigger('click')
    expect((w.get('input[name=code]').element as HTMLInputElement).disabled).toBe(true)
    PATCH.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the supplier is invalid', errors: [{ field: 'email', code: 'INVALID_EMAIL', message: 'not an e-mail address' }] } as never))
    await w.get('[data-testid=supplier-form]').trigger('submit')
    await flushPromises()
    expect(PATCH.mock.calls[0]?.[1].params.path).toEqual({ propertyId: 7, id: 1 })
    expect(w.get('[data-testid=supplier-form]').text()).toContain('not an e-mail address')
  })

  it('enters a bill with its default account, only when the total is above zero', async () => {
    const w = await mountView(BillsView)
    await flushPromises()
    expect(w.get('[data-testid=bill-BILL000002]').classes()).toContain('voided')
    await w.get('[data-testid=new-bill]').trigger('click')
    expect(w.findAll('select[name=account_0] option').map((o) => o.text())).toEqual(['Choose an account', '6510 · Electricity', '1420 · Prepaid taxes']) // no revenue accounts
    await w.get('select[name=supplier_id]').setValue(1)
    expect((w.get('select[name=account_0]').element as HTMLSelectElement).value).toBe('5') // the supplier's usual account
    await w.get('input[name=invoice]').setValue('INV-77')
    await w.get('input[name=bill_date]').setValue('2026-09-30')
    expect((w.get('[data-testid=bill-post]').element as HTMLButtonElement).disabled).toBe(true)
    await w.get('input[name=amount_0]').setValue('1000000')
    await w.get('[data-testid=add-line]').trigger('click')
    await w.get('select[name=account_1]').setValue(6)
    await w.get('input[name=amount_1]').setValue('110000')
    expect(w.get('[data-testid=bill-total]').text()).toBe('1,110,000')
    await w.get('[data-testid=bill-form]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/payables/bills')
    expect(init.params.header['Idempotency-Key']).toBeTruthy()
    expect(init.body).toEqual({
      supplier_id: 1, supplier_invoice_number: 'INV-77', bill_date: '2026-09-30', due_date: null, description: undefined,
      lines: [{ account_id: 5, description: undefined, amount: '1000000' }, { account_id: 6, description: undefined, amount: '110000' }],
    })
    expect(w.get('[data-testid=notice]').text()).toContain('BILL000004')
  })

  it('shows the lines of a bill and voids it with a reason and an approval', async () => {
    const unpaid = { data: bill(1, 'BILL000001', { paid: '0', credited: '0', lines: [{ line_no: 1, account_id: 5, account_code: '6510', account_name: 'Electricity', amount: '1000000' }] }) }
    const w = await mountView(BillsView, undefined, '/', (path) => (path.endsWith('/bills/{id}') ? unpaid : undefined))
    await flushPromises()
    await w.get('[data-testid=bill-BILL000001]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=bill-detail]').text()).toContain('6510 · Electricity')
    await w.get('[data-testid=void]').trigger('click')
    expect((w.get('[data-testid=void-ask]').element as HTMLButtonElement).disabled).toBe(true)
    await w.get('input[name=reason]').setValue('duplicate')
    await w.get('[data-testid=void-ask]').trigger('submit')
    const dialog = w.findComponent({ name: 'ApprovalDialog' })
    dialog.vm.$emit('approve', { email: 'a@b.c', password: 'pw' })
    await flushPromises()
    const [path, init] = POST.mock.calls.at(-1) as [string, { params: { path: unknown }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/payables/bills/{id}/void')
    expect(init.params.path).toEqual({ propertyId: 7, id: 1 })
    expect(init.body).toEqual({ reason: 'duplicate', approval: { email: 'a@b.c', password: 'pw' } })
  })

  it('offers no void on a bill that is paid or credited, as the server refuses it (BILL_HAS_PAYMENTS, BILL_HAS_CREDIT_NOTES)', async () => {
    for (const over of [{ paid: '400000', credited: '0' }, { paid: '0', credited: '100000' }]) {
      const w = await mountView(BillsView, undefined, '/', (path) => (path.endsWith('/bills/{id}') ? { data: bill(1, 'BILL000001', { ...over, lines: [] }) } : undefined))
      await flushPromises()
      await w.get('[data-testid=bill-BILL000001]').trigger('click')
      await flushPromises()
      expect(w.find('[data-testid=void]').exists()).toBe(false)
      expect(w.get('[data-testid=void-blocked]').text()).toContain('void its payments and credit notes first')
      expect(w.find('[data-testid=credit-note]').exists()).toBe(true) // a credit note can still be entered
    }
  })

  // D2b #7: the bill says what the guards of the void answer (internal/payables/bills.go voidGuarded, the same CheckVoid and CheckBillLine the void asks)
  it.each([
    [{ stock_matched: true, asset_line: false }, 'matched to goods received'],
    [{ stock_matched: false, asset_line: true }, 'cancel the asset first'],
  ])('offers no void on a bill that the inventory or the fixed assets hold (%o)', async (over, why) => {
    const w = await mountView(BillsView, undefined, '/', (path) => (path.endsWith('/bills/{id}') ? { data: bill(1, 'BILL000001', { paid: '0', credited: '0', ...over, lines: [] }) } : undefined))
    await flushPromises()
    await w.get('[data-testid=bill-BILL000001]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=void]').exists()).toBe(false)
    expect(w.get('[data-testid=void-blocked]').text()).toContain(why)
  })

  it('offers the void when neither guard holds the bill', async () => {
    const w = await mountView(BillsView, undefined, '/', (path) => (path.endsWith('/bills/{id}') ? { data: bill(1, 'BILL000001', { paid: '0', credited: '0', stock_matched: false, asset_line: false, lines: [] }) } : undefined))
    await flushPromises()
    await w.get('[data-testid=bill-BILL000001]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=void]').exists()).toBe(true)
  })

  it('names a refused field of a line by its line and label, in the language of the page, never by its path', async () => {
    const w = await mountView(BillsView)
    await flushPromises()
    await w.get('[data-testid=new-bill]').trigger('click')
    await w.get('select[name=supplier_id]').setValue(1)
    await w.get('input[name=invoice]').setValue('INV-77')
    await w.get('input[name=bill_date]').setValue('2026-09-30')
    await w.get('input[name=amount_0]').setValue('1000')
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the bill is invalid', errors: [
      { field: 'lines[0].amount', code: 'NOT_POSITIVE', message: 'an amount above zero' },
      { field: 'lines[0].description', code: 'TOO_LONG', message: 'at most 300 characters' },
    ] } as never))
    await w.get('[data-testid=bill-form]').trigger('submit')
    await flushPromises()
    const notice = w.get('[data-testid=bill-error]').text()
    expect(notice).toContain('Line 1 · Description: at most 300 characters')
    expect(notice).not.toContain('lines[0]')
    expect(notice).not.toContain('an amount above zero') // shown under its input instead
    expect(w.get('[data-testid=line-0]').text()).toContain('an amount above zero')
    try {
      await setLocale('id')
      await flushPromises()
      expect(w.get('[data-testid=bill-error]').text()).toContain('Baris 1 · Keterangan: Terlalu panjang.')
      expect(w.get('[data-testid=line-0]').text()).toContain('Harus lebih dari nol.')
    } finally {
      await setLocale('en')
    }
  })

  it('enters the VAT of a line apart from its amount, the total adding both', async () => {
    const w = await mountView(BillsView)
    await flushPromises()
    await w.get('[data-testid=new-bill]').trigger('click')
    await w.get('select[name=supplier_id]').setValue(1)
    await w.get('input[name=invoice]').setValue('INV-88')
    await w.get('input[name=bill_date]').setValue('2026-09-30')
    await w.get('input[name=amount_0]').setValue('1000000')
    await w.get('input[name=vat_0]').setValue('110000')
    expect(w.get('[data-testid=bill-total]').text()).toBe('1,110,000')
    await w.get('input[name=vat_0]').setValue('-5')
    expect((w.get('[data-testid=bill-post]').element as HTMLButtonElement).disabled).toBe(true)
    await w.get('input[name=vat_0]').setValue('110000')
    await w.get('[data-testid=bill-form]').trigger('submit')
    await flushPromises()
    expect((POST.mock.calls[0] as [string, { body: { lines: unknown[] } }])[1].body.lines).toEqual([{ account_id: 5, description: undefined, amount: '1000000', vat_amount: '110000' }])
  })

  it('shows the VAT of the lines of an opened bill with how it was booked', async () => {
    const w = await mountView(BillsView)
    await flushPromises()
    GET = vi.fn(async (path: string) => {
      if (path.endsWith('/bills/{id}')) return { data: bill(1, 'BILL000001', { lines: [{ line_no: 1, account_id: 5, account_code: '6510', account_name: 'Electricity', amount: '1000000', vat_amount: '110000', vat_treatment: 'CREDITABLE' }, { line_no: 2, account_id: 5, account_code: '6510', account_name: 'Electricity', amount: '5000', vat_amount: '0' }] }) }
      if (path.endsWith('/bills')) return { data: { data: bills } }
      return { data: { data: [] } }
    })
    await w.get('[data-testid=bill-BILL000001]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=line-vat-1]').text()).toContain('110,000')
    expect(w.get('[data-testid=line-vat-1]').text()).toContain('claimed')
    expect(w.get('[data-testid=line-vat-2]').text()).toBe('—')
  })

  it('filters bills on the server, starting from the supplier in the address', async () => {
    const w = await mountView(BillsView, undefined, '/payables/bills?supplier=1')
    await flushPromises()
    const first = GET.mock.calls.find((c) => String(c[0]).endsWith('/bills'))
    expect(first?.[1].params.query.supplier_id).toBe(1)
    await w.get('input[name=open_only]').setValue(true)
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.filter((c) => String(c[0]).endsWith('/bills')).at(-1)?.[1].params.query.open_only).toBe(true)
  })

  it('pays a supplier by settling open bills, never more than is owed', async () => {
    const w = await mountView(PaymentsView)
    await flushPromises()
    await w.get('[data-testid=new-payment]').trigger('click')
    await w.get('select[name=supplier_id]').setValue(1)
    await flushPromises()
    expect(w.findAll('[data-testid=open-bills] tbody tr')).toHaveLength(2)
    await w.get('input[name=payment_date]').setValue('2026-09-30')
    await w.get('input[name=pay_BILL000001]').setValue('700000') // owed 600000
    expect((w.get('[data-testid=payment-post]').element as HTMLButtonElement).disabled).toBe(true)
    await w.get('[data-testid=pay-all]').trigger('click')
    expect(w.get('[data-testid=payment-total]').text()).toBe('1,100,000')
    await w.get('input[name=pay_BILL000003]').setValue('')
    await w.get('select[name=method]').setValue('CASH')
    await w.get('[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/payables/payments')
    expect(init.params.header['Idempotency-Key']).toBeTruthy()
    expect(init.body).toEqual({ supplier_id: 1, payment_date: '2026-09-30', payment_method: 'CASH', reference_number: undefined, remarks: undefined, allocations: [{ bill_id: 1, amount: '600000' }] })
    expect(w.get('[data-testid=notice]').text()).toContain('SPAY000002')
  })

  it('shows a refused allocation under the bill it was sent for, the server naming it by its place in the payment', async () => {
    const w = await mountView(PaymentsView)
    await flushPromises()
    await w.get('[data-testid=new-payment]').trigger('click')
    await w.get('select[name=supplier_id]').setValue(1)
    await flushPromises()
    await w.get('input[name=payment_date]').setValue('2026-09-30')
    await w.get('input[name=pay_BILL000003]').setValue('500000') // the only allocation sent: allocations[0]
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the payment is invalid', errors: [
      { field: 'allocations[0].amount', code: 'EXCEEDS_OUTSTANDING', message: 'more than the 400000 still owed on the bill' },
    ] } as never))
    await w.get('[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=open-BILL000003]').text()).toContain('more than the 400000 still owed')
    expect(w.get('[data-testid=open-BILL000001]').text()).not.toContain('still owed on the bill')
    expect(w.get('[data-testid=payment-error]').text()).not.toContain('allocations[0]')
  })

  it('shows a payment with what it settled and voids it with an approval', async () => {
    const w = await mountView(PaymentsView)
    await flushPromises()
    await w.get('[data-testid=payment-SPAY000001]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=payment-detail]').text()).toContain('BILL000001')
    await w.get('[data-testid=void]').trigger('click')
    await w.get('input[name=reason]').setValue('paid twice')
    await w.get('[data-testid=void-ask]').trigger('submit')
    w.findComponent({ name: 'ApprovalDialog' }).vm.$emit('approve', { email: 'a@b.c', password: 'pw' })
    await flushPromises()
    expect(POST.mock.calls.at(-1)?.[0]).toBe('/api/v1/properties/{propertyId}/payables/payments/{id}/void')
    expect(POST.mock.calls.at(-1)?.[1].body).toEqual({ reason: 'paid twice', approval: { email: 'a@b.c', password: 'pw' } })
  })

  it('shows the aging by bucket with the bills of a supplier on demand', async () => {
    const w = await mountView(AgingView)
    await flushPromises()
    expect(w.get('[data-testid=supplier-PLN]').text()).toContain('1,000,000')
    expect(w.get('[data-testid=totals]').text()).toContain('1,500,000')
    expect(w.find('[data-testid=bills-PLN]').exists()).toBe(false)
    await w.get('[data-testid=supplier-PLN]').trigger('click')
    expect(w.get('[data-testid=bills-PLN]').text()).toContain('BILL000001')
    await w.get('input[name=as_of]').setValue('2026-10-01')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ as_of: '2026-10-01' })
  })

  it('puts every total of the aging under the column it adds up (KD-07)', async () => {
    const w = await mountView(AgingView)
    await flushPromises()
    const heads = w.findAll('[data-testid=aging] thead th').map((th) => th.text())
    const totals = w.get('[data-testid=aging] tfoot [data-testid=totals]').findAll('td').map((td) => td.text())
    expect(totals).toHaveLength(heads.length)
    expect(totals[heads.indexOf('Not due')]).toBe('500,000')
    expect(totals[heads.indexOf('1–30 days')]).toBe('1,000,000')
    expect(totals[heads.indexOf('31–60 days')]).toBe('–')
    expect(totals.at(-1)).toBe('1,500,000')
  })

  it('opens the aging on the business date of the property, and asks the server for it', async () => {
    openDay = '2026-10-13'
    try {
      const w = await mountView(AgingView)
      await flushPromises()
      expect((w.get('input[name=as_of]').element as HTMLInputElement).value).toBe('2026-10-13')
      expect(GET.mock.calls.at(-1)?.[1].params.query).toEqual({ as_of: '2026-10-13' })
    } finally {
      openDay = ''
    }
  })

  it('shows the credit of a supplier that no bill has taken off, in the aging, in the supplier list and on the bill', async () => {
    const z = { CURRENT: '0', DAYS_1_30: '0', DAYS_31_60: '0', DAYS_61_90: '0', DAYS_OVER_90: '0' }
    const aging = {
      as_of: '2026-10-02', total: '1500000', unapplied_credit: '300000', net: '1200000', buckets: { ...z, CURRENT: '1500000' },
      suppliers: [{ supplier_id: 1, supplier_code: 'PLN', supplier_name: 'Supplier PLN', total: '1500000', unapplied_credit: '300000', net: '1200000', buckets: { ...z, CURRENT: '1500000' },
        bills: [{ bill_id: 1, bill_number: 'BILL000001', supplier_invoice_number: 'INV-1', bill_date: '2026-09-30', due_date: '2026-10-30', days_overdue: 0, outstanding: '1500000' }],
        credits: [{ credit_id: 8, credit_number: 'SCN000001', supplier_credit_number: 'CR-77', credit_date: '2026-10-01', unapplied: '300000' }] }],
    }
    const w = await mountView(AgingView, undefined, '/', (p) => (p.endsWith('/aging') ? { data: aging } : undefined))
    await flushPromises()
    expect(w.get('[data-testid=credit-PLN]').text()).toContain('-300,000')
    expect(w.get('[data-testid=net]').text()).toContain('1,200,000')
    await w.get('[data-testid=supplier-PLN]').trigger('click')
    expect(w.get('[data-testid=credits-PLN]').text()).toContain('SCN000001')

    const list = await mountView(SuppliersView, undefined, '/', (p) => (p.endsWith('/suppliers') ? { data: { data: [supplier(1, 'PLN', { outstanding: '1200000', unapplied_credit: '300000' })] } } : undefined))
    await flushPromises()
    expect(list.get('[data-testid=unapplied-PLN]').text()).toContain('300,000')

    const bills = await mountView(BillsView, undefined, '/', (p) => (p.endsWith('/bills/{id}') ? { data: bill(1, 'BILL000001', { paid: '400000', credited: '100000', lines: [] }) } : undefined))
    await flushPromises()
    await bills.get('[data-testid=bill-BILL000001]').trigger('click')
    await flushPromises()
    expect(bills.get('[data-testid=credited]').text()).toContain('100,000')
    expect(bills.get('[data-testid=credit-note]').attributes('href')).toBe('/payables/credit-notes?bill=1')
  })

  it('shows only what the role may do', async () => {
    const viewer = ['payables.view']
    const s = await mountView(SuppliersView, viewer)
    await flushPromises()
    expect(s.find('[data-testid=new-supplier]').exists()).toBe(false)
    expect(s.find('[data-testid=edit-PLN]').exists()).toBe(false)
    const b = await mountView(BillsView, viewer)
    await flushPromises()
    expect(b.find('[data-testid=new-bill]').exists()).toBe(false)
    await b.get('[data-testid=bill-BILL000001]').trigger('click')
    await flushPromises()
    expect(b.find('[data-testid=void]').exists()).toBe(false)
    const p = await mountView(PaymentsView, viewer)
    await flushPromises()
    expect(p.find('[data-testid=new-payment]').exists()).toBe(false)
    for (const component of [SuppliersView, BillsView, PaymentsView, AgingView]) {
      const none = await mountView(component, [])
      await flushPromises()
      expect(none.find('[data-testid=no-access]').exists()).toBe(true)
      expect(GET).not.toHaveBeenCalled()
    }
  })
})

describe('payables views, what is seen is what is sent', () => {
  const half = (w: Awaited<ReturnType<typeof mountView>>, form: string) => w.get(`${form} input[data-slot=date-input-text]`).setValue('3/2')

  it('the aging is not loaded while its date is half typed, and the screen says why', async () => {
    const w = await mountView(AgingView)
    await flushPromises()
    const before = GET.mock.calls.length
    await w.get('input[data-slot=date-input-text]').setValue('3/2')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })

  it('the bills filter does not load while a date is half typed', async () => {
    const w = await mountView(BillsView)
    await flushPromises()
    const before = GET.mock.calls.length
    await half(w, 'form:has([data-testid=apply])')
    await w.get('[data-testid=apply]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })

  it('the bill is not posted while its date is half typed', async () => {
    const w = await mountView(BillsView)
    await flushPromises()
    await w.get('[data-testid=new-bill]').trigger('click')
    await w.get('select[name=supplier_id]').setValue(1)
    await w.get('input[name=invoice]').setValue('INV-77')
    await w.get('input[name=amount_0]').setValue('1000000')
    await half(w, '[data-testid=bill-form]')
    await w.get('[data-testid=bill-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled()
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })

  it('the payment is not posted while its date is half typed', async () => {
    const w = await mountView(PaymentsView)
    await flushPromises()
    await w.get('[data-testid=new-payment]').trigger('click')
    await w.get('select[name=supplier_id]').setValue(1)
    await flushPromises()
    await w.get('[data-testid=pay-all]').trigger('click')
    await half(w, '[data-testid=payment-form]')
    await w.get('[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled()
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })
})
