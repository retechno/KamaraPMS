import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import BillDraftView from './BillDraftView.vue'
import ReturnView from './ReturnView.vue'

let GET = vi.fn()
let POST = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a), PUT: vi.fn(), PATCH: vi.fn() } }))

const blank = { template: '<div />' }
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/inventory/returns/new', component: blank }, { path: '/inventory/bill-drafts/:id', component: blank }, { path: '/:p(.*)*', component: blank }],
})
const mounted: VueWrapper[] = []
const body = (sel: string) => new DOMWrapper(document.body.querySelector(sel) as Element)

const receiptLine = (line_no: number, item_name: string) => ({ line_no, item_id: line_no, item_code: item_name.toUpperCase(), item_name, unit_code: 'kg', qty: '10', qty_stock: '10', qty_returned_stock: '0', unit_price: '9000', value: '90000' })
const receipt = { id: 8, receipt_number: 'GR-000008', received_on: '2026-10-16', supplier_id: 2, supplier_name: 'Sumber Segar', warehouse_name: 'Main store', lines: [receiptLine(1, 'Beras'), receiptLine(2, 'Gula')] }
const draftLine = (line_no: number, item_name: string) => ({ line_no, item_name, item_code: item_name.toUpperCase(), unit_code: 'kg', stock_unit_code: 'kg', qty: '10', billable_qty: '10', unit_price: '9000' })
const draft = { id: 4, receipt_id: 8, receipt_number: 'GR-000008', supplier_id: 2, supplier_name: 'Sumber Segar', status: 'OPEN', lines: [draftLine(1, 'Beras'), draftLine(2, 'Gula')], matches: [] }

const refusal = (field: string, code: string, message: string) =>
  new ApiError({ type: 'about:blank', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the document is invalid', errors: [{ field, code, message }] })

async function setup(component: unknown, permissions: string[], route: string): Promise<void> {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, email: 'm@hotel.test', is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  usePropertyStore().currentId = 7
  usePropertyStore().current = { id: 7, currency_decimals: 0 } as never
  usePropertyStore().clock = { business_date: '2026-10-16' } as never
  GET = vi.fn(async (path: string) => {
    if (path.endsWith('/inventory/receipts/{id}')) return { data: receipt }
    if (path.endsWith('/inventory/bill-drafts/{id}')) return { data: draft }
    return { data: { data: [] } }
  })
  await router.push(route)
  await router.isReady()
  mounted.push(mount(component as never, { attachTo: document.body, global: { plugins: [pinia, router] } }))
  await flushPromises()
  await flushPromises()
}

beforeEach(() => setLocale('id'))
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  document.body.innerHTML = ''
})

describe('a refused return', () => {
  it('shows the message of a line under the line that was sent, in the language of the page', async () => {
    await setup(ReturnView, ['inventory.view', 'inventory.receive'], '/inventory/returns/new?receipt=8')
    await body('input[name=reason]').setValue('Rusak')
    await body('input[name=qty_1]').setValue('11')
    POST = vi.fn().mockRejectedValue(refusal('lines[0].qty', 'EXCEEDS_RECEIPT', 'more than the 10 of the receipt line that has not gone back'))
    await body('[data-testid=return-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]![1].body.lines).toEqual([{ receipt_line_no: 2, qty: '11' }]) // the empty first line is not sent: lines[0] is the second row
    expect(body('[data-testid=line-1]').text()).toContain('Melebihi sisa baris penerimaan yang belum diretur.')
    expect(body('[data-testid=line-0]').text()).not.toContain('Melebihi')
    expect(document.body.textContent).not.toContain('has not gone back')
  })
})

describe('a refused bill', () => {
  it('names the line of a refusal by its item and receipt, with the message in the language of the page', async () => {
    await setup(BillDraftView, ['inventory.view', 'inventory.bill', 'payables.post'], '/inventory/bill-drafts/4')
    POST = vi.fn().mockRejectedValue(refusal('lines[1].receipt_id', 'OTHER_SUPPLIER', 'the receipt is from another supplier'))
    await body('[data-testid=invoice-number]').setValue('INV-77')
    ;(document.body.querySelector('[data-testid=bill-confirm]') as HTMLElement).click()
    await flushPromises()
    const notice = body('[data-testid=bill-error]').text()
    expect(notice).toContain('Gula (GR-000008) · Penerimaan: Penerimaan ini dari pemasok lain.')
    expect(notice).not.toContain('lines[1]')
    expect(notice).not.toContain('another supplier')
  })
})
