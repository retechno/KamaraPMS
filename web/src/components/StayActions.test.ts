import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/problem'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import StayActions from './StayActions.vue'

let GET = vi.fn()
let POST = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: (...a: unknown[]) => POST(...a) } }))

const detail = (over: object = {}) => ({
  stay: { id: 5, stay_number: 'STY000001', arrival_date: '2026-09-30', departure_date: '2026-10-02', status: 'OPEN', version: 3 }, ...over,
}) as never

const all = ['reservation.read', 'reservation.update', 'frontdesk.room_move', 'frontdesk.checkin']

function mountActions(permissions = all, d: never = detail()) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  GET = vi.fn((path: string) => {
    if (path.endsWith('/approval-rules/in-force')) return Promise.resolve({ data: { data: [{ kind: 'SALES_RESTRICTION', rule: 'FREE', threshold: null }, { kind: 'RATE_OVERRIDE', rule: 'FREE', threshold: null }] } })
    if (path.endsWith('/room-types')) return Promise.resolve({ data: { data: [{ id: 1, code: 'DLX', name: 'Deluxe', is_active: true }] } })
    if (path.endsWith('/availability/rooms')) return Promise.resolve({ data: { data: [{ room_id: 22, room_number: '102', housekeeping_status: 'CLEAN' }] } })
    return Promise.resolve({ data: { data: [{ id: 9, code: 'G2', first_name: 'Budi', last_name: 'Santoso' }] } })
  })
  POST = vi.fn().mockResolvedValue({ data: { new_segment: { room_number: '102' } } })
  return mount(StayActions, { props: { detail: d }, global: { plugins: [pinia] } })
}

describe('StayActions', () => {
  beforeEach(() => {
    GET = vi.fn()
    POST = vi.fn()
  })

  it('moves the guest to a free room with the stay version and a reason', async () => {
    const w = mountActions()
    await w.get('[data-testid=open-move]').trigger('click')
    await flushPromises()
    expect(GET.mock.calls.find((c) => String(c[0]).endsWith('/availability/rooms'))?.[1]).toMatchObject({ params: { query: { room_type_id: 1, arrival: '2026-09-30', departure: '2026-10-02' } } })
    expect(w.get('form[data-testid=move-form] button[type=submit]').attributes('disabled')).toBeDefined()
    await w.get('input[name=reason]').setValue('noisy')
    await w.get('form[data-testid=move-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]).toEqual(['/api/v1/properties/{propertyId}/stays/{id}/move', {
      params: { path: { propertyId: 7, id: 5 } }, body: { version: 3, room_id: 22, reason: 'noisy', override_room_not_ready: false, override_reason: undefined },
    }])
    expect(w.emitted('changed')?.[0]?.[0]).toContain('102')
  })

  describe('a room that is not ready (frontdesk/service.go requireReady: ROOM_NOT_READY unless overridden with frontdesk.checkin_unready_room)', () => {
    async function openMove(permissions: string[]) {
      const w = mountActions(permissions)
      GET = vi.fn((path: string) => {
        if (path.endsWith('/room-types')) return Promise.resolve({ data: { data: [{ id: 1, code: 'DLX', name: 'Deluxe', is_active: true }] } })
        return Promise.resolve({ data: { data: [{ room_id: 23, room_number: '103', housekeeping_status: 'DIRTY' }] } })
      })
      await w.get('[data-testid=open-move]').trigger('click')
      await flushPromises()
      await w.get('input[name=reason]').setValue('noisy')
      return w
    }

    it('keeps the move off for a role that may not override', async () => {
      const w = await openMove(all)
      expect(w.find('[data-testid=not-ready]').exists()).toBe(true)
      expect(w.find('input[name=override]').exists()).toBe(false)
      expect(w.get('[data-testid=move-submit]').attributes('disabled')).toBeDefined()
      await w.get('form[data-testid=move-form]').trigger('submit')
      await flushPromises()
      expect(POST).not.toHaveBeenCalled()
    })

    it('lets a role that may override move once the override is ticked', async () => {
      const w = await openMove([...all, 'frontdesk.checkin_unready_room'])
      expect(w.get('[data-testid=move-submit]').attributes('disabled')).toBeDefined()
      await w.get('input[name=override]').setValue(true)
      await w.get('input[name=override_reason]').setValue('guest waits')
      expect(w.get('[data-testid=move-submit]').attributes('disabled')).toBeUndefined()
      await w.get('form[data-testid=move-form]').trigger('submit')
      await flushPromises()
      expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { room_id: 23, override_room_not_ready: true, override_reason: 'guest waits' } })
    })
  })

  it('shows the rules an extension breaks and sends it again with the override', async () => {
    const w = mountActions([...all, 'reservation.override_restriction', 'reservation.restriction_approve'])
    await w.get('[data-testid=open-departure]').trigger('click')
    await w.get('input[name=departure]').setValue('2026-10-05')
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'STAY_RESTRICTED', detail: 'the stay breaks a sales restriction',
      context: { violations: [{ type: 'STOP_SELL', date: '2026-10-03', room_type_id: 1, rate_plan_id: null, scope: 'ROOM_TYPE', row_id: 1 }], overridable: true } } as never))
    await w.get('form[data-testid=departure-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=restriction-refusal]').text()).toContain('The night of 2026-10-03 is closed for sale.')
    await w.get('input[name=restriction_reason]').setValue('guest asked to stay')
    await w.get('[data-testid=restriction-form]').trigger('submit')
    await flushPromises()
    // the approval goes through the dialog: the person's own under the free rule, so without credentials
    expect(document.body.querySelector('input[name=approval_password]')).toBeNull()
    ;(document.body.querySelector('[data-testid=approval-dialog]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(POST.mock.calls.at(-1)).toEqual(['/api/v1/properties/{propertyId}/stays/{id}/change-departure', {
      params: { path: { propertyId: 7, id: 5 } }, body: { version: 3, departure_date: '2026-10-05', restriction_override: { reason: 'guest asked to stay' } },
    }])
    expect(w.find('[data-testid=restriction-refusal]').exists()).toBe(false)
  })

  it('changes the departure and shows the server refusal with its hint', async () => {
    const w = mountActions()
    await w.get('[data-testid=open-departure]').trigger('click')
    expect(w.get('form[data-testid=departure-form] button[type=submit]').attributes('disabled')).toBeDefined()
    await w.get('input[name=departure]').setValue('2026-10-05')
    POST.mockRejectedValueOnce(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'ROOM_NOT_AVAILABLE_FOR_EXTENSION', detail: 'busy' }))
    await w.get('form[data-testid=departure-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=action-error]').text()).toContain('Move the guest to another room first')
    await w.get('form[data-testid=departure-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[1]).toEqual(['/api/v1/properties/{propertyId}/stays/{id}/change-departure', { params: { path: { propertyId: 7, id: 5 } }, body: { version: 3, departure_date: '2026-10-05' } }])
    expect(w.emitted('changed')?.[0]?.[0]).toBe('Departure is now 5 Oct 2026.') // the date in the format of the page, not 2026-10-05
  })

  it('prices the extra nights of an extension, with a reason and the approval of someone who may approve it', async () => {
    document.body.innerHTML = ''
    const w = mountActions([...all, 'reservation.override_rate'], detail({ line: { id: 11, reservation_id: 4 } }))
    GET.mockImplementation((path: string) => {
      if (path.endsWith('/reservations/{id}')) return Promise.resolve({ data: { rooms: [{ id: 11, room_type_id: 1, rate_plan_id: 3 }] } })
      if (path.endsWith('/availability')) return Promise.resolve({ data: { room_types: [{ room_type_id: 1, rate_plans: [{ id: 3, nightly: [{ date: '2026-10-02', amount: '1000000' }, { date: '2026-10-03', amount: '1000000' }] }] }] } })
      return Promise.resolve({ data: { data: [] } })
    })
    await w.get('[data-testid=open-departure]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=rate-override]').exists()).toBe(false) // nothing to price until the stay is longer
    await w.get('input[name=departure]').setValue('2026-10-04')
    await flushPromises()
    expect(GET.mock.calls.find((c) => String(c[0]).endsWith('/availability'))?.[1]).toMatchObject({ params: { query: { arrival: '2026-10-02', departure: '2026-10-04' } } })
    await w.get('[data-testid=override-toggle]').trigger('click')
    await w.get('input[name=override_amount_2026-10-03]').setValue('800000')
    await w.get('input[name=rate_override_reason]').setValue('Extension offer')
    await w.get('form[data-testid=departure-form]').trigger('submit')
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
    expect(JSON.parse(JSON.stringify(POST.mock.calls[0]?.[1].body))).toEqual({ // plain data: the body holds reactive proxies
      version: 3, departure_date: '2026-10-04', nightly_overrides: [{ date: '2026-10-03', amount: '800000' }], rate_override_reason: 'Extension offer',
      rate_override_approval: { email: 'boss@hotel.test', password: 'secret' },
    })
  })

  // _laporan.md 408: the price of the extra nights is Own on the server for a holder of reservation.override_rate_approve (frontdesk/stayops.go:385 ExtendNights ->
  // reservations/service.go:493 approveOverrides -> approvals.go approveRun), so the dialog decides: no credentials under a free rule, someone else's under DISTINCT.
  it.each(['FREE', 'DISTINCT'] as const)('prices the extra nights of a rate approver through the dialog under a %s rule', async (rule) => {
    document.body.innerHTML = ''
    const w = mountActions([...all, 'reservation.override_rate', 'reservation.override_rate_approve'], detail({ line: { id: 11, reservation_id: 4 } }))
    GET.mockImplementation((path: string) => {
      if (path.endsWith('/approval-rules/in-force')) return Promise.resolve({ data: { data: [{ kind: 'RATE_OVERRIDE', rule, threshold: null }] } })
      if (path.endsWith('/reservations/{id}')) return Promise.resolve({ data: { rooms: [{ id: 11, room_type_id: 1, rate_plan_id: 3 }] } })
      if (path.endsWith('/availability')) return Promise.resolve({ data: { room_types: [{ room_type_id: 1, rate_plans: [{ id: 3, nightly: [{ date: '2026-10-02', amount: '1000000' }, { date: '2026-10-03', amount: '1000000' }] }] }] } })
      return Promise.resolve({ data: { data: [] } })
    })
    await w.get('[data-testid=open-departure]').trigger('click')
    await flushPromises()
    await w.get('input[name=departure]').setValue('2026-10-04')
    await flushPromises()
    await w.get('[data-testid=override-toggle]').trigger('click')
    await w.get('input[name=override_amount_2026-10-03]').setValue('800000')
    await w.get('input[name=rate_override_reason]').setValue('Extension offer')
    await w.get('form[data-testid=departure-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid=approval-dialog]')).not.toBeNull()
    expect(document.body.querySelector('input[name=approval_password]') !== null).toBe(rule === 'DISTINCT')
    if (rule === 'FREE') {
      ;(document.body.querySelector('[data-testid=approval-dialog]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()
      expect(POST.mock.calls[0]?.[1].body.rate_override_approval).toBeUndefined()
      expect(POST.mock.calls[0]?.[1].body.nightly_overrides).toEqual([{ date: '2026-10-03', amount: '800000' }])
    }
    w.unmount()
  })

  it('adds an accompanying guest found by search', async () => {
    const w = mountActions()
    await w.get('[data-testid=open-guest]').trigger('click')
    await w.get('input[name=guest_q]').setValue('budi')
    await w.get('[data-testid=find-guest]').trigger('click')
    await flushPromises()
    await w.get('[data-testid=guest-G2]').trigger('click')
    await flushPromises()
    expect(POST.mock.calls[0]).toEqual(['/api/v1/properties/{propertyId}/stays/{id}/guests', { params: { path: { propertyId: 7, id: 5 } }, body: { guest_id: 9 } }])
    expect(w.emitted('changed')).toHaveLength(1)
  })

  it('offers only what the role allows and nothing for a stay that has left', () => {
    const limited = mountActions(['reservation.read', 'frontdesk.room_move'])
    expect(limited.find('[data-testid=open-move]').exists()).toBe(true)
    expect(limited.find('[data-testid=open-departure]').exists()).toBe(false)
    expect(limited.find('[data-testid=open-guest]').exists()).toBe(false)
    const gone = mountActions(all, detail({ stay: { id: 5, status: 'CHECKED_OUT', version: 4, departure_date: '2026-10-02' } }))
    expect(gone.find('[data-testid=stay-actions]').exists()).toBe(false)
  })
})

describe('StayActions, what is seen is what is sent', () => {
  it('does not change the departure while the date is half typed, and sends it when it is a date', async () => {
    const w = mountActions()
    await w.get('[data-testid=open-departure]').trigger('click')
    const field = w.get('form[data-testid=departure-form] input[data-slot=date-input-text]')
    await field.setValue('05/10')
    await w.get('form[data-testid=departure-form]').trigger('submit')
    await flushPromises()
    expect(POST).not.toHaveBeenCalled()
    expect((field.element as HTMLInputElement).validity.valid).toBe(false)
    await field.setValue('05/10/2026')
    await w.get('form[data-testid=departure-form]').trigger('submit')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { departure_date: '2026-10-05' } })
  })
})
