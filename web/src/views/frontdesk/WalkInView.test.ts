import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import WalkInView from './WalkInView.vue'

let GET = vi.fn()
let POST = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a) } }))

const comp = { id: 4, code: 'COMP', name: 'Complimentary', occupancy_kind: 'COMPLIMENTARY', is_active: true }

const submitDialog = async () => {
  ;(document.body.querySelector('[data-testid=approval-dialog]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }))
  await flushPromises()
}

function mountView(permissions = ['frontdesk.checkin', 'reservation.create', 'reservation.read'], rule: 'FREE' | 'DISTINCT' = 'FREE') {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  property.current = { require_room_inspection_for_checkin: false } as never
  GET = vi.fn(async (path: string) => {
    if (path.endsWith('/approval-rules/in-force')) return { data: { data: ['RATE_OVERRIDE', 'FREE_ROOM', 'SALES_RESTRICTION'].map((kind) => ({ kind, rule, threshold: null })) } }
    if (path.endsWith('/room-types')) return { data: { data: [{ id: 10, code: 'DLX', name: 'Deluxe', is_active: true }] } }
    if (path.endsWith('/rate-plans')) return { data: { data: [{ id: 3, code: 'BAR', name: 'Best', occupancy_kind: 'PAID', is_active: true }, comp] } }
    if (path.endsWith('/availability/rooms')) return { data: { data: [{ room_id: 21, room_number: '101', housekeeping_status: 'CLEAN' }] } }
    if (path.endsWith('/availability')) return { data: { room_types: [{ room_type_id: 10, rate_plans: [{ id: 3, nightly: [{ date: '2026-09-30', amount: '1000000' }] }] }] } }
    if (path.endsWith('/guests')) return { data: { data: [{ id: 3, code: 'G1', first_name: 'Siti', last_name: 'Nurhaliza' }] } }
    return { data: {} }
  })
  POST = vi.fn().mockResolvedValue({ data: { stay: { id: 55 } } })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  const push = vi.spyOn(router, 'push')
  return { w: mount(WalkInView, { global: { plugins: [pinia, router] } }), push }
}

describe('WalkInView', () => {
  beforeEach(() => {
    GET = vi.fn()
    POST = vi.fn()
    document.body.innerHTML = ''
  })

  it('needs both check-in and reservation create permission', async () => {
    const { w } = mountView(['frontdesk.checkin'])
    await flushPromises()
    expect(w.find('[data-testid=no-access]').exists()).toBe(true)
    expect(w.find('form').exists()).toBe(false)
  })

  it('offers complimentary plans only to who may book them, with a reason', async () => {
    const { w } = mountView()
    await flushPromises()
    expect(w.findAll('select[name=rate_plan] option').map((o) => o.text())).toEqual(['BAR · Best'])
    const { w: w2 } = mountView(['frontdesk.checkin', 'reservation.create', 'reservation.read', 'reservation.complimentary', 'reservation.complimentary_approve'])
    await flushPromises()
    expect(w2.findAll('select[name=rate_plan] option').map((o) => o.text())).toEqual(['BAR · Best', 'COMP · Complimentary (Complimentary)'])
    expect(w2.find('input[name=occupancy_reason]').exists()).toBe(false)
    await w2.get('select[name=rate_plan]').setValue(4)
    await w2.get('input[name=occupancy_reason]').setValue('Engineer')
    await w2.get('input[name=last_name]').setValue('Walker')
    await w2.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(document.body.querySelector('input[name=approval_password]')).toBeNull() // their own approval under the free rule, through the dialog
    await submitDialog()
    expect(POST.mock.calls[0]?.[1].body).toMatchObject({ rate_plan_id: 4, occupancy_reason: 'Engineer' })
    expect(POST.mock.calls[0]?.[1].body.occupancy_approval).toBeUndefined()
  })

  it('changes the price of the night with a reason, and the approval of someone who may approve it', async () => {
    const { w } = mountView(['frontdesk.checkin', 'reservation.create', 'reservation.read', 'reservation.override_rate'])
    await flushPromises()
    await w.get('[data-testid=override-toggle]').trigger('click')
    await w.get('input[name=override_amount_2026-09-30]').setValue('700000')
    await w.get('input[name=rate_override_reason]').setValue('Walk-in discount')
    await w.get('input[name=last_name]').setValue('Walker')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled() // the approval dialog comes first
    const email = document.body.querySelector('input[name=approval_email]') as HTMLInputElement
    const password = document.body.querySelector('input[name=approval_password]') as HTMLInputElement
    email.value = 'boss@hotel.test'
    email.dispatchEvent(new Event('input'))
    password.value = 'secret'
    password.dispatchEvent(new Event('input'))
    await flushPromises()
    ;(document.body.querySelector('[data-testid=approval-dialog]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(POST.mock.calls[0]?.[1].body).toMatchObject({
      nightly_overrides: [{ date: '2026-09-30', amount: '700000' }], rate_override_reason: 'Walk-in discount', rate_override_approval: { email: 'boss@hotel.test', password: 'secret' },
    })
  })

  // _laporan.md 408: the walk-in is Own on the server for a holder of the approver permission (frontdesk/service.go:518 CreateHeld -> reservations/create.go:83-84 ->
  // service.go:493 approveOverrides, freeroom.go:98, restriction.go:104 -> approvals.go approveRun), so the dialog decides.
  it.each(['FREE', 'DISTINCT'] as const)('asks a rate approver through the dialog under a %s rule', async (rule) => {
    const { w } = mountView(['frontdesk.checkin', 'reservation.create', 'reservation.read', 'reservation.override_rate', 'reservation.override_rate_approve'], rule)
    await flushPromises()
    await w.get('[data-testid=override-toggle]').trigger('click')
    await w.get('input[name=override_amount_2026-09-30]').setValue('700000')
    await w.get('input[name=rate_override_reason]').setValue('Walk-in discount')
    await w.get('input[name=last_name]').setValue('Walker')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid=approval-dialog]')).not.toBeNull()
    expect(document.body.querySelector('input[name=approval_password]') !== null).toBe(rule === 'DISTINCT')
    if (rule === 'FREE') {
      await submitDialog()
      expect(POST.mock.calls[0]?.[1].body).toMatchObject({ nightly_overrides: [{ date: '2026-09-30', amount: '700000' }], rate_override_reason: 'Walk-in discount' })
      expect(POST.mock.calls[0]?.[1].body.rate_override_approval).toBeUndefined()
    }
  })

  it('gives an approval the server asks for after an own approval to the dialog, which asks for credentials', async () => {
    const { w } = mountView(['frontdesk.checkin', 'reservation.create', 'reservation.read', 'reservation.override_rate', 'reservation.override_rate_approve'])
    await flushPromises()
    await w.get('[data-testid=override-toggle]').trigger('click')
    await w.get('input[name=override_amount_2026-09-30]').setValue('700000')
    await w.get('input[name=rate_override_reason]').setValue('Walk-in discount')
    await w.get('input[name=last_name]').setValue('Walker')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'APPROVAL_REQUIRED', detail: 'x', context: { kind: 'RATE_OVERRIDE', rule: 'DISTINCT' } } as never))
    await submitDialog()
    expect(document.body.querySelector('[data-testid=approval-refused]')).not.toBeNull()
    expect(document.body.querySelector('input[name=approval_password]')).not.toBeNull()
  })

  it('offers no rate change without the permission', async () => {
    const { w } = mountView()
    await flushPromises()
    expect(w.find('[data-testid=rate-override]').exists()).toBe(false)
  })

  it('shows the rules a walk-in breaks and sends it again with the override', async () => {
    const { w, push } = mountView(['frontdesk.checkin', 'reservation.create', 'reservation.read', 'reservation.override_restriction', 'reservation.restriction_approve'])
    await flushPromises()
    await w.get('input[name=last_name]').setValue('Walker')
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'STAY_RESTRICTED', detail: 'the stay breaks a sales restriction',
      context: { violations: [{ type: 'STOP_SELL', date: '2026-09-30', room_type_id: 1, rate_plan_id: null, scope: 'ROOM_TYPE', row_id: 1 }], overridable: true } } as never))
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=restriction-refusal]').text()).toContain('The night of 2026-09-30 is closed for sale.')
    expect(push).not.toHaveBeenCalled()
    POST.mockResolvedValue({ data: { stay: { id: 8 } } })
    await w.get('input[name=restriction_reason]').setValue('arrived at the door')
    await w.get('[data-testid=restriction-form]').trigger('submit')
    await flushPromises()
    await submitDialog() // the person's own approval under the free rule
    const body = (POST.mock.calls.at(-1) as [string, { body: Record<string, unknown> }])[1].body
    expect(body.restriction_override).toEqual({ reason: 'arrived at the door' })
    expect(push).toHaveBeenCalledWith('/stays/8')
  })

  it('searches free rooms from the business date and walks in a new guest', async () => {
    const { w, push } = mountView()
    await flushPromises()
    expect((w.get('input[name=departure]').element as HTMLInputElement).value).toBe('2026-10-01')
    expect(GET.mock.calls.some(([p, i]) => (p as string).endsWith('/availability/rooms') && JSON.stringify(i).includes('"arrival":"2026-09-30"') && JSON.stringify(i).includes('"departure":"2026-10-01"'))).toBe(true)
    expect(w.get('[data-testid=walkin-submit]').attributes('disabled')).toBeDefined() // no guest name yet
    await w.get('input[name=last_name]').setValue('Walker')
    await w.get('input[name=first_name]').setValue('Wendy')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    const [path, init] = POST.mock.calls[0] as [string, { params: { header: Record<string, string> }; body: Record<string, unknown> }]
    expect(path).toBe('/api/v1/properties/{propertyId}/walk-ins')
    expect(init.params.header['Idempotency-Key']).toBeTruthy()
    expect(init.body).toMatchObject({ new_guest: { first_name: 'Wendy', last_name: 'Walker' }, room_id: 21, rate_plan_id: 3, departure_date: '2026-10-01', adult_count: 1 })
    expect(init.body.guest_id).toBeUndefined()
    expect(push).toHaveBeenCalledWith('/stays/55')
  })

  it('walks in an existing guest', async () => {
    const { w } = mountView()
    await flushPromises()
    await w.get('input[name=guest_q]').setValue('siti')
    await w.get('[data-testid=find-guest]').trigger('click')
    await flushPromises()
    await w.get('[data-testid=guest-G1]').trigger('click')
    expect(w.get('[data-testid=chosen-guest]').text()).toContain('Siti Nurhaliza')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { guest_id: 3 } })
    expect((POST.mock.calls[0]?.[1] as { body: { new_guest?: unknown } }).body.new_guest).toBeUndefined()
  })
})

describe('WalkInView, the departure written as dd/mm/yyyy', () => {
  it('looks for rooms again only when a whole date is typed, and refuses a date before the business date', async () => {
    const { w } = mountView()
    await flushPromises()
    const field = w.get('input[data-slot=date-input-text]')
    const searches = () => GET.mock.calls.filter(([p]) => String(p).endsWith('/availability/rooms'))
    expect((field.element as HTMLInputElement).value).toBe('01/10/2026')
    const before = searches().length
    await field.setValue('02/10')
    await flushPromises()
    expect(searches()).toHaveLength(before)
    await field.setValue('03/10/2026')
    await flushPromises()
    expect(searches()).toHaveLength(before + 1)
    expect(JSON.stringify(searches().at(-1)?.[1])).toContain('"departure":"2026-10-03"')
    await field.setValue('29/09/2026') // before the business date
    await flushPromises()
    expect(w.text()).toContain('Earliest date: 30/09/2026.')
    expect(searches()).toHaveLength(before + 1)
    expect((w.get('input[name=departure]').element as HTMLInputElement).value).toBe('2026-10-03')
  })
})

describe('WalkInView, what is seen is what is sent', () => {
  it('does not walk a guest in while the departure is not a date', async () => {
    const { w, push } = mountView()
    await flushPromises()
    await w.get('input[name=last_name]').setValue('Walker')
    const departure = w.get('input[data-slot=date-input-text]')
    await departure.setValue('31/02/2026')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(departure.attributes('aria-invalid')).toBe('true')
    expect(w.text()).toContain('31/02/2026 is not on the calendar')
    await departure.setValue('02/10/2026')
    await w.get('form[data-testid=walkin-form]').trigger('submit')
    await flushPromises()
    expect(POST).toHaveBeenCalledTimes(1)
  })
})
