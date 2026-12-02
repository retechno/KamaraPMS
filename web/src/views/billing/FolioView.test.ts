import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { toastText } from '@/test/toasts'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import FolioView from './FolioView.vue'

// The approval dialog is rendered in a portal on the body, not inside the wrapper.
const dlg = (sel: string) => new DOMWrapper(document.body.querySelector(sel) as Element)

let GET = vi.fn()
let POST = vi.fn()
let PATCH = vi.fn()
let openPdf = vi.fn()
vi.mock('@/utils/documents', async (orig) => ({ ...(await orig<typeof import('@/utils/documents')>()), openPdf: (...a: unknown[]) => openPdf(...a) }))
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a), PATCH: (...a: unknown[]) => PATCH(...a) } }))

const item = (over: object = {}) => ({
  id: 1, folio_id: 3, transaction_type: 'CHARGE', business_date: '2026-09-30', service_date: '2026-09-30', transaction_at: '2026-09-30T13:00:00Z',
  description: 'Minibar', charge_code: 'MINIBAR', quantity: '1', unit_price: '100000', price_mode: 'EXCLUSIVE', base_amount: '100000', discount_amount: '0',
  net_amount: '100000', rounding_adjustment: '0', service_charge_total: '10000', tax_total: '12100', debit: '122100', credit: '0', payment_id: null,
  reversed_by_item_id: null, group_code: 'A', components: [
    { component_type: 'SERVICE_CHARGE', code: 'SVC', name: 'Service', rate: '10.0000', base_amount: '100000', amount: '10000', sequence: 1 },
    { component_type: 'TAX', code: 'VAT', name: 'VAT', rate: '11.0000', base_amount: '110000', amount: '12100', sequence: 1 },
  ], ...over,
})
const folio = (over: object = {}) => ({
  id: 3, folio_number: 'FOL000001', folio_type: 'GUEST', status: 'OPEN', reservation_id: 9, stay_id: null, opened_at: '2026-09-30T13:00:00Z', closed_at: null,
  version: 4, balance: '22100', totals: { debit: '122100', credit: '100000' },
  items: [item(), item({ id: 2, transaction_type: 'PAYMENT', description: 'Payment PAY000001 (CASH)', charge_code: undefined, debit: '0', credit: '100000', payment_id: 7, components: [] })], ...over,
})
const codes = [
  { id: 1, code: 'ROOM', name: 'Room', charge_type: 'ROOM', is_active: true },
  { id: 2, code: 'MINIBAR', name: 'Minibar', charge_type: 'FOOD_BEVERAGE', is_active: true },
]
const companies = [{ id: 21, code: 'ACME', name: 'Acme Corp', is_active: true }]
const ALL = ['folio.read', 'folio.post_charge', 'folio.adjust', 'folio.reverse', 'payment.post', 'payment.void', 'payment.refund']

function mountView(f: object = folio(), permissions = ALL, companiesError?: ApiError, companyList: object[] = companies, siblings: object[] = []) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, email: 'clerk@hotel.com', is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  GET = vi.fn(async (path: string) => {
    if (path.endsWith('/companies') && companiesError) throw companiesError
    if (path.endsWith('/folios')) return { data: { data: siblings } }
    return { data: path.endsWith('/charge-codes') ? { data: codes } : path.endsWith('/companies') ? { data: companyList } : f }
  })
  POST = vi.fn().mockResolvedValue({ data: {} })
  PATCH = vi.fn().mockResolvedValue({ data: {} })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(FolioView, { props: { id: '3' }, global: { plugins: [pinia, router] }, attachTo: document.body })
}

describe('FolioView', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    GET = vi.fn()
    POST = vi.fn()
    PATCH = vi.fn()
    openPdf = vi.fn().mockResolvedValue(undefined)
    document.body.innerHTML = ''
  })

  it('shows the ledger, the balance and the components of an item', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid=balance]').text()).toBe('22,100')
    expect(w.get('[data-testid=item-1]').text()).toContain('122,100')
    expect(w.find('[data-testid=detail-1]').exists()).toBe(false)
    await w.get('[data-testid=toggle-1]').trigger('click')
    expect(w.get('[data-testid=detail-1]').text()).toContain('VAT 11% on 110,000 = 12,100')
  })

  it('names a charge from an outlet as "outlet · bill" with one link to the bill and no repeated number', async () => {
    const trf = item({ id: 8, description: 'Restoran Teratai · RESTO-0001', charge_code: 'TRF', pos_bill: { id: 31, bill_number: 'RESTO-0001', outlet_name: 'Restoran Teratai' }, transfer: { role: 'IN', from: { id: 40, number: 'RESTO-0001' }, to: { id: 3, number: 'FOL000001' }, origin: { id: 40, number: 'RESTO-0001' } }, components: [] })
    const w = mountView(folio({ items: [trf] }), [...ALL, 'pos.order'])
    await flushPromises()
    const row = w.get('[data-testid=item-8]').text()
    expect(row).toContain('Restoran Teratai · RESTO-0001')
    expect(row.match(/RESTO-0001/g)).toHaveLength(1)
    const link = w.get('[data-testid=pos-bill-8] a')
    expect(link.text()).toBe('View details')
    expect(link.attributes('href')).toBe('/pos/bills/31')
  })

  it('offers only what is allowed: reverse a same-day charge, void or refund a payment', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=reverse-1]').exists()).toBe(true)
    expect(w.find('[data-testid=reverse-2]').exists()).toBe(false) // a payment is voided, not reversed
    expect(w.find('[data-testid=void-2]').exists()).toBe(true)
    expect(w.find('[data-testid=refund-2]').exists()).toBe(true)

    const old = mountView(folio({ items: [item({ business_date: '2026-09-29' }), item({ id: 5, reversed_by_item_id: 6 })] }))
    await flushPromises()
    expect(old.find('[data-testid=reverse-1]').exists()).toBe(false) // an earlier day needs an adjustment
    expect(old.find('[data-testid=reverse-5]').exists()).toBe(false) // already reversed

    const reader = mountView(folio(), ['folio.read'])
    await flushPromises()
    expect(reader.find('[data-testid=reverse-1]').exists()).toBe(false)
    expect(reader.find('[data-testid=charge-form]').exists()).toBe(false)
    const closed = mountView(folio({ status: 'CLOSED' }))
    await flushPromises()
    expect(closed.find('[data-testid=charge-form]').exists()).toBe(false)
    expect(closed.find('[data-testid=void-2]').exists()).toBe(false)
  })

  it('posts a charge with an Idempotency-Key and no ROOM codes offered', async () => {
    const w = mountView()
    await flushPromises()
    const options = w.get('select[name=charge_code]').findAll('option').map((o) => o.text())
    expect(options).toEqual(['MINIBAR · Minibar'])
    await w.get('input[name=quantity]').setValue('2')
    await w.get('input[name=unit_price]').setValue('50000')
    await w.get('form[data-testid=charge-form]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: object }]
    expect(path).toBe('/api/v1/properties/{propertyId}/folios/{id}/charges')
    expect(init.params.header['Idempotency-Key']).toBeTruthy()
    expect(init.body).toMatchObject({ charge_code_id: 2, quantity: '2', unit_price: '50000' })
    expect(w.get('[data-testid=notice]').text()).toBe('Charge posted.')
  })

  it('takes a payment', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=amount]').setValue('50000')
    await w.get('select[name=payment_method]').setValue('CARD')
    await w.get('form[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { amount: '50000', payment_method: 'CARD' } })
  })

  it('says a payment is posted in the success colour, and warns of a credit above the balance without refusing it', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=amount]').setValue('99999999')
    expect(w.get('[data-testid=overpay-warning]').text()).toContain('credit')
    await w.get('form[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { amount: '99999999' } })
    const notice = w.get('[data-testid=notice]')
    expect(notice.classes()).toContain('notice')
    expect(notice.classes()).not.toContain('warning')
  })

  it('says the connection was lost when a payment gets no answer, with a message of its own, and clears it on the next attempt', async () => {
    const w = mountView()
    await flushPromises()
    POST = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    await w.get('input[name=amount]').setValue('50000')
    await w.get('form[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=connection-lost]').text()).toBe('Connection lost. The payment may already be recorded. Press Post payment again; it will not be recorded twice.')
    expect(w.get('form[data-testid=payment-form] button[type=submit]').text()).toBe('Post payment') // the message names the button of this page
    setLocale('id')
    await flushPromises()
    expect(w.get('[data-testid=connection-lost]').text()).toContain('Tekan Posting pembayaran lagi')
    expect(w.get('form[data-testid=payment-form] button[type=submit]').text()).toBe('Posting pembayaran')
    setLocale('en')
    POST = vi.fn().mockResolvedValue({ data: {} })
    await w.get('form[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(w.find('[data-testid=connection-lost]').exists()).toBe(false)
    expect(POST.mock.calls[0]?.[1].params.header['Idempotency-Key']).toBeTruthy()
  })

  it('says to check the folio when any other action gets no answer', async () => {
    const w = mountView()
    await flushPromises()
    POST = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    await w.get('input[name=quantity]').setValue('2')
    await w.get('form[data-testid=charge-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=connection-lost]').text()).toBe('Connection lost. Check the folio before trying again.')
  })

  it('takes a payment by QRIS, a method of its own', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('select[name=payment_method]').findAll('option').map((o) => o.text())).toEqual(['Cash', 'Card', 'Bank transfer', 'Other', 'QRIS'])
    await w.get('input[name=amount]').setValue('125000')
    await w.get('select[name=payment_method]').setValue('QRIS')
    await w.get('form[data-testid=payment-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { amount: '125000', payment_method: 'QRIS' } })
  })

  it('reverses an item only after a reason and an approval', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=reverse-1]').trigger('click')
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(false) // the reason comes first
    expect(w.get('form[data-testid=correction-form] button[type=submit]').attributes('disabled')).toBeDefined()
    await w.get('input[name=reason]').setValue('posted twice')
    await w.get('form[data-testid=correction-form]').trigger('submit')
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(true)
    expect(POST).not.toHaveBeenCalled()

    // a wrong password keeps the dialog open with the server's message
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Unauthorized', status: 401, code: 'APPROVAL_INVALID_CREDENTIALS', detail: 'the approver email or password is incorrect' }))
    await dlg('input[name=approval_password]').setValue('wrong')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(dlg('[data-testid=approval-error]').text()).toContain('APPROVAL_INVALID_CREDENTIALS')
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(true)

    POST.mockResolvedValue({ data: {} })
    await dlg('input[name=approval_password]').setValue('right')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls.at(-1)).toEqual(['/api/v1/properties/{propertyId}/folio-items/{id}/reverse', {
      params: { path: { propertyId: 7, id: 1 } }, body: { reason: 'posted twice', approval: { email: 'clerk@hotel.com', password: 'right' } },
    }])
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(false)
    expect(w.get('[data-testid=notice]').text()).toBe('Item reversed.')
  })

  it('moves a charge to another open folio of the reservation after a reason and an approval', async () => {
    const siblings = [
      { id: 3, folio_number: 'FOL000001', folio_type: 'GUEST', stay_id: 4, status: 'OPEN' },
      { id: 12, folio_number: 'FOL000002', folio_type: 'COMPANY', stay_id: 4, status: 'OPEN' },
      { id: 13, folio_number: 'DEP', folio_type: 'GUEST', stay_id: null, status: 'OPEN' },
    ]
    const w = mountView(folio(), ALL, undefined, companies, siblings)
    await flushPromises()
    expect(GET.mock.calls.some((c) => String(c[0]).endsWith('/folios') && JSON.stringify(c[1]).includes('"reservation_id":9'))).toBe(true)
    expect(w.find('[data-testid=move-2]').exists()).toBe(false) // a payment is not moved
    await w.get('[data-testid=move-1]').trigger('click')
    // the folio itself and the deposit folio (no stay) are not offered
    expect(w.findAll('select[name=move_folio] option').map((o) => o.text())).toEqual(['FOL000002 · Company'])
    await w.get('input[name=reason]').setValue('company pays')
    await w.get('form[data-testid=correction-form]').trigger('submit')
    await dlg('input[name=approval_password]').setValue('right')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls.at(-1)).toEqual(['/api/v1/properties/{propertyId}/folio-items/{id}/transfer', {
      params: { path: { propertyId: 7, id: 1 } }, body: { folio_id: 12, reason: 'company pays', approval: { email: 'clerk@hotel.com', password: 'right' } },
    }])
    expect(w.get('[data-testid=notice]').text()).toContain('moved')
  })

  it('has no move without another folio to move to', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=move-1]').exists()).toBe(false)
  })

  it('refunds with the amount, a reason and an approval', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=refund-2]').trigger('click')
    expect((w.get('input[name=refund_amount]').element as HTMLInputElement).value).toBe('100,000')
    await w.get('input[name=refund_amount]').setValue('30000')
    await w.get('select[name=refund_method]').setValue('CASH')
    await w.get('input[name=refund_reference]').setValue('KW-1')
    await w.get('input[name=reason]').setValue('goodwill')
    await w.get('form[data-testid=correction-form]').trigger('submit')
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls.at(-1) as [string, { params: { path: { id: number }; header: Record<string, string> }; body: object }]
    expect(path).toBe('/api/v1/properties/{propertyId}/payments/{id}/refunds')
    expect(init.params.path.id).toBe(7) // the payment, not the ledger item
    expect(init.params.header['Idempotency-Key']).toBeTruthy()
    expect(init.body).toMatchObject({ amount: '30000', reason: 'goodwill', payment_method: 'CASH', reference_number: 'KW-1' })
  })

  it('offers only the refund methods the property allows, cash by default', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=refund-2]').trigger('click')
    const select = () => w.get('select[name=refund_method]').findAll('option').map((o) => o.text())
    expect(select()).toEqual(['Cash'])
    usePropertyStore().current = { id: 7, refund_methods: ['CASH', 'BANK_TRANSFER'] } as never
    await flushPromises()
    expect(select()).toEqual(['Cash', 'Bank transfer'])
    usePropertyStore().current = { id: 7, refund_methods: ['CASH', 'QRIS'] } as never
    await flushPromises()
    expect(select()).toEqual(['Cash', 'QRIS']) // a refund by QRIS only where the property allows it
  })

  it('posts an adjustment through the approval dialog', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=adjust_amount]').setValue('-50000')
    await w.get('input[name=adjust_reason]').setValue('spilled')
    await w.get('form[data-testid=adjust-form]').trigger('submit')
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(true)
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls.at(-1) as [string, { body: object }]
    expect(path).toBe('/api/v1/properties/{propertyId}/folios/{id}/adjustments')
    expect(init.body).toMatchObject({ charge_code_id: 2, amount: '-50000', reason: 'spilled', approval: { email: 'clerk@hotel.com', password: 'pw' } }) // the minibar: the code that is posted
    expect(w.get('[data-testid=notice]').text()).toBe('Adjustment posted.')
  })

  it('shows field errors of a charge', async () => {
    const w = mountView()
    await flushPromises()
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the charge is invalid', errors: [{ field: 'quantity', code: 'INVALID_VALUE', message: 'a positive number' }] }))
    await w.get('form[data-testid=charge-form]').trigger('submit')
    await flushPromises()
    expect(w.get('form[data-testid=charge-form] [role=alert]').text()).toBe('a positive number')
  })

  it('closes a folio without a stay', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=close]').trigger('click')
    await flushPromises()
    expect(POST.mock.calls[0]).toEqual(['/api/v1/properties/{propertyId}/folios/{id}/close', { params: { path: { propertyId: 7, id: 3 } }, body: { version: 4 } }])
    const linked = mountView(folio({ stay_id: 12 }))
    await flushPromises()
    expect(linked.find('[data-testid=close]').exists()).toBe(false)
  })

  it('prints the bill of an open folio and the invoice of a closed one, and a receipt per payment', async () => {
    const w = mountView(folio(), [...ALL, 'reservation.read'])
    await flushPromises()
    expect(w.get('[data-testid=print-invoice]').text()).toBe('Print bill')
    await w.get('[data-testid=print-invoice]').trigger('click')
    expect(openPdf).toHaveBeenLastCalledWith('/api/v1/properties/7/folios/3/invoice.pdf')
    expect(w.find('[data-testid=receipt-1]').exists()).toBe(false) // a charge has no receipt
    await w.get('[data-testid=receipt-2]').trigger('click')
    expect(openPdf.mock.calls.at(-1)?.[0]).toMatch(/^\/api\/v1\/properties\/7\/payments\/\d+\/receipt\.pdf$/)
    const closed = mountView(folio({ status: 'CLOSED' }), [...ALL, 'reservation.read'])
    await flushPromises()
    expect(closed.get('[data-testid=print-invoice]').text()).toBe('Print invoice')
  })

  it('needs reservation.read to print, and shows a refusal', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=print-invoice]').exists()).toBe(false) // the document names the reservation and the guest
    const p = mountView(folio(), [...ALL, 'reservation.read'])
    await flushPromises()
    openPdf.mockRejectedValue(new ApiError({ type: 't', title: 'Forbidden', status: 403, code: 'PERMISSION_DENIED', detail: 'no' }))
    await p.get('[data-testid=print-invoice]').trigger('click')
    await flushPromises()
    expect(p.find('[data-testid=form-error]').exists()).toBe(false)
    expect(toastText()).toContain('no')
  })

  it('transfers part of the balance to a company with an Idempotency-Key', async () => {
    const w = mountView(folio(), [...ALL, 'cityledger.transfer'])
    await flushPromises()
    expect(w.findAll('select[name=transfer_company] option').map((o) => o.text())).toEqual(['ACME · Acme Corp'])
    await w.get('input[name=transfer_amount]').setValue('15000')
    await w.get('input[name=transfer_reference]').setValue('PO-7')
    await w.get('[data-testid=transfer-form]').trigger('submit')
    await flushPromises()
    const [path, opts] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/api/v1/properties/{propertyId}/folios/{id}/city-ledger-transfers')
    expect(opts.params.header['Idempotency-Key']).toBeTruthy()
    expect(opts.body).toEqual({ company_id: 21, amount: '15000', reference_number: 'PO-7' })
    expect(w.get('[data-testid=notice]').text()).toContain('city ledger')
  })

  it('names the company of a company folio and offers only that company for the transfer', async () => {
    const w = mountView(folio({ folio_type: 'COMPANY', bill_to_company_id: 22, bill_to_company_name: 'Other Corp' }), [...ALL, 'cityledger.transfer'], undefined,
      [...companies, { id: 22, code: 'OTH', name: 'Other Corp', is_active: true }])
    await flushPromises()
    expect(w.get('[data-testid=folio-company]').text()).toContain('Other Corp')
    expect(w.findAll('select[name=transfer_company] option').map((o) => o.text())).toEqual(['OTH · Other Corp'])
  })

  it('shows a refused transfer and hides the form from other roles and closed folios', async () => {
    const w = mountView(folio(), [...ALL, 'cityledger.transfer'])
    await flushPromises()
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'CREDIT_LIMIT_EXCEEDED', detail: 'the transfer would take the company above its credit limit' }))
    await w.get('input[name=transfer_amount]').setValue('15000')
    await w.get('[data-testid=transfer-form]').trigger('submit')
    await flushPromises()
    expect(w.find('[data-testid=form-error]').exists()).toBe(false)
    expect(toastText()).toContain('above its credit limit')
    expect(mountView().find('[data-testid=transfer-form]').exists()).toBe(false)
    const closed = mountView(folio({ status: 'CLOSED' }), [...ALL, 'cityledger.transfer'])
    await flushPromises()
    expect(closed.find('[data-testid=transfer-form]').exists()).toBe(false)
  })

  it('explains when the role cannot pick a company, and offers no refund of a transfer', async () => {
    const denied = mountView(folio(), [...ALL, 'cityledger.transfer'], new ApiError({ type: 't', title: 'Forbidden', status: 403, code: 'PERMISSION_DENIED', detail: 'no' }))
    await flushPromises()
    expect(denied.get('[data-testid=transfer-denied]').text()).toContain('"View city ledger accounts, statements and ageing" or "View reservations and availability"')
    expect(denied.get('[data-testid=transfer-denied]').text()).not.toContain('cityledger.read')
    const transferred = mountView(folio({ items: [item({ id: 2, transaction_type: 'PAYMENT', description: 'Payment PAY000002 (CITY_LEDGER)', debit: '0', credit: '5000', payment_id: 8, components: [] })] }))
    await flushPromises()
    expect(transferred.find('[data-testid=refund-2]').exists()).toBe(false) // the company's receipt settles it
    expect(transferred.find('[data-testid=void-2]').exists()).toBe(true)
  })

  it('needs folio.read', async () => {
    const w = mountView(folio(), ['guest.read'])
    await flushPromises()
    expect(w.find('[data-testid=no-access]').exists()).toBe(true)
    expect(GET).not.toHaveBeenCalled()
  })

  const tabsOf = (w: ReturnType<typeof mountView>) => w.findAll('[data-testid=post-tabs] button').map((b) => b.text())
  const shown = (w: ReturnType<typeof mountView>, form: string) => !w.get(`[data-testid=${form}]`).element.closest('.hidden')

  it('has one tab for each posting form the role may use, the first one open', async () => {
    const w = mountView()
    await flushPromises()
    expect(tabsOf(w)).toEqual(['Charge', 'Payment', 'Adjustment'])
    expect(shown(w, 'charge-form')).toBe(true)
    expect(shown(w, 'payment-form')).toBe(false)
    const all = mountView(folio(), [...ALL, 'cityledger.transfer'])
    await flushPromises()
    expect(tabsOf(all)).toEqual(['Charge', 'Payment', 'Transfer', 'Adjustment'])
    const cashier = mountView(folio(), ['folio.read', 'payment.post'])
    await flushPromises()
    expect(tabsOf(cashier)).toEqual(['Payment'])
    expect(shown(cashier, 'payment-form')).toBe(true)
    const reader = mountView(folio(), ['folio.read'])
    await flushPromises()
    expect(reader.find('[data-testid=post-tabs]').exists()).toBe(false)
  })

  it('switches between the forms and keeps what was typed in the others', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=quantity]').setValue('3')
    const tab = w.get('[data-testid=tab-payment]')
    await tab.trigger('mousedown', { button: 0 })
    await tab.trigger('focus')
    await flushPromises()
    expect(shown(w, 'payment-form')).toBe(true)
    expect(shown(w, 'charge-form')).toBe(false)
    expect((w.get('input[name=quantity]').element as HTMLInputElement).value).toBe('3')
  })

  it('shows the status, the totals and the figures of the open ledger', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Folio FOL000001')
    expect(w.get('[data-testid=folio-status]').text()).toBe('Open')
    expect(w.get('[data-testid=debit]').text()).toBe('122,100')
    expect(w.get('[data-testid=credit]').text()).toBe('100,000')
    const closed = mountView(folio({ status: 'CLOSED' }))
    await flushPromises()
    expect(closed.get('[data-testid=folio-status]').text()).toBe('Closed')
  })

  it('strikes a reversed item through and shows the detail of an item under it', async () => {
    const w = mountView(folio({ items: [item({ id: 5, reversed_by_item_id: 6, reason: 'posted twice' })] }))
    await flushPromises()
    expect(w.get('[data-testid=item-5]').classes()).toContain('line-through')
    await w.get('[data-testid=toggle-5]').trigger('click')
    const detail = w.get('[data-testid=detail-5]').text()
    expect(detail).toContain('1 x 100,000 (exclusive price) · net 100,000 · posted twice')
    await w.get('[data-testid=toggle-5]').trigger('click')
    expect(w.find('[data-testid=detail-5]').exists()).toBe(false)
  })

  it('speaks Indonesian: the page, the approval dialog and the notice', async () => {
    setLocale('id')
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=print-invoice]').exists()).toBe(false) // no reservation.read
    expect(tabsOf(w)).toEqual(['Biaya', 'Pembayaran', 'Penyesuaian'])
    await w.get('[data-testid=reverse-1]').trigger('click')
    await w.get('input[name=reason]').setValue('dobel')
    await w.get('form[data-testid=correction-form]').trigger('submit')
    expect(dlg('[data-testid=approval-dialog]').text()).toContain('Setujui reversal')
    expect(dlg('[data-testid=approval-dialog]').text()).toContain('Kata sandi penyetuju')
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=notice]').text()).toBe('Item di-reverse.')
    setLocale('en')
  }, 20000) // a long walk through the page and the dialog: slow when the machine is busy

  it('words the detail of a line: the price mode, a quantity and a rate without the zeros the server keeps', async () => {
    const w = mountView(folio({ items: [item({ id: 5, quantity: '2.000', price_mode: 'INCLUSIVE' })] }))
    await flushPromises()
    await w.get('[data-testid=toggle-5]').trigger('click')
    const detail = w.get('[data-testid=detail-5]').text()
    expect(detail).toContain('2 x 100,000 (inclusive price) · net 100,000')
    expect(detail).toContain('Service 10% on 100,000 = 10,000')
    expect(detail).not.toMatch(/inclusive\)|\.0000/)
    setLocale('id')
    await flushPromises()
    expect(w.get('[data-testid=detail-5]').text()).toContain('2 x 100.000 (harga inklusif) · neto 100.000')
    expect(w.get('[data-testid=detail-5]').text()).toContain('VAT 11% dari 110.000 = 12.100')
    setLocale('en')
  })

  it('formats the balance in the label of the transfer to a company', async () => {
    const w = mountView(folio({ balance: '22100.000' }), [...ALL, 'cityledger.transfer'])
    await flushPromises()
    expect(w.get('[data-testid=transfer-form]').text()).toContain('Amount (folio balance 22,100)')
  })

  it('brings a refund refused for a field back to the form, with the message under that field', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=refund-2]').trigger('click')
    await w.get('input[name=reason]').setValue('goodwill')
    await w.get('form[data-testid=correction-form]').trigger('submit')
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the refund is invalid', errors: [
      { field: 'amount', code: 'NOT_POSITIVE', message: 'a positive amount' },
      { field: 'payment_method', code: 'NOT_ALLOWED', message: 'this property refunds by CASH only' },
    ] }))
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(false)
    const form = w.get('form[data-testid=correction-form]')
    expect(form.text()).toContain('a positive amount')
    expect(form.text()).toContain('this property refunds by CASH only')
    expect((w.get('input[name=reason]').element as HTMLInputElement).value).toBe('goodwill') // what was typed stays
    POST.mockResolvedValue({ data: {} })
    await w.get('form[data-testid=correction-form]').trigger('submit')
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls.at(-1)?.[0]).toBe('/api/v1/properties/{propertyId}/payments/{id}/refunds')
    expect(w.find('form[data-testid=correction-form]').exists()).toBe(false)
  })

  it('brings an adjustment refused for a field back to its form, in Indonesian too', async () => {
    setLocale('id')
    const w = mountView()
    await flushPromises()
    await w.get('input[name=adjust_amount]').setValue('-50000')
    await w.get('input[name=adjust_reason]').setValue('tumpah')
    await w.get('form[data-testid=adjust-form]').trigger('submit')
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the adjustment is invalid', errors: [
      { field: 'amount', code: 'INVALID_AMOUNT', message: 'a signed, non-zero amount with at most the decimals of the currency' },
    ] }))
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(!!document.body.querySelector('[data-testid=approval-dialog]')).toBe(false)
    expect(w.get('[data-testid=adjust-form]').text()).toContain('Jumlah tidak valid.')
    setLocale('en')
  })

  it('offers an adjustment only for the charge codes that have something posted on the folio', async () => {
    const w = mountView()
    await flushPromises()
    const options = w.get('select[name=adjust_code]').findAll('option').map((o) => o.text())
    expect(options).toEqual(['MINIBAR · Minibar']) // ROOM is active but nothing is posted on it
    expect(w.get('[data-testid=adjust-form]').text()).toContain('Posted on this folio: 100,000')
    expect(w.find('[data-testid=adjust-nothing]').exists()).toBe(false)
  })

  it('has nothing to correct when nothing is posted, or when a charge was reversed in full', async () => {
    const empty = mountView(folio({ items: [] }))
    await flushPromises()
    expect(empty.get('[data-testid=adjust-nothing]').text()).toContain('Nothing is posted on this folio to correct yet.')
    expect(empty.find('select[name=adjust_code]').exists()).toBe(false)
    expect(empty.find('input[name=adjust_amount]').exists()).toBe(false)

    const reversed = mountView(folio({ items: [item({ id: 1, reversed_by_item_id: 3 }), item({ id: 3, transaction_type: 'REVERSAL', net_amount: '-100000', debit: '0', credit: '122100', reverses_item_id: 1 })] }))
    await flushPromises()
    expect(reversed.find('[data-testid=adjust-nothing]').exists()).toBe(true) // the reversal nets the charge out
  })

  it('counts adjustments and reversals in what is posted', async () => {
    const w = mountView(folio({ items: [item({ id: 1 }), item({ id: 4, transaction_type: 'ADJUSTMENT', net_amount: '-30000', debit: '0', credit: '36630' })] }))
    await flushPromises()
    expect(w.get('[data-testid=adjust-form]').text()).toContain('Posted on this folio: 70,000')
  })

  it('shows the server refusal of an adjustment that is more than what is posted', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=adjust_amount]').setValue('-900000')
    await w.get('input[name=adjust_reason]').setValue('too much')
    await w.get('form[data-testid=adjust-form]').trigger('submit')
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'ADJUSTMENT_EXCEEDS_POSTED', detail: 'the credit is more than what the charge code has posted on this folio' }))
    await dlg('input[name=approval_password]').setValue('pw')
    await dlg('[data-testid=approval-dialog]').trigger('submit')
    await flushPromises()
    expect(dlg('[data-testid=approval-error]').text()).toContain('ADJUSTMENT_EXCEEDS_POSTED')
  })
  describe('transaction groups', () => {
    const grouped = () => folio({
      items: [
        item({ id: 1, group_code: 'A' }),
        item({ id: 2, transaction_type: 'PAYMENT', description: 'Payment PAY000001 (CASH)', charge_code: undefined, debit: '0', credit: '100000', payment_id: 7, components: [], group_code: 'B' }),
        item({ id: 3, transaction_type: 'REVERSAL', description: 'Reversal: Minibar', reverses_item_id: 1, group_code: 'A', debit: '0', credit: '122100' }),
      ],
    })

    it('shows every line by default, filters by group, and says a group is not a folio', async () => {
      const w = mountView(grouped())
      await flushPromises()
      expect(w.findAll('[data-testid^=item-]').filter((x) => /^item-\d+$/.test(x.attributes('data-testid') ?? ''))).toHaveLength(3)
      expect(w.get('[data-testid=group-ALL]').attributes('aria-pressed')).toBe('true')
      expect(w.get('[data-testid=group-A]').text()).toContain('2')
      expect(w.get('[data-testid=group-B]').text()).toContain('1')
      expect(w.get('[data-testid=group-C]').text()).toContain('0') // a group stays available when it is empty
      await w.get('[data-testid=group-B]').trigger('click')
      expect(w.find('[data-testid=item-2]').exists()).toBe(true)
      expect(w.find('[data-testid=item-1]').exists()).toBe(false)
      expect(w.get('[data-testid=group-note]').text()).toContain('not a folio')
      // the balance is the balance of the whole folio, whatever is shown
      expect(w.get('[data-testid=balance]').text()).toBe('22,100')
      await w.get('[data-testid=group-C]').trigger('click')
      expect(w.find('[data-testid=empty]').exists()).toBe(true)
      expect(w.get('[data-testid=balance]').text()).toBe('22,100')
    })

    it('moves a line to another group with one call, and reloads the folio', async () => {
      const w = mountView(grouped())
      await flushPromises()
      await w.get('[data-testid=item-group-1]').setValue('C')
      await flushPromises()
      expect(PATCH).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/folio-items/{id}/group', { params: { path: { propertyId: 7, id: 1 } }, body: { group_code: 'C' } })
      expect(GET.mock.calls.filter((c) => String(c[0]).endsWith('/folios/{id}')).length).toBeGreaterThan(1) // reloaded
      expect(POST).not.toHaveBeenCalled() // no reversal, no posting
    })

    it('does not let a reversal be moved alone, a closed folio be regrouped, or a reader move anything', async () => {
      const w = mountView(grouped())
      await flushPromises()
      expect(w.get('[data-testid=item-group-3]').element.tagName).not.toBe('SELECT')
      const closed = mountView(folio({ status: 'CLOSED', items: grouped().items }))
      await flushPromises()
      expect(closed.get('[data-testid=item-group-1]').element.tagName).not.toBe('SELECT')
      const reader = mountView(grouped(), ['folio.read'])
      await flushPromises()
      expect(reader.get('[data-testid=item-group-1]').element.tagName).not.toBe('SELECT')
      expect(reader.get('[data-testid=item-group-1]').text()).toBe('A')
    })

    it('prints the whole folio or one group', async () => {
      const w = mountView(grouped(), [...ALL, 'reservation.read'])
      await flushPromises()
      await w.get('[data-testid=print-invoice]').trigger('click')
      expect(openPdf).toHaveBeenLastCalledWith('/api/v1/properties/7/folios/3/invoice.pdf')
      await w.get('[data-testid=print-group]').setValue('B')
      await w.get('[data-testid=print-invoice]').trigger('click')
      expect(openPdf).toHaveBeenLastCalledWith('/api/v1/properties/7/folios/3/invoice.pdf?group=B')
    })
  })
  it('warns about the cashier shift before a cash payment is posted, and not for another method', async () => {
    const w = mountView()
    const base = GET
    GET = vi.fn(async (path: string, init?: unknown) => {
      if (path.endsWith('/cashier/settings')) return { data: { require_shift_for_cash: true } }
      if (path.endsWith('/shifts/current')) return { data: { shift: null } }
      if (path.endsWith('/suggested-float')) return { data: { opening_float: '0' } }
      return base(path, init)
    })
    await flushPromises()
    await w.get('select[name=payment_method]').setValue('CARD')
    await flushPromises()
    expect(w.find('[data-testid=shift-required]').exists()).toBe(false)
    await w.get('select[name=payment_method]').setValue('CASH')
    await flushPromises()
    expect(w.get('[data-testid=shift-required]').text()).toContain('Cash needs an open shift.')
  })
  describe('check-out from the folio', () => {
    const detail = (balance: string) => ({ stay: { id: 11, status: 'OPEN', departure_date: '2026-09-30', version: 2 }, folios: [{ id: 3, folio_number: 'FOL000001', status: 'OPEN', balance }] })
    // The wizard asks the server what the check-out will charge (KD-06): nothing more than the balance here
    const preview = (balance: string) => ({
      business_date: '2026-09-30', departure_date: '2026-09-30', early_departure: false, room_charges: [],
      folios: [{ folio_id: 3, folio_number: 'FOL000001', folio_type: 'GUEST', balance, room_charges: '0', due: balance }],
    })
    function withStay(balance: string, f: object = folio({ stay_id: 11, balance }), permissions = [...ALL, 'frontdesk.checkout']) {
      const w = mountView(f, permissions)
      const base = GET
      GET = vi.fn(async (path: string, init?: unknown) => (path.endsWith('/stays/{id}') ? { data: detail(balance) }
        : path.endsWith('/check-out/preview') ? { data: preview(balance) } : base(path, init)))
      return w
    }

    it('offers the button only on the open folio of a stay, to who may check out', async () => {
      expect((await (async () => { const w = withStay('22100'); await flushPromises(); return w })()).find('[data-testid=folio-checkout-open]').exists()).toBe(true)
      const noStay = mountView(folio()); await flushPromises()
      expect(noStay.find('[data-testid=folio-checkout-open]').exists()).toBe(false)
      const noRight = mountView(folio({ stay_id: 11 }), ALL); await flushPromises()
      expect(noRight.find('[data-testid=folio-checkout-open]').exists()).toBe(false)
      const closed = mountView(folio({ stay_id: 11, status: 'CLOSED' }), [...ALL, 'frontdesk.checkout']); await flushPromises()
      expect(closed.find('[data-testid=folio-checkout-open]').exists()).toBe(false)
    })

    it('opens the wizard of the stay, says a balance is owed and leads to the payment tab', async () => {
      const w = withStay('22100')
      await flushPromises()
      await w.get('[data-testid=folio-checkout-open]').trigger('click')
      await flushPromises()
      expect(w.find('[data-testid=checkout-wizard]').exists()).toBe(true)
      expect(w.get('[data-testid=checkout-owes]').text()).toContain('not zero')
      await w.get('[data-testid=checkout-take-payment]').trigger('click')
      expect(shown(w, 'payment-form')).toBe(true)
    })

    it('checks out a settled folio, and reads the folio again', async () => {
      const w = withStay('0')
      await flushPromises()
      await w.get('[data-testid=folio-checkout-open]').trigger('click')
      await flushPromises()
      expect(w.find('[data-testid=checkout-owes]').exists()).toBe(false)
      POST = vi.fn().mockResolvedValue({ data: { posted_room_charges: [], room_charges: [], folios: [], housekeeping: 'DIRTY' } })
      const reads = GET.mock.calls.length
      await w.get('[data-testid=checkout-submit]').trigger('click')
      await flushPromises()
      expect(POST).toHaveBeenCalledTimes(1)
      expect(POST.mock.calls[0]?.[0]).toBe('/api/v1/properties/{propertyId}/stays/{id}/check-out')
      expect(GET.mock.calls.length).toBeGreaterThan(reads)
      expect(w.find('[data-testid=checkout-done]').exists()).toBe(true)
    })
  })
})
