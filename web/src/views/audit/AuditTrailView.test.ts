import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import { setLocale } from '@/i18n'
import { setDisplayTimeZone } from '@/utils/format'
import AuditTrailView from './AuditTrailView.vue'

let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }))

const entry = (id: number, over: object = {}) => ({
  id, created_at: '2026-09-30T13:00:00.123Z', business_date: '2026-09-30', user: { id: 3, name: 'Siti' }, action: 'stay.checked_in', entity_type: 'stay', entity_id: 5,
  old_data: null, new_data: { status: 'OPEN', password_hash: '[redacted]' }, request_id: 'req1', ...over,
})

const USERS = [{ id: 9, full_name: 'Wayan' }, { id: 3, full_name: 'Siti' }]
const auditCalls = () => GET.mock.calls.filter((c) => c[0] === '/api/v1/properties/{propertyId}/audit-logs')

function mountView(permissions = ['audit.read'], page: object = { data: [entry(2), entry(1, { user: null, action: 'business_day.closed' })], next_cursor: 'c1' }, usersFail = false) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  usePropertyStore().currentId = 7
  GET = vi.fn(async (path: string) => {
    if (path === '/api/v1/users') {
      if (usersFail) throw new ApiError({ type: 't', title: 'Forbidden', status: 403, code: 'PERMISSION_DENIED', detail: 'x' })
      return { data: { data: USERS } }
    }
    return { data: page }
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(AuditTrailView, { global: { plugins: [pinia, router] } })
}

/** Runs `fn` with the window of a phone (390 px), then puts the width back. */
async function onAPhone<T>(fn: () => Promise<T>): Promise<T> {
  const wide = window.innerWidth
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
  try {
    return await fn()
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: wide })
  }
}

describe('AuditTrailView', () => {
  beforeEach(() => {
    GET = vi.fn()
    setDisplayTimeZone('Asia/Jakarta')
  })

  it('lists the newest entries, names the user (system when none) and shows before and after on demand', async () => {
    const w = mountView()
    await flushPromises()
    expect(auditCalls()[0]).toEqual(['/api/v1/properties/{propertyId}/audit-logs', { params: { path: { propertyId: 7 }, query: { limit: 50, cursor: undefined } } }])
    expect(w.get('[data-testid=entry-2]').text()).toContain('Siti')
    expect(w.get('[data-testid=entry-2]').text()).toContain('30 Sep 2026 20:00') // 13:00 UTC on the clock of the property (Jakarta), without seconds
    expect(w.get('[data-testid=entry-2]').text()).toContain('Checked in') // the action in words; the code stays in the tooltip
    expect(w.get('[data-testid=entry-2]').text()).not.toContain('stay.checked_in')
    expect(w.get('[data-testid=entry-2]').text()).toContain('Stay #5') // no number in the entry: the id
    expect(w.get('[data-testid=entry-1]').text()).toContain('system')
    expect(w.find('[data-testid=detail-2]').exists()).toBe(false)
    await w.get('[data-testid=toggle-2]').trigger('click')
    expect(w.get('[data-testid=detail-2]').text()).toContain('"status": "OPEN"')
    await w.get('[data-testid=toggle-2]').trigger('click')
    expect(w.find('[data-testid=detail-2]').exists()).toBe(false)
  })

  it('says KamaraPMS (operator) for a change of an operator of the platform, never a name, and system for the system', async () => {
    const page = {
      data: [
        entry(3, { user: null, actor_kind: 'operator', actor_name: 'Rina Operator', new_data: { grace_days: 9 } }),
        entry(2, { user: null, actor_kind: 'system' }),
        entry(1, { actor_kind: 'user' }),
      ],
    }
    const w = mountView(['audit.read'], page)
    await flushPromises()
    expect(w.get('[data-testid=entry-3]').text()).toContain('KamaraPMS (operator)')
    expect(w.get('[data-testid=entry-3]').text()).not.toContain('Rina')
    expect(w.get('[data-testid=entry-2]').text()).toContain('system')
    expect(w.get('[data-testid=entry-2]').text()).not.toContain('operator')
    expect(w.get('[data-testid=entry-1]').text()).toContain('Siti')
  })

  it('searches with the filled filters only, clears them, and loads more with the cursor', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('select[name=entity_type]').setValue('stay')
    await w.get('select[name=action]').setValue('stay.checked_in')
    await w.get('select[name=user_id]').setValue('3')
    await w.get('input[name=from]').setValue('2026-09-30')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { entity_type: 'stay', action: 'stay.checked_in', user_id: 3, from: '2026-09-30', limit: 50 } } })
    expect(auditCalls().at(-1)?.[1].params.query.to).toBeUndefined()
    GET.mockResolvedValue({ data: { data: [entry(0)] } })
    await w.get('[data-testid=more]').trigger('click')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { cursor: 'c1', entity_type: 'stay' } } })
    expect(w.findAll('[data-testid^=entry-]').length).toBe(1 + 2) // 2 from the search, 1 more
    await w.get('[data-testid=reset]').trigger('click')
    await flushPromises()
    expect((w.get('select[name=entity_type]').element as HTMLSelectElement).value).toBe('')
    expect(auditCalls().at(-1)?.[1].params.query.entity_type).toBeUndefined()
  })

  it('offers the entities, actions and people in words, never as codes', async () => {
    const w = mountView()
    await flushPromises()
    const texts = (name: string) => w.findAll(`select[name=${name}] option`).map((o) => o.text())
    expect(texts('entity_type')).toContain('Reservation')
    expect(texts('entity_type')).toContain('Cashier shift')
    expect(texts('action')).toContain('Payment posted')
    expect(texts('action')).toContain('Checked in')
    expect(texts('user_id')).toEqual(['All users', 'Siti', 'Wayan'])
    for (const text of [...texts('entity_type'), ...texts('action')]) expect(text).not.toMatch(/[a-z]+[._][a-z]+/)
    expect(w.get('input[name=document]').attributes('placeholder')).toBe('RES000123, 305, FOL000026…')
  })

  it('leaves the user filter out when the people cannot be listed', async () => {
    const w = mountView(['audit.read'], { data: [entry(2)] }, true)
    await flushPromises()
    expect(w.find('select[name=user_id]').exists()).toBe(false)
    expect(w.find('select[name=action]').exists()).toBe(true)
  })

  it('lists only the approvals an administrator gave to their own correction against the rule, as self_approved', async () => {
    const w = mountView()
    await flushPromises()
    expect(auditCalls().at(-1)?.[1].params.query.self_approved).toBeUndefined()
    await w.get('input[name=self_approved]').setValue(true)
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { self_approved: 'true' } } })
    await w.get('[data-testid=reset]').trigger('click')
    await flushPromises()
    expect((w.get('input[name=self_approved]').element as HTMLInputElement).checked).toBe(false)
    expect(auditCalls().at(-1)?.[1].params.query.self_approved).toBeUndefined()
  })

  it('asks the server for the document number: a part of a label, in any case, as q', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=document]').setValue('  res0000 ')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { q: 'res0000' } } })
    // nothing else is asked: no page of entries is read to look for it, and no reservation is looked up
    expect(GET.mock.calls.some((c) => String(c[0]).endsWith('/reservations'))).toBe(false)
    expect(auditCalls().at(-1)?.[1]).not.toMatchObject({ params: { query: { entity_type: 'reservation' } } })
  })

  it('keeps the search with the other filters and the cursor', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=document]').setValue('FOL000026')
    await w.get('select[name=entity_type]').setValue('folio')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { q: 'FOL000026', entity_type: 'folio', limit: 50 } } })
    await w.get('[data-testid=more]').trigger('click')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { q: 'FOL000026', cursor: 'c1' } } })
  })

  it('searches from three characters: under that it says so and does not send q', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.text()).toContain('3 characters or more') // the hint is always there
    await w.get('input[name=document]').setValue('RE')
    expect(w.text()).toContain('Type at least 3 characters to search.')
    expect(w.get('input[name=document]').attributes('aria-invalid')).toBe('true')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).not.toMatchObject({ params: { query: { q: expect.anything() } } })
    expect(auditCalls().at(-1)?.[1]?.params.query).not.toHaveProperty('q')
    await w.get('input[name=document]').setValue('RES')
    expect(w.text()).not.toContain('Type at least 3 characters to search.')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { q: 'RES' } } })
  })

  it('counts three characters, not three bytes', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=document]').setValue('日本語')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(auditCalls().at(-1)?.[1]).toMatchObject({ params: { query: { q: '日本語' } } })
  })

  it('says it in Indonesian too', async () => {
    setLocale('id')
    const w = mountView()
    await flushPromises()
    expect(w.text()).toContain('Minimal 3 karakter.')
    await w.get('input[name=document]').setValue('R')
    expect(w.text()).toContain('Ketik minimal 3 karakter untuk mencari.')
    setLocale('en')
  })

  it('says when nothing matches, shows the server refusal and needs audit.read', async () => {
    const empty = mountView(['audit.read'], { data: [] })
    await flushPromises()
    expect(empty.find('[data-testid=empty]').exists()).toBe(true)
    GET.mockRejectedValue(new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'x' }))
    await empty.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(empty.get('[data-testid=form-error]').text()).toContain('VALIDATION_FAILED')
    const denied = mountView(['guest.read'])
    await flushPromises()
    expect(denied.find('[data-testid=no-access]').exists()).toBe(true)
    expect(denied.get('[data-testid=no-access]').text()).toContain('"Read the audit trail"') // the permission by its name, not audit.read
    expect(GET).not.toHaveBeenCalled()
  })

  it('names what an entry is about by its label: "Room 305", "Reservation RES000012"', async () => {
    const w = mountView(['audit.read'], { data: [
      entry(5, { entity_type: 'room', entity_id: 77, entity_label: '305', action: 'room.updated' }),
      entry(6, { entity_type: 'reservation', entity_id: 12, entity_label: 'RES000012', action: 'reservation.created' }),
      entry(7, { entity_type: 'stay', entity_id: 9, entity_label: 'STY000035', new_data: { stay_number: 'SOMETHING-ELSE' } }),
    ] })
    await flushPromises()
    expect(w.get('[data-testid=entry-5]').text()).toContain('Room 305')
    expect(w.get('[data-testid=entry-5]').text()).not.toContain('#77') // not the id
    expect(w.get('[data-testid=entry-6]').text()).toContain('Reservation RES000012')
    expect(w.get('[data-testid=entry-7]').text()).toContain('Stay STY000035') // the label of the server wins over what the entry recorded
  })

  it('names an entry of before the label (null) as it always did: by the number it recorded, else by its id', async () => {
    const w = mountView(['audit.read'], { data: [
      entry(8, { entity_label: null, new_data: { stay_number: 'STY000010' } }),
      entry(9, { entity_label: null, entity_type: 'room', entity_id: 77, new_data: { status: 'DIRTY' } }),
      entry(10, { entity_label: '', entity_type: 'room', entity_id: 78, new_data: { room_number: '412' } }),
    ] })
    await flushPromises()
    expect(w.get('[data-testid=entry-8]').text()).toContain('Stay STY000010')
    expect(w.get('[data-testid=entry-9]').text()).toContain('Room #77')
    expect(w.get('[data-testid=entry-10]').text()).toContain('Room 412')
  })

  it('names what an entry is about by its own number when it carries one, and spells a code it has no words for', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const w = mountView(['audit.read'], { data: [entry(3, { new_data: { stay_number: 'STY000035' }, action: 'payment.posted', entity_type: 'stay' }), entry(4, { action: 'thing.did_something_new' })], next_cursor: null })
    await flushPromises()
    expect(w.get('[data-testid=entry-3]').text()).toContain('Stay STY000035') // its own number, not the id
    expect(w.get('[data-testid=entry-3]').text()).toContain('Payment posted')
    // the tooltip of the action says its name too, never the code
    expect(w.get('[data-testid=entry-3] [title]').attributes('title')).toBe('Payment posted')
    expect(w.html()).not.toContain('title="payment.posted"')
    expect(w.get('[data-testid=entry-4]').text()).toContain('Thing did something new')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('auditAction.thing_did_something_new'))
    warn.mockRestore()
  })

  it('is a card on a phone: the action as the title, the time under it, and "Details" opens the entry under the card', async () => {
    await onAPhone(async () => {
      const w = mountView()
      await flushPromises()
      expect(w.find('table').exists()).toBe(false)
      const card = w.get('[data-testid=entry-2]')
      expect(card.text()).toContain('Checked in')
      expect(card.text()).toContain('30 Sep 2026 20:00')
      expect(w.find('[data-testid=detail-2]').exists()).toBe(false)
      await card.get('[data-testid=toggle-2]').trigger('click')
      expect(w.get('[data-testid=detail-2]').text()).toContain('"status": "OPEN"')
      expect(card.get('[data-testid=toggle-2]').text()).toBe('Hide')
      w.unmount()
    })
  })

  it('counts what is loaded and loads the next page', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid=table-count]').text()).toBe('2 loaded')
    expect(w.get('[data-testid=more]').text()).toBe('Load more')
  })

  it('has a short bar on a phone: the document number, and "Filter (n)" for the entity, action, user and dates', async () => {
    await onAPhone(async () => {
      const w = mountView()
      await flushPromises()
      const bar = w.get('[data-testid=filters]')
      expect(bar.find('input[name=document]').exists()).toBe(true)
      expect(bar.find('select[name=entity_type]').exists()).toBe(false)
      expect(bar.get('[data-testid=open-filters]').text()).toBe('Filter')
      await bar.get('[data-testid=open-filters]').trigger('click')
      await flushPromises()
      const sheet = document.body.querySelector('[data-testid=filter-sheet]')!
      for (const name of ['entity_type', 'action', 'user_id', 'from', 'to']) expect(sheet.querySelector(`[name=${name}]`), name).not.toBeNull()
      const entity = sheet.querySelector('select[name=entity_type]') as HTMLSelectElement
      entity.value = 'stay'
      entity.dispatchEvent(new Event('change'))
      await flushPromises()
      expect(w.get('[data-testid=filter-count]').text()).toBe('(1)')
      w.unmount()
      document.body.innerHTML = ''
    })
  })
  describe('the order, which the server keeps', () => {
    const routerOf = (w: ReturnType<typeof mountView>) => (w.vm as unknown as { $router: ReturnType<typeof createRouter> }).$router
    const lastQuery = () => (auditCalls().at(-1)?.[1] as { params: { query: Record<string, unknown> } }).params.query
    const header = (w: ReturnType<typeof mountView>) => w.get('th:has([data-testid=sort-created_at])')

    it('is newest first by default, and the time is the only column that sorts', async () => {
      const w = mountView()
      await flushPromises()
      expect(w.findAll('[data-testid^=sort-]').map((b) => b.attributes('data-testid'))).toEqual(['sort-created_at'])
      expect(header(w).attributes('aria-sort')).toBe('descending')
      expect(lastQuery().sort).toBeUndefined() // the server's own order
    })

    it('goes between newest first and oldest first, from the first page each time, and keeps the filters', async () => {
      const w = mountView()
      await flushPromises()
      await w.get('select[name=entity_type]').setValue('stay')
      await w.get('form[data-testid=filters]').trigger('submit')
      await flushPromises()
      const before = auditCalls().length
      await w.get('[data-testid=sort-created_at]').trigger('click')
      await flushPromises()
      expect(auditCalls().length).toBe(before + 1)
      expect(routerOf(w).currentRoute.value.query).toMatchObject({ sort: 'created_at', order: 'asc' })
      expect(lastQuery()).toMatchObject({ sort: 'created_at', order: 'asc', entity_type: 'stay' })
      expect(lastQuery().cursor).toBeUndefined()
      expect(header(w).attributes('aria-sort')).toBe('ascending')
      await w.get('[data-testid=more]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ cursor: 'c1', sort: 'created_at', order: 'asc' })
      await w.get('[data-testid=sort-created_at]').trigger('click') // back to the newest first
      await flushPromises()
      expect(lastQuery().sort).toBeUndefined()
      expect(lastQuery().cursor).toBeUndefined()
      expect(routerOf(w).currentRoute.value.query.sort).toBeUndefined()
      expect(header(w).attributes('aria-sort')).toBe('descending')
    })

    it('reads the order from the address, and Back returns to the order before', async () => {
      const w = mountView()
      await flushPromises()
      const router = routerOf(w)
      await router.push('/audit?sort=created_at&order=asc')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'created_at', order: 'asc' })
      expect(header(w).attributes('aria-sort')).toBe('ascending')
      router.back()
      await flushPromises()
      expect(lastQuery().sort).toBeUndefined()
      expect(header(w).attributes('aria-sort')).toBe('descending')
    })

    it('on a phone, the cards have a choice of order', async () => {
      await onAPhone(async () => {
        const w = mountView()
        await flushPromises()
        await w.get('[data-testid=card-sort] select').setValue('created_at:asc')
        await flushPromises()
        expect(lastQuery()).toMatchObject({ sort: 'created_at', order: 'asc' })
      })
    })
  })

})

describe('AuditTrailView, what is seen is what is sent', () => {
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

describe('AuditTrailView, show more keeps the filter of the page it continues', () => {
  it('asks the next page with the user of the first page, not the edited one; a new filter starts again', async () => {
    const w = mountView()
    await flushPromises()
    GET = vi.fn(async (path: string, o: { params: { query?: { cursor?: string } } }) => {
      if (path === '/api/v1/users') return { data: { data: USERS } }
      return { data: o.params.query?.cursor ? { data: [entry(1)] } : { data: [entry(2)], next_cursor: 'c2' } }
    })
    await w.get('select[name=user_id]').setValue('3')
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    await w.get('select[name=user_id]').setValue('9') // edited, not applied
    await w.get('[data-testid=more]').trigger('click')
    await flushPromises()
    const query = (i: number) => (auditCalls()[i]?.[1] as { params: { query: Record<string, unknown> } }).params.query
    expect(auditCalls()).toHaveLength(2)
    expect(query(0)).toMatchObject({ user_id: 3 })
    expect(query(0).cursor).toBeUndefined()
    expect(query(1)).toMatchObject({ user_id: 3, cursor: 'c2' })
    expect(w.find('[data-testid=entry-2]').exists()).toBe(true)
    expect(w.find('[data-testid=entry-1]').exists()).toBe(true)
    await w.get('[data-testid=filters]').trigger('submit')
    await flushPromises()
    expect(query(2)).toMatchObject({ user_id: 9 })
    expect(query(2).cursor).toBeUndefined()
  })
})

describe('AuditTrailView, the scope of the trail', () => {
  const tenantCalls = () => GET.mock.calls.filter((c) => c[0] === '/api/v1/audit-logs')

  async function mountScoped(url: string, admin: boolean, rows: object[] = [entry(2)]) {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().me = { user: { id: 5, is_tenant_admin: admin }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions: ['audit.read'] }] } as never
    usePropertyStore().currentId = 7
    GET = vi.fn(async (path: string) => (path === '/api/v1/users' ? { data: { data: USERS } } : { data: { data: rows } }))
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
    await router.push(url)
    const w = mount(AuditTrailView, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return { w, router }
  }

  it('gives a tenant administrator the choice, with "This property" as the default and the trail of the property as before', async () => {
    const { w } = await mountScoped('/audit', true)
    const options = w.findAll('select[name=scope] option').map((o) => o.text())
    expect(options).toEqual(['This property', 'Company level'])
    expect((w.get('select[name=scope]').element as HTMLSelectElement).value).toBe('property')
    expect(auditCalls()).toHaveLength(1)
    expect(tenantCalls()).toHaveLength(0)
  })

  it('does not show the choice to staff who are not administrators, and ignores ?scope=tenant for them', async () => {
    const { w } = await mountScoped('/audit?scope=tenant', false)
    expect(w.find('[data-testid=scope]').exists()).toBe(false)
    expect(w.find('select[name=scope]').exists()).toBe(false)
    expect(tenantCalls()).toHaveLength(0)
    expect(auditCalls()).toHaveLength(1)
  })

  it('reads the company-level endpoint for ?scope=tenant, with the kind of thing of the address, and leaves out the filter that only a property has', async () => {
    const { w } = await mountScoped('/audit?scope=tenant&entity_type=subscription', true)
    expect(tenantCalls()).toHaveLength(1)
    expect(tenantCalls()[0]).toEqual(['/api/v1/audit-logs', { params: { query: { limit: 50, entity_type: 'subscription', cursor: undefined } } }])
    expect(auditCalls()).toHaveLength(0)
    expect((w.get('select[name=scope]').element as HTMLSelectElement).value).toBe('tenant')
    expect((w.get('select[name=entity_type]').element as HTMLSelectElement).value).toBe('subscription')
    expect(w.find('[data-testid=self-approved-filter]').exists()).toBe(false)
  })

  it('keeps the scope in the address: choosing it reads the other endpoint, and going back to the property drops it', async () => {
    const { w, router } = await mountScoped('/audit', true)
    await w.get('select[name=scope]').setValue('tenant')
    await flushPromises()
    expect(router.currentRoute.value.query.scope).toBe('tenant')
    expect(tenantCalls()).toHaveLength(1)
    await w.get('select[name=scope]').setValue('property')
    await flushPromises()
    expect(router.currentRoute.value.query.scope).toBeUndefined()
    expect(auditCalls()).toHaveLength(2)
  })

  it('labels an entry of an operator "KamaraPMS (operator)" at company level, in both languages', async () => {
    const rows = [entry(3, { user: null, actor_kind: 'operator', actor_name: 'Rina Operator', action: 'subscription.changed', entity_type: 'subscription' })]
    const { w } = await mountScoped('/audit?scope=tenant', true, rows)
    expect(w.get('[data-testid=entry-3]').text()).toContain('KamaraPMS (operator)')
    expect(w.get('[data-testid=entry-3]').text()).not.toContain('Rina')
  })

  it('says the scope and the operator in Indonesian too', async () => {
    const rows = [entry(3, { user: null, actor_kind: 'operator', actor_name: 'Rina Operator', action: 'subscription.changed', entity_type: 'subscription' })]
    await setLocale('id')
    const idw = (await mountScoped('/audit?scope=tenant', true, rows)).w
    expect(idw.get('[data-testid=entry-3]').text()).toContain('KamaraPMS (operator)')
    expect(idw.findAll('select[name=scope] option').map((o) => o.text())).toEqual(['Properti ini', 'Tingkat perusahaan'])
    await setLocale('en')
  }, 20000)
})
