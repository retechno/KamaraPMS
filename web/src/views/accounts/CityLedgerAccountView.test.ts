import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import { setDisplayTimeZone } from '@/utils/format'
import CityLedgerAccountView from './CityLedgerAccountView.vue'

// The approval dialog is rendered in a portal on the body, not inside the wrapper.
const dlg = (sel: string) => new DOMWrapper(document.body.querySelector(sel) as Element)

let GET = vi.fn()
let POST = vi.fn()
let openPdf = vi.fn()
vi.mock('@/utils/documents', async (orig) => ({ ...(await orig<typeof import('@/utils/documents')>()), openPdf: (...a: unknown[]) => openPdf(...a) }))
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a) } }))

const account = {
  company_id: 1, code: 'ACME', name: 'Acme Corp', is_active: true, credit_limit: '1000000', payment_terms_days: 30, transferred: '300000', received: '100000',
  adjusted: '0', balance: '200000', available: '800000',
}
const aging = { as_of: '2026-09-30', total: '200000', buckets: [{ label: '0-30', amount: '200000' }, { label: '31-60', amount: '0' }, { label: '61-90', amount: '0' }, { label: '90+', amount: '0' }] }
const statement = {
  company: account, from: null, to: null, opening_balance: '0', total_debit: '300000', total_credit: '100000', closing_balance: '200000',
  lines: [
    { date: '2026-09-30', kind: 'TRANSFER', number: 'PAY000002', description: 'Folio FOL000001', status: 'POSTED', debit: '300000', credit: '0', balance: '300000', guest_name: 'Siti Nurhaliza', folio_number: 'FOL000001' },
    { date: '2026-09-30', kind: 'RECEIPT', number: 'CLR000001', description: 'Receipt (BANK_TRANSFER)', status: 'POSTED', debit: '0', credit: '100000', balance: '200000' },
    { date: '2026-09-29', kind: 'RECEIPT', number: 'CLR000000', description: 'Receipt (CASH)', status: 'VOIDED', debit: '0', credit: '5', balance: '200000' },
  ],
}
const receipts = [
  { id: 31, receipt_number: 'CLR000001', company_id: 1, amount: '100000', payment_method: 'BANK_TRANSFER', business_date: '2026-09-30', status: 'POSTED' },
  { id: 30, receipt_number: 'CLR000000', company_id: 1, amount: '5', payment_method: 'CASH', business_date: '2026-09-29', status: 'VOIDED' },
]

const candidates = [
  { payment_id: 41, payment_number: 'PAY000041', business_date: '2026-09-29', folio_number: 'FOL000041', confirmation_number: 'RES1', guest_name: 'Siti', room_numbers: '101', checked_out_at: '2026-09-30T05:00:00Z', amount: '300000', credited: '0', net: '300000', stay_status: 'CHECKED_OUT', invoiceable: true },
  { payment_id: 42, payment_number: 'PAY000042', business_date: '2026-09-30', folio_number: 'FOL000042', confirmation_number: 'RES2', guest_name: 'Andi', room_numbers: '102', checked_out_at: null, amount: '50000', credited: '0', net: '50000', stay_status: 'OPEN', invoiceable: false },
  { payment_id: 43, payment_number: 'PAY000043', business_date: '2026-09-30', folio_number: 'FOL000043', confirmation_number: 'RES3', guest_name: 'Budi', room_numbers: '103', checked_out_at: '2026-09-30T06:00:00Z', amount: '200000', credited: '0', net: '200000', stay_status: 'CHECKED_OUT', invoiceable: true },
]
const invoices = [
  { id: 51, invoice_number: 'CINV000001', company_id: 1, invoice_date: '2026-09-30', due_date: '2026-10-30', total: '500000', credited: '0', written_off: '0', paid: '100000', outstanding: '400000', payment_status: 'PARTIAL', status: 'ISSUED' },
  { id: 50, invoice_number: 'CINV000000', company_id: 1, invoice_date: '2026-09-20', due_date: '2026-10-20', total: '10', credited: '0', written_off: '0', paid: '0', outstanding: '0', payment_status: 'VOID', status: 'VOIDED' },
  { id: 49, invoice_number: 'CINV-PAID', company_id: 1, invoice_date: '2026-09-10', due_date: '2026-10-10', total: '7', credited: '0', written_off: '0', paid: '7', outstanding: '0', payment_status: 'PAID', status: 'ISSUED' },
]

/** What the mock answers for the credit notes and write-offs of the company; a test that needs some sets it before it mounts. */
let adjustmentList: unknown[] = []
let reminderList: unknown[] = []
/** The invoices the mock answers; a test that needs others sets it before it mounts. */
let invoiceList: unknown[] = invoices
/** The receipts and what the account adds to the fixture; the KD-27 tests set them before they mount. */
let receiptList: unknown[] = receipts
let accountExtra: Record<string, unknown> = {}

function mountView(permissions = ['cityledger.read', 'cityledger.receive', 'cityledger.invoice']) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, email: 'clerk@hotel.com', is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  GET = vi.fn(async (path: string) => {
    if (path.endsWith('/adjustments')) return { data: { data: adjustmentList } }
    if (path.endsWith('/reminders')) return { data: { data: reminderList } }
    if (path.endsWith('/aging')) return { data: aging }
    if (path.endsWith('/statement')) return { data: statement }
    if (path.endsWith('/receipts')) return { data: { data: receiptList } }
    if (path.endsWith('/invoice-candidates')) return { data: { data: candidates } }
    if (path.endsWith('/invoices')) return { data: { data: invoiceList } }
    return { data: { ...account, ...accountExtra } }
  })
  POST = vi.fn().mockResolvedValue({ data: {} })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(CityLedgerAccountView, { props: { id: '1' }, global: { plugins: [pinia, router] }, attachTo: document.body })
}

describe('CityLedgerAccountView', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    GET = vi.fn()
    POST = vi.fn()
    adjustmentList = []
    invoiceList = invoices
    receiptList = receipts
    accountExtra = {}
    openPdf = vi.fn().mockResolvedValue(undefined)
    document.body.innerHTML = ''
  })

  it('shows the balance, the aging and the statement with voided lines struck', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid=balance]').text()).toBe('200,000')
    expect(w.get('[data-testid=aging]').text()).toContain('0-30')
    expect(w.get('[data-testid=aging]').text()).toContain('200,000')
    expect(w.get('[data-testid=line-PAY000002]').text()).toContain('Siti Nurhaliza')
    expect(w.get('[data-testid=line-CLR000000]').text()).toContain('(voided)')
    expect(w.get('[data-testid=line-CLR000000]').classes()).toContain('voided')
  })

  it('writes the statement lines in the language of the page, with the debit and credit amounts formatted', async () => {
    const w = mountView()
    await flushPromises()
    const transfer = w.get('[data-testid=line-PAY000002]').findAll('td').map((c) => c.text())
    expect(transfer[2]).toContain('Folio FOL000001')
    expect(transfer[4]).toBe('300,000') // debit, with the separators of the language
    expect(transfer[5]).toBe('') // no credit
    const receipt = w.get('[data-testid=line-CLR000001]').findAll('td').map((c) => c.text())
    expect(receipt[2]).toContain('Receipt (Bank transfer)')
    expect(receipt[4]).toBe('')
    expect(receipt[5]).toBe('100,000')
    await setLocale('id')
    try {
      await flushPromises()
      expect(w.get('[data-testid=line-CLR000001]').text()).toContain('Penerimaan (Transfer bank)')
      expect(w.get('[data-testid=line-CLR000001]').text()).toContain('100.000')
    } finally {
      await setLocale('en')
    }
  })

  it('records a receipt with an Idempotency-Key and shows a refusal', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=amount]').setValue('50000')
    await w.get('input[name=reference]').setValue('TRX-9')
    await w.get('[data-testid=receipt-form]').trigger('submit')
    await flushPromises()
    const [path, opts] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/city-ledger/accounts/{id}/receipts')
    expect(opts.params.header['Idempotency-Key']).toBeTruthy()
    // KD-04: the receipt pays the open invoice of the company (CINV000001 still owes 400,000)
    expect(opts.body).toEqual({ amount: '50000', payment_method: 'BANK_TRANSFER', reference_number: 'TRX-9', remarks: undefined, allocations: [{ invoice_id: 51, amount: '50000' }] })
    expect(w.get('[data-testid=notice]').text()).toContain('Receipt recorded')

    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'RECEIPT_EXCEEDS_BALANCE', detail: 'more than the company owes' }))
    await w.get('input[name=amount]').setValue('999999')
    await w.get('[data-testid=receipt-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=form-error]').text()).toContain('RECEIPT_EXCEEDS_BALANCE')
    expect(POST.mock.calls[1]?.[1].params.header['Idempotency-Key']).not.toBe(opts.params.header['Idempotency-Key']) // a new attempt after an answer
  })

  describe('KD-04: a payment from the company pays its open invoices', () => {
    // two open invoices: CINV000061 (25 Sep, owes 300,000) is older than CINV000001 (30 Sep, owes 400,000); a paid and a voided one are not offered
    const older = { id: 61, invoice_number: 'CINV000061', company_id: 1, invoice_date: '2026-09-25', due_date: '2026-10-25', total: '300000', credited: '0', written_off: '0', paid: '0', outstanding: '300000', payment_status: 'UNPAID', status: 'ISSUED' }
    const alloc = (w: ReturnType<typeof mountView>, id: number) => (w.get(`input[name=alloc_${id}]`).element as HTMLInputElement).value
    const sent = () => (POST.mock.calls[0] as [string, { body: { allocations?: unknown } }])[1].body.allocations

    it('lists the open invoices oldest first and fills the allocations from the oldest', async () => {
      invoiceList = [...invoices, older]
      const w = mountView()
      await flushPromises()
      const rows = w.findAll('[data-testid^=alloc-row-]').map((r) => r.attributes('data-testid'))
      expect(rows).toEqual(['alloc-row-CINV000061', 'alloc-row-CINV000001'])
      expect(w.get('[data-testid=alloc-row-CINV000061]').text()).toContain('300,000') // what it still owes
      await w.get('input[name=amount]').setValue('500000')
      expect(alloc(w, 61)).toBe('300000')
      expect(alloc(w, 51)).toBe('200000')
      expect(w.get('[data-testid=unallocated]').text()).toContain('0')
      await w.get('input[name=amount]').setValue('800000')
      expect(alloc(w, 51)).toBe('400000')
      expect(w.get('[data-testid=unallocated]').text()).toContain('100,000') // more than the invoices owe: on account
      await w.get('[data-testid=receipt-form]').trigger('submit')
      await flushPromises()
      expect(sent()).toEqual([{ invoice_id: 61, amount: '300000' }, { invoice_id: 51, amount: '400000' }])
    })

    it('keeps what the clerk changed, and splits again from the oldest on request', async () => {
      invoiceList = [...invoices, older]
      const w = mountView()
      await flushPromises()
      await w.get('input[name=amount]').setValue('500000')
      await w.get('input[name=alloc_61]').setValue('')
      await w.get('input[name=alloc_51]').setValue('400000')
      expect(w.get('[data-testid=unallocated]').text()).toContain('100,000')
      await w.get('input[name=amount]').setValue('450000') // the amount changes: the split the clerk made stays
      expect(alloc(w, 51)).toBe('400000')
      expect(alloc(w, 61)).toBe('')
      await w.get('[data-testid=allocate-oldest]').trigger('click') // split again from the oldest
      expect(alloc(w, 61)).toBe('300000')
      expect(alloc(w, 51)).toBe('150000')
      await w.get('input[name=alloc_61]').setValue('')
      await w.get('input[name=alloc_51]').setValue('400000')
      await w.get('[data-testid=receipt-form]').trigger('submit')
      await flushPromises()
      expect(sent()).toEqual([{ invoice_id: 51, amount: '400000' }]) // an empty line pays nothing
    })

    it('does not send more than the amount or more than an invoice owes, and says why', async () => {
      invoiceList = [...invoices, older]
      const w = mountView()
      await flushPromises()
      await w.get('input[name=amount]').setValue('100000')
      await w.get('input[name=alloc_61]').setValue('350000')
      expect(w.get('input[name=alloc_61]').attributes('aria-invalid')).toBe('true')
      expect(w.get('[data-testid=alloc-error]').text()).toContain('more than')
      expect(w.get('[data-testid=receipt-submit]').attributes('disabled')).toBeDefined()
      await w.get('input[name=alloc_61]').setValue('100000.5') // three decimals are taken, the sum is exact
      await w.get('input[name=amount]').setValue('100000.5')
      expect(w.get('[data-testid=receipt-submit]').attributes('disabled')).toBeUndefined()
      expect(w.find('[data-testid=alloc-error]').exists()).toBe(false)
    })

    it('records a payment on account when the company has no open invoice', async () => {
      invoiceList = invoices.filter((i) => i.id !== 51)
      const w = mountView()
      await flushPromises()
      expect(w.find('[data-testid=allocations]').exists()).toBe(false)
      await w.get('input[name=amount]').setValue('50000')
      await w.get('[data-testid=receipt-form]').trigger('submit')
      await flushPromises()
      expect(sent()).toBeUndefined()
    })
  })

  describe('KD-27: a recorded receipt is allocated later, and a wrong allocation is released', () => {
    // CLR000001 (100,000) pays 40,000 of CINV000001 since the 29th; 60,000 of it is still on account
    const allocation = { id: 71, invoice_id: 51, invoice_number: 'CINV000001', amount: '40000', allocated_on: '2026-09-29', released_at: null, released_on: null }
    const withLeft = () => {
      receiptList = [{ ...receipts[0], business_date: '2026-09-29', allocations: [allocation], allocated: '40000', unallocated: '60000' }, { ...receipts[1], allocations: [], allocated: '0', unallocated: '0' }]
      accountExtra = { unallocated: '60000' }
    }
    const form = (w: ReturnType<typeof mountView>) => w.get('[data-testid=allocate-form]')

    it('shows what is not allocated and allocates it to the open invoices with an Idempotency-Key', async () => {
      withLeft()
      const w = mountView()
      await flushPromises()
      expect(w.get('[data-testid=account-unallocated]').text()).toContain('60,000')
      expect(w.get('[data-testid=left-CLR000001]').text()).toContain('60,000')
      expect(w.find('[data-testid=allocate-CLR000000]').exists()).toBe(false) // voided
      expect(w.get('[data-testid=allocation-71]').text()).toContain('CINV000001')
      await w.get('[data-testid=allocate-CLR000001]').trigger('click')
      await flushPromises()
      expect(form(w).text()).toContain('60,000')
      expect((form(w).get('input[name=alloc_51]').element as HTMLInputElement).value).toBe('60000') // filled from the oldest
      await form(w).get('form').trigger('submit')
      await flushPromises()
      const [path, opts] = POST.mock.calls[0] as [string, { params: { path: unknown; header: Record<string, string> }; body: unknown }]
      expect(path).toBe('/api/v1/properties/{propertyId}/city-ledger/receipts/{id}/allocations')
      expect(opts.params.path).toEqual({ propertyId: 7, id: 31 })
      expect(opts.params.header['Idempotency-Key']).toBeTruthy()
      expect(opts.body).toEqual({ allocations: [{ invoice_id: 51, amount: '60000' }] })
      expect(w.get('[data-testid=notice]').text()).toContain('Receipt CLR000001 now pays CINV000001')
      expect(w.find('[data-testid=allocate-form]').exists()).toBe(false)
    })

    it('keeps the form open on a refusal and tries with a new key', async () => {
      withLeft()
      const w = mountView()
      await flushPromises()
      await w.get('[data-testid=allocate-CLR000001]').trigger('click')
      POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'ALLOCATION_EXCEEDS_UNALLOCATED', detail: 'more than is left' }))
      await form(w).get('form').trigger('submit')
      await flushPromises()
      expect(form(w).get('[data-testid=allocate-error]').text()).toContain('ALLOCATION_EXCEEDS_UNALLOCATED')
      await form(w).get('form').trigger('submit')
      await flushPromises()
      expect(POST.mock.calls[1]?.[1].params.header['Idempotency-Key']).not.toBe(POST.mock.calls[0]?.[1].params.header['Idempotency-Key'])
    })

    it('does not offer Allocate without what is left, without an open invoice or without cityledger.receive', async () => {
      withLeft()
      invoiceList = invoices.filter((i) => i.id !== 51)
      let w = mountView()
      await flushPromises()
      expect(w.find('[data-testid=allocate-CLR000001]').exists()).toBe(false) // nothing to pay
      expect(w.find('[data-testid=release-71]').exists()).toBe(false) // the invoice is not issued here
      invoiceList = invoices
      w = mountView(['cityledger.read'])
      await flushPromises()
      expect(w.find('[data-testid=allocate-CLR000001]').exists()).toBe(false)
      expect(w.find('[data-testid=release-71]').exists()).toBe(false)
      receiptList = receipts.map((r) => ({ ...r, allocations: [], allocated: r.amount, unallocated: '0' }))
      w = mountView()
      await flushPromises()
      expect(w.find('[data-testid=allocate-CLR000001]').exists()).toBe(false)
      expect(w.find('[data-testid=left-CLR000001]').exists()).toBe(false)
    })

    it('releases an allocation with a reason and an approval for its amount, and shows a released one struck', async () => {
      withLeft()
      const w = mountView()
      await flushPromises()
      await w.get('[data-testid=release-71]').trigger('click')
      expect(w.get('[data-testid=void-form]').text()).toContain('Release the allocation to CINV000001')
      await w.get('input[name=void_reason]').setValue('wrong invoice')
      await w.get('[data-testid=void-continue]').trigger('click')
      await dlg('input[name=approval_password]').setValue('secret')
      await dlg('[data-testid=approval-dialog]').trigger('submit')
      await flushPromises()
      expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/city-ledger/receipt-allocations/{id}/release', {
        params: { path: { propertyId: 7, id: 71 } }, body: { reason: 'wrong invoice', approval: { email: 'clerk@hotel.com', password: 'secret' } },
      })
      expect(w.get('[data-testid=notice]').text()).toContain('Allocation released')

      receiptList = [{ ...receipts[0], allocations: [{ ...allocation, released_at: '2026-09-30T03:00:00Z', released_on: '2026-09-30', release_reason: 'wrong invoice' }], allocated: '0', unallocated: '100000' }]
      const v = mountView()
      await flushPromises()
      expect(v.get('[data-testid=allocation-71]').text()).toContain('released')
      expect(v.get('[data-testid=allocation-71]').text()).toContain('wrong invoice')
      expect(v.find('[data-testid=allocation-71] .line-through').exists()).toBe(true)
      expect(v.find('[data-testid=release-71]').exists()).toBe(false)
    })
  })

  it('voids only a posted receipt of today, with a reason and an approval', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=void-CLR000000]').exists()).toBe(false) // already voided
    expect(w.find('[data-testid=void-PAY000002]').exists()).toBe(false) // a transfer is voided on its folio
    await w.get('[data-testid=void-CLR000001]').trigger('click')
    expect((w.get('[data-testid=void-continue]').element as HTMLButtonElement).disabled).toBe(true)
    await w.get('input[name=void_reason]').setValue('bounced')
    await w.get('[data-testid=void-continue]').trigger('click')
    await dlg('input[name=approval_password]').setValue('secret')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/city-ledger/receipts/{id}/void', {
      params: { path: { propertyId: 7, id: 31 } }, body: { reason: 'bounced', approval: { email: 'clerk@hotel.com', password: 'secret' } },
    })
    expect(w.get('[data-testid=notice]').text()).toContain('Receipt voided')
  })

  it('prints the statement for the chosen period', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=from]').setValue('2026-09-01')
    await w.get('input[name=to]').setValue('2026-09-30')
    await w.get('[data-testid=print-statement]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/companies/1/statement.pdf?from=2026-09-01&to=2026-09-30')
    await w.get('[data-testid=statement] form').trigger('submit')
    await flushPromises()
    const calls = GET.mock.calls.filter(([p]) => (p as string).endsWith('/statement'))
    expect(calls.at(-1)?.[1].params.query).toEqual({ from: '2026-09-01', to: '2026-09-30' })
  })

  it('lists what can be invoiced, with guests still in house disabled', async () => {
    const original = candidates[0]
    candidates[0] = { ...candidates[0]!, checked_out_at: '2026-09-29T20:00:00Z' } as never // the 30th at 04:00 in Makassar, the 29th in UTC
    setDisplayTimeZone('Asia/Makassar')
    const w = mountView()
    await flushPromises()
    candidates[0] = original as never
    setDisplayTimeZone(null)
    expect(w.get('[data-testid=candidate-PAY000041]').text()).toContain('30 Sep 2026 04:00') // the check-out on the clock of the property, not the UTC date
    expect(w.get('[data-testid=candidate-PAY000041]').text()).not.toContain('2026-09-29')
    expect((w.get('[data-testid=candidate-PAY000041] input').element as HTMLInputElement).disabled).toBe(false)
    expect((w.get('[data-testid=candidate-PAY000042] input').element as HTMLInputElement).disabled).toBe(true)
    expect(w.get('[data-testid=candidate-PAY000042]').text()).toContain('in house')
    expect((w.get('[data-testid=create-invoice]').element as HTMLButtonElement).disabled).toBe(true)
  })

  it('combines the picked transfers into one invoice with an Idempotency-Key', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=pick-all]').setValue(true)
    expect(w.get('[data-testid=create-invoice]').text()).toContain('2 selected, 500,000')
    await w.get('input[name=invoice_notes]').setValue('September')
    await w.get('[data-testid=invoice-builder] form').trigger('submit')
    await flushPromises()
    const [path, opts] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/city-ledger/accounts/{id}/invoices')
    expect(opts.params.header['Idempotency-Key']).toBeTruthy()
    expect(opts.body).toEqual({ payment_ids: [41, 43], notes: 'September' })
    expect(w.get('[data-testid=notice]').text()).toContain('issued')
  })

  // _laporan.md, priority 3 (angka): the total picked and "Taken off" were added as JavaScript floats, so 0.1 + 0.2 showed 0.30000000000000004
  it('adds the transfers picked and what an invoice had taken off in decimals, not in floats', async () => {
    const saved = [...candidates]
    candidates[0] = { ...candidates[0]!, amount: '0.1', net: '0.1' } as never
    candidates[2] = { ...candidates[2]!, amount: '0.2', net: '0.2' } as never
    invoiceList = [{ ...invoices[0]!, credited: '0.1', written_off: '0.2' }]
    try {
      const w = mountView()
      await flushPromises()
      await w.get('[data-testid=pick-all]').setValue(true)
      expect(w.get('[data-testid=create-invoice]').text()).toContain('2 selected, 0.3')
      expect(w.get('[data-testid=create-invoice]').text()).not.toContain('0.30000000000000004')
      expect(w.get('[data-testid=invoice-CINV000001]').text()).toContain('0.3')
      expect(w.get('[data-testid=invoice-CINV000001]').text()).not.toContain('0.30000000000000004')
    } finally {
      candidates.splice(0, candidates.length, ...saved)
      invoiceList = invoices
    }
  })

  it('shows a refused invoice', async () => {
    const w = mountView()
    await flushPromises()
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'TRANSFER_NOT_AVAILABLE', detail: 'already on an invoice' }))
    await w.get('[data-testid=candidate-PAY000041] input').setValue(true)
    await w.get('[data-testid=invoice-builder] form').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=form-error]').text()).toContain('TRANSFER_NOT_AVAILABLE')
  })

  it('prints an invoice and voids an issued one with a reason and an approval', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=print-CINV000001]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/city-ledger/invoices/51/invoice.pdf')
    expect(w.find('[data-testid=void-CINV000000]').exists()).toBe(false) // already voided
    await w.get('[data-testid=void-CINV000001]').trigger('click')
    await w.get('input[name=void_reason]').setValue('wrong company')
    await w.get('[data-testid=void-continue]').trigger('click')
    await dlg('input[name=approval_password]').setValue('secret')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/city-ledger/invoices/{id}/void', {
      params: { path: { propertyId: 7, id: 51 } }, body: { reason: 'wrong company', approval: { email: 'clerk@hotel.com', password: 'secret' } },
    })
    expect(w.get('[data-testid=notice]').text()).toContain('Invoice voided')
  })

  it('shows what each invoice has been paid', async () => {
    const w = mountView()
    await flushPromises()
    const row = w.get('[data-testid=invoice-CINV000001]').text()
    expect(row).toContain('100,000')
    expect(row).toContain('400,000')
    expect(row).toContain('Part paid')
    expect(w.get('[data-testid=invoice-CINV-PAID]').text()).toContain('Paid')
    expect(w.find('[data-testid=pay-CINV-PAID]').exists()).toBe(false) // nothing outstanding
    expect(w.find('[data-testid=pay-CINV000000]').exists()).toBe(false) // voided
  })

  it('pays an invoice with a receipt allocated to it', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=pay-CINV000001]').trigger('click')
    expect((w.get('input[name=pay_amount]').element as HTMLInputElement).value).toBe('400000') // the outstanding amount
    await w.get('input[name=pay_amount]').setValue('150000')
    await w.get('input[name=pay_reference]').setValue('TRX-5')
    await w.get('[data-testid=pay-form]').trigger('submit')
    await flushPromises()
    const [path, opts] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/city-ledger/accounts/{id}/receipts')
    expect(opts.params.header['Idempotency-Key']).toBeTruthy()
    expect(opts.body).toEqual({ amount: '150000', payment_method: 'BANK_TRANSFER', reference_number: 'TRX-5', allocations: [{ invoice_id: 51, amount: '150000' }] })
    expect(w.get('[data-testid=notice]').text()).toContain('CINV000001')
    expect(w.find('[data-testid=pay-form]').exists()).toBe(false)
  })

  it('shows a refused payment and keeps the form open', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=pay-CINV000001]').trigger('click')
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'ALLOCATION_EXCEEDS_INVOICE', detail: 'more than the invoice still owes' }))
    await w.get('[data-testid=pay-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=form-error]').text()).toContain('ALLOCATION_EXCEEDS_INVOICE')
    expect(w.find('[data-testid=pay-form]').exists()).toBe(true)
  })

  it('needs cityledger.receive to pay an invoice', async () => {
    const w = mountView(['cityledger.read'])
    await flushPromises()
    expect(w.find('[data-testid=pay-CINV000001]').exists()).toBe(false)
  })

  it('offers no invoicing without cityledger.invoice', async () => {
    const w = mountView(['cityledger.read'])
    await flushPromises()
    expect(w.find('[data-testid=invoice-builder]').exists()).toBe(false)
    expect(w.find('[data-testid=void-CINV000001]').exists()).toBe(false)
    expect(w.find('[data-testid=print-CINV000001]').exists()).toBe(true)
  })

  it('hides the receipt form without cityledger.receive, and everything without cityledger.read', async () => {
    const reader = mountView(['cityledger.read'])
    await flushPromises()
    expect(reader.find('[data-testid=receipt-form]').exists()).toBe(false)
    expect(reader.find('[data-testid=void-CLR000001]').exists()).toBe(false)
    const none = mountView([])
    await flushPromises()
    expect(none.find('[data-testid=no-access]').exists()).toBe(true)
    expect(GET).not.toHaveBeenCalled()
  })

  const clerk = ['cityledger.read', 'cityledger.receive', 'cityledger.invoice', 'cityledger.credit_note', 'cityledger.write_off']

  it('makes a credit note against an invoice: lines, the total, then an approval', async () => {
    const w = mountView(clerk)
    await flushPromises()
    expect(w.find('[data-testid=credit-CINV000000]').exists()).toBe(false) // voided
    expect(w.find('[data-testid=credit-CINV-PAID]').exists()).toBe(false) // nothing outstanding
    await w.get('[data-testid=credit-CINV000001]').trigger('click')
    await flushPromises()
    expect((w.get('[data-testid=adjust-continue]').element as HTMLButtonElement).disabled).toBe(true)
    await w.get('input[name=line_description_0]').setValue('Room rate dispute')
    await w.get('input[name=line_account_0]').setValue('55')
    await w.get('input[name=line_net_0]').setValue('100000')
    await w.get('[data-testid=add-line]').trigger('click')
    await w.get('input[name=line_description_1]').setValue('Breakfast')
    await w.get('input[name=line_account_1]').setValue('56')
    await w.get('input[name=line_net_1]').setValue('20000')
    expect(w.get('[data-testid=adjust-total]').text()).toBe('120,000')
    await w.get('input[name=adjust_reason]').setValue('settled after the invoice')
    await w.get('[data-testid=adjust-form] form').trigger('submit')
    await dlg('input[name=approval_password]').setValue('secret')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls.at(-1) as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/city-ledger/credit-notes')
    expect(init.params.header['Idempotency-Key']).toBeTruthy()
    expect(init.body).toEqual({
      invoice_id: 51, payment_id: undefined, reason: 'settled after the invoice', approval: { email: 'clerk@hotel.com', password: 'secret' },
      lines: [{ description: 'Room rate dispute', account_id: 55, department_id: null, net_amount: '100000', tax_id: undefined }, { description: 'Breakfast', account_id: 56, department_id: null, net_amount: '20000', tax_id: undefined }],
    })
    expect(w.get('[data-testid=notice]').text()).toContain('The credit note is made')
    expect(w.find('[data-testid=adjust-form]').exists()).toBe(false)
  })

  it('shows a refused line account under that line, in the language of the page', async () => {
    await setLocale('id')
    try {
      const w = mountView(clerk)
      await flushPromises()
      await w.get('[data-testid=credit-CINV000001]').trigger('click')
      await w.get('input[name=line_description_0]').setValue('Room rate dispute')
      await w.get('input[name=line_account_0]').setValue('66')
      await w.get('input[name=line_net_0]').setValue('100000')
      await w.get('input[name=adjust_reason]').setValue('settled after the invoice')
      await w.get('[data-testid=adjust-form] form').trigger('submit')
      // internal/cityledger/adjustments.go: a line of a credit note is booked on a revenue account
      POST.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the credit note is invalid', errors: [{ field: 'lines[0].account_id', code: 'NOT_REVENUE', message: 'the allowance is booked on a revenue account, 6100 is not' }] }))
      await dlg('input[name=approval_password]').setValue('secret')
      await dlg('[data-testid=approval-dialog]').trigger('submit')
      await flushPromises()
      expect(w.get('[data-testid=line-account-error-0]').text()).toBe('Pilih akun pendapatan: nota kredit mengurangi pendapatan.')
    } finally {
      await setLocale('en')
    }
  })

  it('shows a refused write-off account and a refused allocation under their fields', async () => {
    await setLocale('id')
    try {
      const w = mountView(clerk)
      await flushPromises()
      await w.get('[data-testid=writeoff-CINV000001]').trigger('click')
      await w.get('input[name=writeoff_account]').setValue('41')
      await w.get('input[name=adjust_reason]').setValue('the company is closed')
      await w.get('[data-testid=adjust-form] form').trigger('submit')
      POST.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the write-off is invalid', errors: [{ field: 'account_id', code: 'NOT_EXPENSE', message: 'an expense account, or the allowance for doubtful accounts 1240' }] }))
      await dlg('input[name=approval_password]').setValue('secret')
      await dlg('[data-testid=approval-dialog]').trigger('submit')
      await flushPromises()
      expect(w.get('[data-testid=adjust-form]').text()).toContain('Pilih akun beban, atau akun penyisihan piutang (1240).')

      POST.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the receipt is invalid', errors: [{ field: 'allocations', code: 'EXCEEDS_AMOUNT', message: 'the allocations are more than the receipt' }] }))
      await w.get('input[name=amount]').setValue('50000')
      await w.get('[data-testid=receipt-form]').trigger('submit')
      await flushPromises()
      expect(w.get('[data-testid=receipt-allocations-error]').text()).toBe('Jumlah alokasi lebih besar dari jumlah yang diterima.')
    } finally {
      await setLocale('en')
    }
  })

  it('makes a credit note against a transfer that is not on an invoice yet', async () => {
    const w = mountView(clerk)
    await flushPromises()
    await w.get('[data-testid=credit-transfer-PAY000041]').trigger('click')
    await w.get('input[name=line_description_0]').setValue('Charge corrected')
    await w.get('input[name=line_account_0]').setValue('55')
    await w.get('input[name=line_net_0]').setValue('100000')
    await w.get('input[name=adjust_reason]').setValue('500,000 became 400,000')
    await w.get('[data-testid=adjust-form] form').trigger('submit')
    await dlg('input[name=approval_password]').setValue('secret')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    const body = (POST.mock.calls.at(-1) as [string, { body: Record<string, unknown> }])[1].body
    expect(body).toMatchObject({ payment_id: 41, reason: '500,000 became 400,000' })
    expect(body.invoice_id).toBeUndefined()
  })

  it('shows what a credit note took off a transfer and what the invoice will ask', async () => {
    const original = candidates[0]
    candidates[0] = { ...candidates[0]!, credited: '100000', net: '200000' } as never
    const w = mountView(clerk)
    await flushPromises()
    expect(w.get('[data-testid=credited-PAY000041]').text()).toContain('100,000')
    expect(w.get('[data-testid=credited-PAY000041]').text()).toContain('200,000')
    candidates[0] = original as never
  })

  it('writes off what an invoice still owes, charged to an account, with a reason and an approval', async () => {
    const w = mountView(clerk)
    await flushPromises()
    await w.get('[data-testid=writeoff-CINV000001]').trigger('click')
    expect((w.get('input[name=writeoff_amount]').element as HTMLInputElement).value).toBe('400000') // all that is owed
    await w.get('input[name=writeoff_amount]').setValue('150000')
    await w.get('input[name=writeoff_account]').setValue('66')
    await w.get('input[name=adjust_reason]').setValue('the company is closed')
    await w.get('[data-testid=adjust-form] form').trigger('submit')
    await dlg('input[name=approval_password]').setValue('secret')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls.at(-1)?.[0]).toBe('/api/v1/properties/{propertyId}/city-ledger/write-offs')
    expect((POST.mock.calls.at(-1) as [string, { body: unknown }])[1].body).toEqual({ invoice_id: 51, amount: '150000', account_id: 66, department_id: null, reason: 'the company is closed', approval: { email: 'clerk@hotel.com', password: 'secret' } })
    expect(w.get('[data-testid=notice]').text()).toContain('The write-off is made')
  })

  it('lists the credit notes and write-offs and voids a posted one with an approval', async () => {
    adjustmentList = [
      { id: 71, number: 'CN000001', kind: 'CREDIT_NOTE', company_id: 1, invoice_id: 51, invoice_number: 'CINV000001', amount: '110000', business_date: '2026-09-30', reason: 'x', status: 'POSTED', attached_invoice_id: null },
      { id: 72, number: 'WO000001', kind: 'WRITE_OFF', company_id: 1, invoice_id: 51, invoice_number: 'CINV000001', amount: '5000', business_date: '2026-09-29', reason: 'y', status: 'VOIDED', attached_invoice_id: null },
    ]
    const w = mountView(clerk)
    await flushPromises()
    expect(w.get('[data-testid=adjustment-CN000001]').text()).toContain('110,000')
    expect(w.get('[data-testid=adjustment-WO000001]').classes()).toContain('line-through')
    expect(w.find('[data-testid=adjustments] [data-testid=void-WO000001]').exists()).toBe(false) // already voided
    await w.get('[data-testid=adjustments] [data-testid=print-CN000001]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/city-ledger/adjustments/71/credit-note.pdf')
    expect(w.find('[data-testid=print-WO000001]').exists()).toBe(false) // a write-off has no document
    await w.get('[data-testid=adjustments] [data-testid=void-CN000001]').trigger('click')
    await w.get('input[name=void_reason]').setValue('wrong')
    await w.get('[data-testid=void-continue]').trigger('click')
    await dlg('input[name=approval_password]').setValue('secret')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/city-ledger/adjustments/{id}/void', {
      params: { path: { propertyId: 7, id: 71 } }, body: { reason: 'wrong', approval: { email: 'clerk@hotel.com', password: 'secret' } },
    })
  })

  it('does not offer a credit note or a write-off without the permission', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=credit-CINV000001]').exists()).toBe(false)
    expect(w.find('[data-testid=writeoff-CINV000001]').exists()).toBe(false)
    expect(w.find('[data-testid=credit-transfer-PAY000041]').exists()).toBe(false)
  })

  it('lists the payment reminders sent to the company and prints one', async () => {
    reminderList = [
      { id: 91, number: 'REM000001', company_id: 1, level: 2, reminder_date: '2026-09-30', total_outstanding: '400000', total_interest: '2000', created_at: '2026-09-30T01:00:00Z', created_by: 5, items: [{ invoice_id: 51, invoice_number: 'CINV000001', invoice_date: '2026-09-01', due_date: '2026-09-15', outstanding: '400000', days_overdue: 15, interest: '2000' }] },
    ]
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid=reminder-REM000001]').text()).toContain('CINV000001')
    expect(w.get('[data-testid=reminder-REM000001]').text()).toContain('400,000')
    await w.get('[data-testid=reminders] [data-testid=print-REM000001]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/city-ledger/reminders/91/reminder.pdf')
    reminderList = []
  })
})

describe('CityLedgerAccountView, what is seen is what is sent', () => {
  it('does not load while a date is half typed, and says why', async () => {
    const w = mountView()
    await flushPromises()
    const before = GET.mock.calls.length
    await w.get('[data-testid=statement] form input[data-slot=date-input-text]').setValue('3/2')
    await w.get('[data-testid=statement] form').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })
})
