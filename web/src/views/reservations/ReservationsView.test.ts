import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import ReservationsView from './ReservationsView.vue'

let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }))

const room = (over: object = {}) => ({
  id: 4, status: 'CONFIRMED', room_type_id: 10, room_type_code: 'DLX', room_id: 21, room_number: '101', rate_plan_code: 'BAR', nights: 2, adult_count: 2, child_count: 1, rate_amount: '1200000', price_mode: 'EXCLUSIVE',
  arrival_date: '2026-10-02', departure_date: '2026-10-04', requested_bed_type_id: null, bed_locked: false, stay_id: null, ...over,
})
const row = (over: object = {}) => ({
  id: 1, confirmation_number: 'RES000001', guest_id: 3, guest_name: 'Siti Nurhaliza', source: 'PHONE', status: 'CONFIRMED', display_status: 'CONFIRMED', arrival_date: '2026-10-02',
  departure_date: '2026-10-04', nights: 2, room_count: 1, rooms: [room()], deposit: null, version: 2, created_at: '2026-09-30T00:00:00Z', ...over,
})

let mounted: VueWrapper | null = null
let router: ReturnType<typeof createRouter>

async function mountView(permissions: string[], page: object = { data: [row()] }, at = '/reservations') {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-10-02' } as never
  GET = vi.fn(async (path: string) => {
    if (path.endsWith('/room-types')) return { data: { data: [{ id: 10, code: 'DLX', is_active: true }, { id: 11, code: 'STD', is_active: true }] } }
    if (path.endsWith('/rate-plans')) return { data: { data: [{ id: 1, code: 'BAR', name: 'Best' }, { id: 2, code: 'CORP', name: 'Corporate' }] } }
    if (path.endsWith('/companies')) return { data: { data: [{ id: 5, code: 'ACME', name: 'Acme Corp' }] } }
    return { data: page }
  })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  await router.push(at)
  mounted = mount(ReservationsView, { attachTo: document.body, global: { plugins: [pinia, router] } })
  await flushPromises()
  return mounted
}
const listCalls = () => GET.mock.calls.filter((c) => String(c[0]).endsWith('/reservations'))
const lastQuery = () => (listCalls().at(-1)?.[1] as { params: { query: Record<string, unknown> } }).params.query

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

describe('ReservationsView', () => {
  beforeEach(() => {
    setLocale('en')
    GET = vi.fn()
  })
  afterEach(() => {
    mounted?.unmount()
    mounted = null
    document.body.innerHTML = ''
  })

  it('lists reservations on open: the guest, the room, the nights, the booked rate, the company, the deposit and the status staff see', async () => {
    const w = await mountView(['reservation.read', 'reservation.create'], { data: [row({ company_name: 'Acme Corp', deposit: { folio_id: 80, paid: '300000' }, rooms: [room({ billing_company: 'Acme Corp' })] })] })
    expect(listCalls()[0]?.[1]).toMatchObject({ params: { path: { propertyId: 7 }, query: { limit: 50 } } })
    const r = w.get('[data-testid=res-RES000001]')
    expect(r.text()).toContain('Siti Nurhaliza')
    expect(r.text()).toContain('2 adults · 1 child')
    expect(r.get('[data-testid=room-RES000001]').text()).toBe('101')
    expect(r.text()).toContain('DLX')
    expect(r.text()).toContain('2 night(s)')
    expect(r.get('[data-testid=rate-RES000001]').text()).toContain('1,200,000')
    expect(r.text()).toContain('BAR')
    expect(r.get('[data-testid=company-RES000001]').text()).toBe('Acme Corp')
    expect(r.get('[data-testid=billing-RES000001]').text()).toContain('Acme Corp')
    expect(r.get('[data-testid=deposit-RES000001]').text()).toBe('300,000')
    expect(r.text()).toContain('Reserved') // CONFIRMED is "reserved" on this screen
    expect(r.get('a').attributes('href')).toBe('/reservations/1')
    expect(w.find('[data-testid=new]').exists()).toBe(true)
  })

  it('shows a dash for what is missing, never a zero: no rate, no company, no room, and no deposit line', async () => {
    const w = await mountView(['reservation.read'], { data: [row({ rooms: [room({ rate_amount: '', room_number: undefined })], company_name: undefined })] })
    const r = w.get('[data-testid=res-RES000001]')
    expect(r.get('[data-testid=rate-RES000001]').text()).toContain('—')
    expect(r.get('[data-testid=company-RES000001]').text()).toBe('—')
    expect(r.find('[data-testid=deposit-RES000001]').exists()).toBe(false) // no deposit: no "Deposit —" line either
    expect(r.get('[data-testid=room-RES000001]').text()).toBe('No room')
  })

  it('names the status staff see: draft, reserved, checked in, checked out, cancelled, no-show', async () => {
    const w = await mountView(['reservation.read'], { data: [
      row({ id: 1, confirmation_number: 'RES1', status: 'DRAFT', display_status: 'DRAFT' }),
      row({ id: 2, confirmation_number: 'RES2', display_status: 'CONFIRMED' }),
      row({ id: 3, confirmation_number: 'RES3', display_status: 'IN_HOUSE' }),
      row({ id: 4, confirmation_number: 'RES4', display_status: 'CHECKED_OUT' }),
      row({ id: 5, confirmation_number: 'RES5', status: 'CANCELLED', display_status: 'CANCELLED' }),
      row({ id: 6, confirmation_number: 'RES6', display_status: 'NO_SHOW' }),
    ] })
    const badge = (n: string) => w.get(`[data-testid=res-${n}] [data-slot=status-badge]`)
    expect(['RES1', 'RES2', 'RES3', 'RES4', 'RES5', 'RES6'].map((n) => badge(n).text())).toEqual(['Draft', 'Reserved', 'Checked in', 'Checked out', 'Cancelled', 'No-show'])
    expect(w.get('[data-testid=res-RES1] [data-slot=status-badge]').attributes('title')).toContain('holds no room') // a draft holds no inventory
    expect(w.get('[data-testid=res-RES2] [data-slot=status-badge]').attributes('title')).toBeUndefined()
  })

  it('asks the server for every filter, and keeps them in the address', async () => {
    const w = await mountView(['reservation.read'])
    await w.get('input[name=q]').setValue(' RES0 ')
    await w.get('select[name=status]').setValue('RESERVED')
    await w.get('input[name=arrival_from]').setValue('2026-10-01')
    await w.get('input[name=departure_to]').setValue('2026-10-09')
    await w.get('select[name=room_type_id]').setValue('11')
    await w.get('select[name=rate_plan_id]').setValue('2')
    await w.get('select[name=company_id]').setValue('5')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(lastQuery()).toMatchObject({ q: 'RES0', display_status: 'CONFIRMED', arrival_from: '2026-10-01', arrival_to: undefined, departure_to: '2026-10-09', room_type_id: 11, rate_plan_id: 2, company_id: 5 })
    expect(router.currentRoute.value.query).toMatchObject({ q: ' RES0 ', status: 'RESERVED', arrivalFrom: '2026-10-01', departureTo: '2026-10-09', roomType: '11', ratePlan: '2', company: '5' })
    // the server answered with the same row whatever was asked: the screen shows what it was given, it does not filter again
    expect(w.findAll('tbody tr')).toHaveLength(1)
    await w.get('[data-testid=clear-filters]').trigger('click')
    await flushPromises()
    expect(lastQuery()).toMatchObject({ q: undefined, display_status: undefined, room_type_id: undefined })
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('does not repeat the status on every row of a list asked for one status, and shows it for all of them', async () => {
    const heads = (w: Awaited<ReturnType<typeof mountView>>) => w.findAll('th').map((h) => h.text())
    const all = await mountView(['reservation.read'], { data: [row()] })
    expect(heads(all)).toContain('Status')
    expect(all.find('[data-slot=status-badge]').exists()).toBe(true)
    const drafts = await mountView(['reservation.read'], { data: [row({ display_status: 'DRAFT' })] }, '/reservations?status=DRAFT')
    expect(heads(drafts)).not.toContain('Status')
    expect(drafts.find('[data-slot=status-badge]').exists()).toBe(false)
  })

  it('starts from the filters in the address', async () => {
    await mountView(['reservation.read'], { data: [row()] }, '/reservations?status=CHECKED_IN&q=Siti&company=5')
    expect(lastQuery()).toMatchObject({ display_status: 'IN_HOUSE', q: 'Siti', company_id: 5 })
  })

  it('maps every status of the filter to the status the API knows, and offers no void', async () => {
    const w = await mountView(['reservation.read'])
    const options = w.get('select[name=status]').findAll('option')
    expect(options.map((o) => o.text())).toEqual(['Any', 'Draft', 'Reserved', 'Checked in', 'Checked out', 'Cancelled', 'No-show'])
    const asked: Record<string, unknown> = {}
    for (const ui of ['DRAFT', 'RESERVED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW']) {
      await w.get('select[name=status]').setValue(ui)
      await flushPromises()
      asked[ui] = lastQuery().display_status
    }
    expect(asked).toEqual({ DRAFT: 'DRAFT', RESERVED: 'CONFIRMED', CHECKED_IN: 'IN_HOUSE', CHECKED_OUT: 'CHECKED_OUT', CANCELLED: 'CANCELLED', NO_SHOW: 'NO_SHOW' })
  })

  describe('the order, which the server keeps', () => {
    const many = { data: [row({ id: 1, confirmation_number: 'RES000001', arrival_date: '2026-10-09' }), row({ id: 2, confirmation_number: 'RES000002', arrival_date: '2026-10-02' })], next_cursor: 'abc' }
    const headerOf = (w: VueWrapper, key: string) => w.get(`th:has([data-testid=sort-${key}])`)

    it('lets the server sort a list of many pages: the header is there while there are more rows, and a click asks for the order and reads the list again from the first page', async () => {
      const w = await mountView(['reservation.read'], many)
      expect(w.findAll('[data-testid^=sort-]').map((b) => b.attributes('data-testid'))).toEqual(['sort-confirmation_number', 'sort-guest_name', 'sort-arrival_date', 'sort-rate', 'sort-status']) // not the room, not the company
      expect(w.get('[data-testid=table-count]').text()).toBe('2 loaded')
      expect(lastQuery().sort).toBeUndefined() // no sort: the server's own order (the nearest arrival first)
      const before = listCalls().length
      await w.get('[data-testid=sort-arrival_date]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.query).toMatchObject({ sort: 'arrival_date', order: 'asc' })
      expect(listCalls().length).toBe(before + 1)
      expect(lastQuery()).toMatchObject({ sort: 'arrival_date', order: 'asc' })
      expect(lastQuery().cursor).toBeUndefined() // from the first page: a cursor belongs to an order
      expect(headerOf(w, 'arrival_date').attributes('aria-sort')).toBe('ascending')
      // the rows are as the server sent them, not sorted here
      expect(w.findAll('tbody tr').map((r) => r.findAll('td')[0]!.text())).toEqual(['RES000001', 'RES000002'])
      // more rows come with the cursor and keep the order
      await w.get('[data-testid=more]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ cursor: 'abc', sort: 'arrival_date', order: 'asc' })
      // again: descending; again: back to the server's own order
      await w.get('[data-testid=sort-arrival_date]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'arrival_date', order: 'desc' })
      expect(headerOf(w, 'arrival_date').attributes('aria-sort')).toBe('descending')
      await w.get('[data-testid=sort-arrival_date]').trigger('click')
      await flushPromises()
      expect(lastQuery().sort).toBeUndefined()
      expect(router.currentRoute.value.query.sort).toBeUndefined()
    })

    it('reads the order from the address: a link carries it, and the header shows it', async () => {
      const w = await mountView(['reservation.read'], many, '/reservations?sort=rate&order=desc')
      expect(lastQuery()).toMatchObject({ sort: 'rate', order: 'desc' })
      expect(headerOf(w, 'rate').attributes('aria-sort')).toBe('descending')
    })

    it('ignores an order that is not one of the columns', async () => {
      await mountView(['reservation.read'], many, '/reservations?sort=password&order=desc')
      expect(lastQuery().sort).toBeUndefined()
      expect(lastQuery().order).toBeUndefined()
    })

    it('goes back to the order before with the Back button', async () => {
      const w = await mountView(['reservation.read'], many)
      await w.get('[data-testid=sort-rate]').trigger('click')
      await flushPromises()
      await w.get('[data-testid=sort-guest_name]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'guest_name', order: 'asc' })
      router.back()
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'rate', order: 'asc' })
      expect(headerOf(w, 'rate').attributes('aria-sort')).toBe('ascending')
      router.back()
      await flushPromises()
      expect(lastQuery().sort).toBeUndefined()
    })

    it('keeps the order when a filter changes, and starts again from the first page', async () => {
      const w = await mountView(['reservation.read'], many, '/reservations?sort=guest_name&order=desc')
      await w.get('[data-testid=more]').trigger('click')
      await flushPromises()
      await w.get('input[name=q]').setValue('Siti')
      await w.get('form[role=search]').trigger('submit')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ q: 'Siti', sort: 'guest_name', order: 'desc' })
      expect(lastQuery().cursor).toBeUndefined()
      expect(router.currentRoute.value.query).toMatchObject({ q: 'Siti', sort: 'guest_name', order: 'desc' })
    })

    it('on a phone, the cards have a choice of order that does the same', async () => {
      await onAPhone(async () => {
        const w = await mountView(['reservation.read'], many)
        const select = w.get('[data-testid=card-sort] select')
        expect(select.findAll('option').map((o) => o.text())).toContain('Stay ↓')
        await select.setValue('arrival_date:desc')
        await flushPromises()
        expect(lastQuery()).toMatchObject({ sort: 'arrival_date', order: 'desc' })
      })
    })
  })

  it('loads more with the cursor and keeps the filters', async () => {
    const w = await mountView(['reservation.read'], { data: [row()], next_cursor: 'abc' })
    await w.get('input[name=q]').setValue('Siti')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    GET.mockImplementation(async () => ({ data: { data: [row({ id: 2, confirmation_number: 'RES000002' })] } }))
    await w.get('[data-testid=more]').trigger('click')
    await flushPromises()
    expect(lastQuery()).toMatchObject({ cursor: 'abc', q: 'Siti' })
    expect(w.findAll('tbody tr')).toHaveLength(2)
  })

  it('says when nothing matches the filters and when there is nothing at all', async () => {
    const w = await mountView(['reservation.read'], { data: [] })
    expect(w.get('[data-testid=empty]').text()).toContain('No reservations')
    await w.get('input[name=q]').setValue('zzz')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=empty]').text()).toContain('matches the filters')
  })

  it('shows a failure with a retry, never as an empty list', async () => {
    const w = await mountView(['reservation.read'])
    GET.mockImplementation(async () => {
      throw new ApiError({ type: 't', title: 'Unavailable', status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'try later' })
    })
    await w.get('input[name=q]').setValue('x')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=form-error]').text()).toContain('SERVICE_UNAVAILABLE')
    expect(w.find('[data-testid=empty]').exists()).toBe(false)
    expect(w.find('[data-testid=not-loaded]').exists()).toBe(true)
    GET.mockImplementation(async () => ({ data: { data: [row()] } }))
    await w.get('[data-testid=retry]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=form-error]').exists()).toBe(false)
    expect(w.find('[data-testid=res-RES000001]').exists()).toBe(true)
  })

  it('needs read permission', async () => {
    const w = await mountView(['guest.read'])
    expect(w.find('[data-testid=no-access]').exists()).toBe(true)
    expect(listCalls()).toHaveLength(0)
    // the room chart needs reservation.read too (reservations/tape.go): its button is not offered
    expect(w.find('[data-testid=open-tape-chart]').exists()).toBe(false)
    const reader = await mountView(['reservation.read'])
    expect(reader.find('[data-testid=open-tape-chart]').exists()).toBe(true)
  })

  it('opens the reservation when its row is clicked, and offers the other actions that fit the status and the permissions in the menu of the row', async () => {
    const can = ['reservation.read', 'reservation.update', 'frontdesk.checkin', 'payment.post']
    const w = await mountView(can, { data: [
      row({ id: 1, confirmation_number: 'RESERVED1', deposit: { folio_id: 80, paid: '1' } }),
      row({ id: 2, confirmation_number: 'DRAFT1', status: 'DRAFT', display_status: 'DRAFT' }),
      row({ id: 3, confirmation_number: 'INHOUSE1', display_status: 'IN_HOUSE', rooms: [room({ status: 'CHECKED_IN', stay_id: 55 })] }),
      row({ id: 4, confirmation_number: 'DONE1', display_status: 'CANCELLED', status: 'CANCELLED' }),
    ] })
    const inMenu = async (n: string): Promise<string[]> => {
      document.body.querySelectorAll('[data-slot=row-menu]').forEach((m) => m.remove())
      await w.get(`[data-testid=res-${n}] [data-slot=row-menu-trigger]`).trigger('click')
      await flushPromises()
      return Array.from(document.body.querySelectorAll('[data-slot=row-menu] [data-testid]')).map((e) => e.getAttribute('data-testid')!.replace(`-${n}`, ''))
    }
    // no button "view" or "edit" in the row: the row is the way in
    expect(w.find('[data-testid=view-RESERVED1]').exists()).toBe(false)
    expect(w.find('[data-testid=res-RESERVED1] button').exists()).toBe(true) // the "..." only
    expect(w.findAll('[data-testid=res-RESERVED1] button')).toHaveLength(1)
    expect(await inMenu('RESERVED1')).toEqual(['assign-rooms', 'edit', 'checkIn', 'payment']) // the rooms of the reservation first: a room of it waits for its check-in
    expect(document.body.querySelector('[data-slot=row-menu] a[href="/arrivals?q=RESERVED1"]')).not.toBeNull() // check-in is the existing check-in
    expect(document.body.querySelector('[data-slot=row-menu] a[href="/folios/80?tab=payment"]')).not.toBeNull()
    expect(await inMenu('DRAFT1')).not.toContain('checkIn') // a draft is confirmed before it checks in
    expect(await inMenu('INHOUSE1')).toContain('viewStay')
    expect(document.body.querySelector('[data-slot=row-menu] a[href="/stays/55"]')).not.toBeNull()
    // read only: nothing to do but look, which is the row itself, so no menu at all
    expect(w.find('[data-testid=res-DONE1] [data-slot=row-menu-trigger]').exists()).toBe(false)
  })

  it('goes to the reservation when its row is clicked, but not when a link or the menu in it is', async () => {
    const w = await mountView(['reservation.read', 'reservation.update'], { data: [row({ id: 7, confirmation_number: 'RESERVED7' })] })
    const router = (w.vm as unknown as { $router: { currentRoute: { value: { path: string } } } }).$router
    await w.get('[data-testid=res-RESERVED7] td:nth-child(2)').trigger('click') // the guest, plain text
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/reservations/7')
    expect(w.get('[data-testid=res-RESERVED7]').classes()).toContain('cursor-pointer')
    // the link of the number is a link a keyboard can reach: the row has no tab stop of its own
    expect(w.get('[data-testid=res-RESERVED7]').attributes('tabindex')).toBeUndefined()
    expect(w.get('[data-testid=res-RESERVED7] a').attributes('href')).toBe('/reservations/7')
  })

  it('does not offer check-in for a reservation that arrives on another date, or without the permission', async () => {
    const later = await mountView(['reservation.read', 'frontdesk.checkin'], { data: [row({ arrival_date: '2026-10-09', rooms: [room({ arrival_date: '2026-10-09' })] })] })
    expect(document.body.querySelector('a[href^="/arrivals"]')).toBeNull()
    expect(later.find('[data-testid=res-RES000001] [data-slot=row-menu-trigger]').exists()).toBe(false) // nothing but "view": no menu
  })

  it('links to the tape chart', async () => {
    const w = await mountView(['reservation.read', 'reservation.create'], { data: [row({ id: 1, confirmation_number: 'RES000001' })] })
    expect(w.find('a[href="/reservations/tape"]').exists()).toBe(true)
  })

  it('speaks Indonesian', async () => {
    setLocale('id')
    const w = await mountView(['reservation.read', 'reservation.create'])
    expect(w.get('h1').text()).toBe('Reservasi')
    expect(w.get('[data-testid=new]').text()).toBe('Reservasi baru')
    expect(w.get('select[name=status]').findAll('option')[0]?.text()).toBe('Semua')
    expect(w.get('[data-testid=res-RES000001]').text()).toContain('Dipesan')
  })

  it('a slow answer to an older search does not replace the answer to the newer one', async () => {
    const w = await mountView(['reservation.read'])
    let release: (v: unknown) => void = () => {}
    const slow = new Promise((r) => { release = r })
    GET.mockImplementation(async (path: string, init?: { params?: { query?: Record<string, unknown> } }) => {
      if (!path.endsWith('/reservations')) return { data: { data: [] } }
      const q = init?.params?.query
      if (q?.q === 'Siti') return slow
      return { data: { data: [row({ id: 2, confirmation_number: 'RES000002', guest_name: 'Budi Santoso' })] } }
    })
    await w.get('input[name=q]').setValue('Siti')
    await w.get('form[role=search]').trigger('submit')
    await w.get('input[name=q]').setValue('Budi')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    release({ data: { data: [row({ id: 1, confirmation_number: 'RES000001', guest_name: 'Siti Nurhaliza' })] } }) // the older answer comes last
    await flushPromises()
    expect(w.findAll('tbody tr[data-testid^=res-]').map((r) => r.text())).toEqual([expect.stringContaining('Budi Santoso')])
  })

  it('shows arrival and departure in one column, so that the actions stay in view', async () => {
    const w = await mountView(['reservation.read', 'reservation.update'])
    const r = w.get('[data-testid=res-RES000001]')
    expect(r.text()).toContain('2 Oct 2026 → 4 Oct 2026')
    expect(w.findAll('thead th').map((h) => h.text())).not.toContain('Departure')
    expect(w.get('[data-testid=sort-arrival_date]').text()).toBe('Stay')
  })

  it('has a card for each reservation for a narrow screen, with the same facts and links, and the actions in a menu', async () => {
    const wide = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 })
    try {
      const w = await mountView(['reservation.read', 'reservation.update'], { data: [row({ company_name: 'Acme Corp', deposit: { folio_id: 80, paid: '300000' } })] })
      expect(w.find('table').exists()).toBe(false)
      const card = w.get('[data-testid=res-RES000001]')
      expect(card.attributes('data-slot')).toBe('data-card')
      expect(card.text()).toContain('RES000001')
      expect(card.text()).toContain('Siti Nurhaliza')
      expect(card.text()).toContain('Reserved')
      expect(card.text()).toContain('Acme Corp')
      expect(card.text()).toContain('300,000')
      expect(card.text()).toContain('1,200,000')
      expect(card.findAll('a').map((a) => a.attributes('href'))).toContain('/reservations/1')
      expect(card.find('[data-slot=row-menu-trigger]').exists()).toBe(true)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: wide })
    }
  })

  it('says the party in words: "1 adult", "2 adults", "2 adults · 1 child", and in Indonesian "2 dewasa · 1 anak"', async () => {
    const party = (adult_count: number, child_count: number, id = 1) => row({ id, confirmation_number: `RES00000${id}`, rooms: [room({ adult_count, child_count })] })
    const w = await mountView(['reservation.read'], { data: [party(1, 0, 1), party(2, 0, 2), party(2, 1, 3), party(2, 2, 4)] })
    const text = (id: number) => w.get(`[data-testid=res-RES00000${id}] td:nth-child(2)`).text()
    expect(text(1)).toContain('1 adult')
    expect(text(1)).not.toContain('1 adults')
    expect(text(2)).toContain('2 adults')
    expect(text(2)).not.toContain('·') // no children: nothing about them
    expect(text(3)).toContain('2 adults · 1 child')
    expect(text(4)).toContain('2 adults · 2 children')
    expect(w.text()).not.toMatch(/\d\+\d/) // no "2+1" anywhere
    mounted?.unmount()
    setLocale('id')
    const id = await mountView(['reservation.read'], { data: [party(2, 1, 3), party(1, 0, 1)] })
    expect(id.get('[data-testid=res-RES000003] td:nth-child(2)').text()).toContain('2 dewasa · 1 anak')
    expect(id.get('[data-testid=res-RES000001] td:nth-child(2)').text()).toContain('1 dewasa')
  })

  it('says the party in words in the card of a phone too', async () => {
    await onAPhone(async () => {
      const w = await mountView(['reservation.read'], { data: [row({ rooms: [room({ adult_count: 2, child_count: 1 })] })] })
      expect(w.get('[data-testid=res-RES000001]').text()).toContain('2 adults · 1 child')
    })
  })

  it('has a short bar on a phone: the search field and "Filter (n)" with the filters that are on, and every filter in a sheet from the bottom', async () => {
    await onAPhone(async () => {
      const w = await mountView(['reservation.read'], { data: [row()] }, '/reservations?status=CONFIRMED&arrivalFrom=2026-10-01')
      const bar = w.get('[data-testid=filters]')
      expect(bar.find('input[name=q]').exists()).toBe(true)
      expect(bar.find('select[name=room_type_id]').exists()).toBe(false) // the other filters are not in the bar
      expect(bar.get('[data-testid=open-filters]').text()).toBe('Filter(2)') // the status and the arrival date
      await bar.get('[data-testid=open-filters]').trigger('click')
      await flushPromises()
      const sheet = document.body.querySelector('[data-testid=filter-sheet]')!
      expect(sheet.querySelector('select[name=status]')).not.toBeNull()
      expect(sheet.querySelector('input[name=arrival_from]')).not.toBeNull()
      expect(sheet.querySelector('select[name=room_type_id]')).not.toBeNull()
      expect(sheet.querySelector('input[name=q]')).toBeNull() // the search is in the bar
      // choosing a filter in the sheet searches at once and counts
      const type = sheet.querySelector('select[name=room_type_id]') as HTMLSelectElement
      type.value = '10'
      type.dispatchEvent(new Event('change'))
      await flushPromises()
      expect(lastQuery()).toMatchObject({ room_type_id: 10 })
      expect(w.get('[data-testid=filter-count]').text()).toBe('(3)')
      w.unmount()
      document.body.innerHTML = ''
    })
  })

  it('keeps the filters of a desktop as they were: all in the row, no "Filter" button', async () => {
    const w = await mountView(['reservation.read'], { data: [row()] })
    expect(w.find('[data-testid=open-filters]').exists()).toBe(false)
    expect(w.get('[data-testid=filters]').find('select[name=status]').exists()).toBe(true)
  })

  it('has a card that is as short as its row: no "Company" line when there is no company, and no "Deposit" line when there is no deposit', async () => {
    await onAPhone(async () => {
      const w = await mountView(['reservation.read'], { data: [row()] })
      const card = w.get('[data-testid=res-RES000001]')
      expect(card.text()).not.toContain('Company')
      expect(card.text()).not.toContain('Deposit')
      expect(card.findAll('dt').map((e) => e.text())).not.toContain('Deposit')
      w.unmount()
      const withBoth = await mountView(['reservation.read'], { data: [row({ company_name: 'Acme Corp', deposit: { folio_id: 80, paid: '300000' } })] })
      const full = withBoth.get('[data-testid=res-RES000001]')
      expect(full.text()).toContain('Acme Corp')
      expect(full.text()).toContain('300,000')
    })
  })

  it('offers "New reservation" when there is nothing at all, only to a person who may create one', async () => {
    const w = await mountView(['reservation.read', 'reservation.create'], { data: [] })
    expect(w.get('[data-testid=empty]').text()).toContain('Create a reservation, or change the filters.')
    const action = w.get('[data-testid=empty] a[data-testid=empty-action]')
    expect(action.text()).toBe('New reservation')
    expect(action.attributes('href')).toBe('/reservations/new')
    mounted?.unmount()
    const reader = await mountView(['reservation.read'], { data: [] })
    expect(reader.find('[data-testid=empty] [data-testid=empty-action]').exists()).toBe(false)
  })

  it('offers "Clear filters" when the filters match nothing, and clearing them searches again', async () => {
    const w = await mountView(['reservation.read', 'reservation.create'], { data: [] })
    await w.get('input[name=q]').setValue('zzz')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    const action = w.get('[data-testid=empty] button[data-testid=empty-action]')
    expect(action.text()).toBe('Clear filters')
    expect(w.get('[data-testid=empty]').text()).toContain('Nothing matches the filters')
    await action.trigger('click')
    await flushPromises()
    expect((w.get('input[name=q]').element as HTMLInputElement).value).toBe('')
    expect(lastQuery().q ?? '').toBe('')
  })
})

describe('ReservationsView, the date filters written as dd/mm/yyyy', () => {
  it('filters by the dates that were typed, and leaves a date that is not one out of the query', async () => {
    const w = await mountView(['reservation.read'])
    const fields = w.findAll('form[role=search] input[data-slot=date-input-text]')
    expect(fields).toHaveLength(4)
    await fields[0]!.setValue('01/10/2026')
    await fields[3]!.setValue('09102026')
    await fields[1]!.setValue('31/02/2026')
    await fields[1]!.trigger('blur')
    expect(fields[1]!.attributes('aria-invalid')).toBe('true')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(lastQuery()).toMatchObject({ arrival_from: '2026-10-01', arrival_to: undefined, departure_to: '2026-10-09' })
    await w.get('[data-testid=clear-filters]').trigger('click')
    await flushPromises()
    // the date fields are drawn again: they write nothing, not the text that was refused
    const after = w.findAll('form[role=search] input[data-slot=date-input-text]')
    expect(after.map((f) => (f.element as HTMLInputElement).value)).toEqual(['', '', '', ''])
    expect(after.every((f) => (f.element as HTMLInputElement).validity.valid)).toBe(true)
    expect(lastQuery()).toMatchObject({ arrival_from: undefined, departure_to: undefined })
  })
})

describe('ReservationsView, what is seen is what is sent', () => {
  it('does not search while a date filter is not valid, and searches when it is corrected', async () => {
    const w = await mountView(['reservation.read'])
    const fields = w.findAll('form[role=search] input[data-slot=date-input-text]')
    await fields[0]!.setValue('01/10/2026')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    const asked = listCalls().length
    await fields[1]!.setValue('31/02/2026')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(listCalls()).toHaveLength(asked) // nothing was asked
    expect(fields[1]!.attributes('aria-invalid')).toBe('true')
    expect(w.get('form[role=search]').text()).toContain('31/02/2026 is not on the calendar')
    await fields[1]!.setValue('30/11/2026')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(lastQuery()).toMatchObject({ arrival_from: '2026-10-01', arrival_to: '2026-11-30' })
  })
})
