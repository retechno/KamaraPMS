import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { resetDepartments } from '@/composables/useDepartments'
import { setLocale } from '@/i18n'
import { setDisplayTimeZone } from '@/utils/format'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import CashierShiftView from './CashierShiftView.vue'

const openPdf = vi.fn()
vi.mock('@/utils/documents', () => ({ openPdf: (...a: unknown[]) => openPdf(...a) }))
let GET = vi.fn()
let POST = vi.fn()
let PUT = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a), PUT: (...a: unknown[]) => PUT(...a) } }))

const cash = { opening_float: '100000', payments: '400000', refunds: '0', receipts: '0', voided_after_close: '0', pay_ins: '0', pay_outs: '0', drops: '0', expected: '500000' }
const openShift = {
  id: 5, number: 'SHF000005', user_id: 9, user_name: 'Sari', drawer: 'MAIN', status: 'OPEN', opened_at: '2026-10-04T01:00:00Z', business_date_opened: '2026-10-04', opening_float: '100000',
  closed_at: null, business_date_closed: null, expected_cash: null, counted_cash: null, over_short: null, journal_id: null, approved_by: null, handed_over_to: null, cash, movements: [], counts: [],
}
const closedShift = { ...openShift, id: 4, number: 'SHF000004', status: 'CLOSED', expected_cash: '300000', counted_cash: '295000', over_short: '-5000', cash: undefined }

let current: unknown = null
let waiting: unknown[] = []
let listed: unknown[] = [closedShift]
let detail: unknown = null
let departments: unknown[] = []

function mountView(permissions = ['cashier.shift']) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 9, email: 'sari@hotel.com', is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  usePropertyStore().currentId = 7
  GET = vi.fn(async (path: string) => {
    if (path.endsWith('/current')) return { data: { shift: current } }
    if (path.endsWith('/handovers')) return { data: { data: waiting } }
    if (path.endsWith('/cashiers')) return { data: { data: [{ id: 12, name: 'Dewi' }] } }
    if (path.endsWith('/suggested-float')) return { data: { opening_float: '200000' } }
    if (path.endsWith('/settings')) return { data: { require_shift_for_cash: true, max_variance: '0', block_night_audit: true } }
    if (path.endsWith('/shifts/{id}')) return { data: detail }
    if (path.endsWith('/departments')) return { data: { data: departments } }
    return { data: { data: listed } }
  })
  POST = vi.fn().mockResolvedValue({ data: {} })
  PUT = vi.fn().mockResolvedValue({ data: {} })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(CashierShiftView, { global: { plugins: [pinia, router] }, attachTo: document.body })
}

describe('CashierShiftView', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    current = null
    waiting = []
    listed = [closedShift]
    detail = null
    departments = []
    resetDepartments()
    openPdf.mockReset()
    GET = vi.fn()
    POST = vi.fn()
    PUT = vi.fn()
  })

  it('opens a shift with the float the last one left', async () => {
    const w = mountView()
    await flushPromises()
    expect((w.get('input[name=opening_float]').element as HTMLInputElement).value).toBe('200,000') // grouped, as money
    expect(w.get('input[name=drawer]').attributes('placeholder')).toBe('Main drawer')
    expect(w.get('[data-testid=shift-SHF000004]').text()).toContain('Main drawer')
    expect(w.get('[data-testid=shift-SHF000004]').text()).not.toContain('MAIN')
    await w.get('input[name=drawer]').setValue('front')
    await w.get('[data-testid=open-form] form').trigger('submit')
    await flushPromises()
    expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/cashier/shifts', { params: { path: { propertyId: 7 } }, body: { drawer: 'front', opening_float: '200000' } })
    expect(w.get('[data-testid=notice]').text()).toContain('The shift is open')
    expect(w.get('[data-testid=shift-SHF000004]').text()).toContain('-5,000')
  })

  it('shows the cash expected of the open shift and records a drop with its own key', async () => {
    current = openShift
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid=open-form]').exists()).toBe(false)
    expect(w.get('[data-testid=expected]').text()).toContain('500,000')
    await w.get('select[name=kind]').setValue('DROP')
    await w.get('input[name=amount]').setValue('150000')
    await w.get('input[name=reason]').setValue('to the safe')
    await w.get('[data-testid=move-form] form').trigger('submit')
    await flushPromises()
    const call = POST.mock.calls[0] as [string, { params: { path: unknown; header: Record<string, string> }; body: unknown }]
    expect(call[0]).toBe('/api/v1/properties/{propertyId}/cashier/shifts/{id}/movements')
    expect(call[1].params.path).toEqual({ propertyId: 7, id: 5 })
    expect(call[1].params.header['Idempotency-Key']).toBeTruthy()
    expect(call[1].body).toEqual({ kind: 'DROP', amount: '150000', account_id: undefined, reason: 'to the safe' })
  })

  it('closes with the count and asks for an approval when the server says the difference needs one', async () => {
    current = openShift
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=start-close]').trigger('click')
    await w.get('input[name=counted_cash]').setValue('495000')
    expect(w.get('[data-testid=difference]').text()).toContain('Short by 5,000')
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'APPROVAL_REQUIRED', detail: 'needs an approval' }))
    await w.get('[data-testid=close-form] input[name=reason]').setValue('a coin lost')
    await w.get('[data-testid=close-form] form').trigger('submit')
    await flushPromises()
    expect(document.body.textContent).toContain('Approve the difference')
    const inputs = document.body.querySelectorAll('input')
    const password = Array.from(inputs).find((i) => i.type === 'password') as HTMLInputElement
    password.value = 'secret'
    password.dispatchEvent(new Event('input'))
    await flushPromises()
    const approve = Array.from(document.body.querySelectorAll('button')).find((b) => b.type === 'submit' && b.closest('[role=dialog]')) as HTMLButtonElement
    approve.click()
    await flushPromises()
    const last = POST.mock.calls.at(-1) as [string, { body: { counted_cash: string; reason: string; approval: { email: string; password: string } } }]
    expect(last[0]).toBe('/api/v1/properties/{propertyId}/cashier/shifts/{id}/close')
    expect(last[1].body).toMatchObject({ counted_cash: '495000', reason: 'a coin lost', approval: { email: 'sari@hotel.com', password: 'secret' } })
    expect(w.get('[data-testid=notice]').text()).toContain('The shift is closed')
  })

  it('shows a drawer that was handed over and opens it with the cash it was left with', async () => {
    waiting = [{ shift_id: 3, shift_number: 'SHF000003', drawer: 'FRONT', from_user_id: 4, from_user_name: 'Budi', closed_at: '2026-10-03T14:00:00Z', left_cash: '450000' }]
    const w = mountView()
    await flushPromises()
    const card = w.get('[data-testid=handover-FRONT]')
    expect(card.text()).toContain('Drawer FRONT was handed over to you')
    expect(card.text()).toContain('Budi closed shift SHF000003')
    expect(card.text()).toContain('450,000')
    await w.get('[data-testid=open-handover]').trigger('click')
    await flushPromises()
    expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/cashier/shifts', { params: { path: { propertyId: 7 } }, body: { drawer: 'FRONT', opening_float: '450000' } })
  })

  it('hands the drawer over to a colleague when closing, and prints the Z report afterwards', async () => {
    current = openShift
    POST = vi.fn().mockResolvedValue({ data: { ...closedShift, id: 5, number: 'SHF000005' } })
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=start-close]').trigger('click')
    await flushPromises()
    const options = w.findAll('select[name=hand_over_to] option').map((o) => o.text())
    expect(options).toEqual(['Nobody', 'Dewi'])
    await w.get('input[name=counted_cash]').setValue('500000')
    await w.get('select[name=hand_over_to]').setValue('12')
    POST.mockResolvedValue({ data: { ...closedShift, id: 5, number: 'SHF000005' } })
    await w.get('[data-testid=close-form] form').trigger('submit')
    await flushPromises()
    const body = (POST.mock.calls.at(-1) as [string, { body: Record<string, unknown> }])[1].body
    expect(body.hand_over_to).toBe(12)
    expect(w.get('[data-testid=closed-card]').text()).toContain('SHF000005')
    await w.get('[data-testid=print-z]').trigger('click')
    expect(openPdf).toHaveBeenCalledWith('/api/v1/properties/7/cashier/shifts/5/report.pdf')
  })

  it('prints the X report of the open shift and the report of a listed shift', async () => {
    current = openShift
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid=print-x]').trigger('click')
    expect(openPdf).toHaveBeenLastCalledWith('/api/v1/properties/7/cashier/shifts/5/report.pdf')
    expect(w.get('[data-testid=report-SHF000004]').text()).toBe('Z report')
    await w.get('[data-testid=report-SHF000004]').trigger('click')
    expect(openPdf).toHaveBeenLastCalledWith('/api/v1/properties/7/cashier/shifts/4/report.pdf')
  })

  it('shows the settings only with cashier.settings and saves them', async () => {
    const w = mountView(['cashier.shift'])
    await flushPromises()
    expect(w.find('[data-testid=settings]').exists()).toBe(false)
    const admin = mountView(['cashier.shift', 'cashier.settings', 'cashier.shift_manage'])
    await flushPromises()
    await admin.get('input[name=max_variance]').setValue('1000')
    await admin.get('[data-testid=settings] form').trigger('submit')
    await flushPromises()
    expect(PUT).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/cashier/settings', { params: { path: { propertyId: 7 } }, body: { require_shift_for_cash: true, max_variance: '1000', block_night_audit: true } })
  })

  // KD-21: a cashier who went home without closing the shift held the night audit, and nobody could close it from the screen. A holder of cashier.shift_manage closes it from
  // the list: the cash counted in the drawer, the difference as for one's own shift (a reason and the approval SHIFT_VARIANCE beyond the limit), the closer is recorded by the server.
  it('lets a holder of cashier.shift_manage close the open shift of another cashier from the list, with the count', async () => {
    const other = { ...openShift, id: 6, number: 'SHF000006', user_id: 31, user_name: 'Budi', drawer: 'BAR' }
    listed = [other, closedShift]
    detail = other
    const w = mountView(['cashier.shift_manage'])
    await flushPromises()
    expect(w.find('[data-testid=close-SHF000004]').exists()).toBe(false) // a closed shift
    await w.get('[data-testid=close-SHF000006]').trigger('click')
    await flushPromises()
    expect(GET.mock.calls.some((c) => String(c[0]).endsWith('/cashier/shifts/{id}') && (c[1] as { params: { path: { id: number } } }).params.path.id === 6)).toBe(true)
    const form = w.get('[data-testid=close-form]')
    expect(form.text()).toContain('SHF000006')
    expect(form.text()).toContain('Budi')
    expect(form.text()).toContain('500,000') // the cash expected in that drawer
    await form.get('input[name=counted_cash]').setValue('500000')
    expect(w.get('[data-testid=difference]').text()).toContain('exact')
    POST = vi.fn().mockResolvedValue({ data: { ...other, status: 'CLOSED' } })
    await form.get('form').trigger('submit')
    await flushPromises()
    expect(POST).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/cashier/shifts/{id}/close', {
      params: { path: { propertyId: 7, id: 6 } }, body: { counted_cash: '500000', reason: undefined, department_id: null, hand_over_to: undefined, approval: undefined },
    })
    expect(w.get('[data-testid=notice]').text()).toContain('The shift is closed')
  })

  it('offers no close of a shift of another cashier without cashier.shift_manage, nor of the own shift from the list', async () => {
    current = openShift
    const w = mountView(['cashier.shift'])
    await flushPromises()
    expect(w.find('[data-testid=close-SHF000004]').exists()).toBe(false)
    w.unmount()
    listed = [openShift]
    const mine = mountView(['cashier.shift', 'cashier.shift_manage'])
    await flushPromises()
    expect(mine.find('[data-testid=close-SHF000005]').exists()).toBe(false) // one's own shift is closed from its card above
    expect(mine.find('[data-testid=start-close]').exists()).toBe(true)
  })

  it('shows the handover time on the wall clock of the property, and the settings as money', async () => {
    waiting = [{ shift_id: 3, shift_number: 'SHF000003', drawer: 'MAIN', from_user_id: 4, from_user_name: 'Budi', closed_at: '2026-10-03T17:30:00Z', left_cash: '450000.000' }]
    const w = mountView(['cashier.shift', 'cashier.settings'])
    setDisplayTimeZone('Asia/Makassar') // UTC+8: the shift was closed after midnight there
    await flushPromises()
    const card = w.get('[data-testid=handover-MAIN]')
    expect(card.text()).toContain('Drawer Main drawer was handed over to you')
    expect(card.text()).toContain('closed shift SHF000003 on 4 Oct 2026 01:30') // never the UTC day cut from the instant
    expect((w.get('input[name=max_variance]').element as HTMLInputElement).value).toBe('0')
    setLocale('id')
    await flushPromises()
    expect((w.get('input[name=opening_float]').element as HTMLInputElement).value).toBe('200.000')
    setLocale('en')
    setDisplayTimeZone(null)
  })

  it('shows the department fields only when there is a department to choose', async () => {
    current = openShift
    const none = mountView()
    await flushPromises()
    await none.get('select[name=kind]').setValue('PAY_OUT')
    await none.get('[data-testid=start-close]').trigger('click')
    await flushPromises()
    expect(none.get('[data-testid=move-form]').text()).not.toContain('Department')
    expect(none.get('[data-testid=close-form]').text()).not.toContain('Department')
    none.unmount()
    resetDepartments()
    departments = [{ id: 1, code: 'FO', name: 'Front office', level: 1, is_active: true }]
    const some = mountView()
    await flushPromises()
    await some.get('select[name=kind]').setValue('PAY_OUT')
    await some.get('[data-testid=start-close]').trigger('click')
    await flushPromises()
    expect(some.get('[data-testid=move-form]').text()).toContain('Department')
    expect(some.get('[data-testid=close-form]').text()).toContain('Department')
    expect(some.find('select[name=close_department]').exists()).toBe(true)
  })

  it('needs a cashier permission', async () => {
    const w = mountView([])
    await flushPromises()
    expect(w.get('[data-testid=no-access]').text()).toContain('"Open and close one')
    expect(w.get('[data-testid=no-access]').text()).not.toContain('cashier.shift')
    expect(GET).not.toHaveBeenCalled()
  })
})
