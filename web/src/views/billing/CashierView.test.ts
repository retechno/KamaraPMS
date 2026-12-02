import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import CashierView from './CashierView.vue'

let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }))
let openPdf = vi.fn()
vi.mock('@/utils/documents', async (orig) => ({ ...(await orig<typeof import('@/utils/documents')>()), openPdf: (...a: unknown[]) => openPdf(...a) }))

const page = {
  data: [
    { id: 2, payment_number: 'PAY000002', folio_id: 3, payment_type: 'PAYMENT', payment_method: 'CARD', amount: '50000', status: 'VOIDED' },
    { id: 1, payment_number: 'PAY000001', folio_id: 3, payment_type: 'PAYMENT', payment_method: 'CASH', amount: '100000', status: 'POSTED' },
  ],
  totals: [{ payment_method: 'CASH', paid: '100000', refunded: '0', net: '100000' }],
}

function mountView(permissions = ['folio.read'], get?: typeof GET) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  GET = get ?? vi.fn().mockResolvedValue({ data: page })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(CashierView, { global: { plugins: [pinia, router] } })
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

describe('CashierView', () => {
  beforeEach(() => {
    openPdf = vi.fn().mockResolvedValue(undefined)
    GET = vi.fn()
  })

  it('shows the business date payments and the totals per method', async () => {
    const w = mountView()
    await flushPromises()
    expect(GET.mock.calls[0]?.[1]).toMatchObject({ params: { path: { propertyId: 7 }, query: { business_date: '2026-09-30' } } })
    expect(w.get('[data-testid=total-CASH]').text()).toContain('100,000')
    expect(w.get('[data-testid=payment-PAY000002]').classes()).toContain('struck') // voided
    expect(w.get('[data-testid=payment-PAY000001]').text()).toContain('Posted')
  })

  it('names the method of a complimentary POS bill in words, in the list and in its total (KD-25)', async () => {
    const comp = {
      data: [{ id: 3, payment_number: 'PAY000003', folio_id: 4, payment_type: 'PAYMENT', payment_method: 'COMP', amount: '75000', status: 'POSTED' }],
      totals: [{ payment_method: 'COMP', paid: '75000', refunded: '0', net: '75000' }],
    }
    for (const [lang, word] of [['en', 'Complimentary'], ['id', 'Komplimen']] as const) {
      setLocale(lang)
      const w = mountView(undefined, vi.fn().mockResolvedValue({ data: comp }))
      await flushPromises()
      expect(w.get('[data-testid=payment-PAY000003]').text()).toContain(word)
      expect(w.get('[data-testid=total-COMP]').text()).toContain(word)
      expect(w.text()).not.toContain('cashier.COMP')
      w.unmount()
    }
    setLocale('en')
  })

  it('filters by date and method', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('input[name=business_date]').setValue('2026-09-29')
    await w.get('select[name=method]').setValue('CARD')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.at(-1)?.[1]).toMatchObject({ params: { query: { business_date: '2026-09-29', method: 'CARD' } } })
  })

  it('needs folio.read', async () => {
    const w = mountView(['guest.read'])
    await flushPromises()
    expect(w.find('[data-testid=no-access]').exists()).toBe(true)
    expect(GET).not.toHaveBeenCalled()
  })

  it('prints the receipt of a payment, for roles that can read reservations', async () => {
    const w = mountView(['folio.read', 'reservation.read'])
    await flushPromises()
    const button = w.get('[data-testid^=receipt-]')
    await button.trigger('click')
    expect(openPdf.mock.calls[0]?.[0]).toMatch(/^\/api\/v1\/properties\/7\/payments\/\d+\/receipt\.pdf$/)
    const plain = mountView()
    await flushPromises()
    expect(plain.find('[data-testid^=receipt-]').exists()).toBe(false)
  })

  it('shows each method as a figure with what was paid and refunded', async () => {
    const w = mountView()
    GET.mockResolvedValue({ data: { ...page, totals: [{ payment_method: 'CASH', paid: '100000', refunded: '20000', net: '80000' }, { payment_method: 'BANK_TRANSFER', paid: '500000', refunded: '0', net: '500000' }] } })
    await flushPromises()
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    const cash = w.get('[data-testid=total-CASH]').text()
    expect(cash).toContain('Cash')
    expect(cash).toContain('80,000')
    expect(cash).toContain('Paid 100,000 · Refunded 20,000')
    expect(w.get('[data-testid=total-BANK_TRANSFER]').text()).toContain('Bank transfer')
  })

  it('marks a refund and strikes a voided payment', async () => {
    const w = mountView()
    GET.mockResolvedValue({ data: { data: [{ id: 5, payment_number: 'PAY000005', folio_id: 3, payment_type: 'REFUND', payment_method: 'CASH', amount: '30000', status: 'POSTED' }, ...page.data], totals: [] } })
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid=payment-PAY000005]').text()).toContain('Refund')
    expect(w.get('[data-testid=payment-PAY000005]').classes()).not.toContain('struck')
    expect(w.get('[data-testid=payment-PAY000002]').classes()).toContain('line-through')
    expect(w.get('[data-testid=payment-PAY000002]').text()).toContain('Voided')
  })

  describe('the order, which the server keeps', () => {
    const routerOf = (w: ReturnType<typeof mountView>) => (w.vm as unknown as { $router: ReturnType<typeof createRouter> }).$router
    const lastQuery = () => (GET.mock.calls.at(-1)?.[1] as { params: { query: Record<string, unknown> } }).params.query
    const more = { ...page, next_cursor: 'c2' }

    it('asks the server for the order of a column, from the first page, keeps the day and its totals, and shows the rows as they come', async () => {
      const get = vi.fn().mockResolvedValue({ data: more })
      const w = mountView(['folio.read'], get)
      await flushPromises()
      expect(w.findAll('[data-testid^=sort-]').map((b) => b.attributes('data-testid'))).toEqual(['sort-payment_number', 'sort-payment_method', 'sort-amount', 'sort-status']) // the type and the folio are not columns of the server
      expect(lastQuery().sort).toBeUndefined() // the server's own order: the newest first
      const numbers = () => w.findAll('tbody tr').map((r) => r.findAll('td')[0]!.text())
      await w.get('[data-testid=sort-amount]').trigger('click')
      await flushPromises()
      expect(routerOf(w).currentRoute.value.query).toMatchObject({ sort: 'amount', order: 'asc' })
      expect(lastQuery()).toMatchObject({ sort: 'amount', order: 'asc', business_date: '2026-09-30' })
      expect(lastQuery().cursor).toBeUndefined()
      expect(numbers()).toEqual(['PAY000002', 'PAY000001']) // not sorted here
      expect(w.findAll('[data-testid=totals]')).toHaveLength(1) // the totals of the day stay
      await w.get('[data-testid=more]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ cursor: 'c2', sort: 'amount', order: 'asc' })
      await w.get('[data-testid=sort-amount]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'amount', order: 'desc' })
      await w.get('[data-testid=sort-amount]').trigger('click')
      await flushPromises()
      expect(lastQuery().sort).toBeUndefined()
    })

    it('reads the order from the address, and Back returns to the order before', async () => {
      const w = mountView()
      await flushPromises()
      const router = routerOf(w)
      await router.push('/cashier?sort=payment_method&order=desc')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'payment_method', order: 'desc' })
      expect(w.get('th:has([data-testid=sort-payment_method])').attributes('aria-sort')).toBe('descending')
      await w.get('[data-testid=sort-status]').trigger('click')
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'status', order: 'asc' })
      router.back()
      await flushPromises()
      expect(lastQuery()).toMatchObject({ sort: 'payment_method', order: 'desc' })
    })

    it('on a phone, the cards have a choice of order', async () => {
      await onAPhone(async () => {
        const w = mountView()
        await flushPromises()
        await w.get('[data-testid=card-sort] select').setValue('amount:desc')
        await flushPromises()
        expect(lastQuery()).toMatchObject({ sort: 'amount', order: 'desc' })
      })
    })
  })

  it('speaks Indonesian', async () => {
    setLocale('id')
    const w = mountView()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Kasir')
    expect(w.get('[data-testid=total-CASH]').text()).toContain('Tunai')
    expect(w.get('[data-testid=payment-PAY000001]').text()).toContain('Terposting')
    setLocale('en')
  })

  it('is a card on a phone, with the receipt as its main action', async () => {
    await onAPhone(async () => {
      const w = mountView(['folio.read', 'reservation.read'])
      await flushPromises()
      expect(w.find('table').exists()).toBe(false)
      const card = w.get('[data-testid=payment-PAY000001]')
      expect(card.text()).toContain('PAY000001')
      expect(card.text()).toContain('Posted')
      await card.get('[data-testid=receipt-PAY000001]').trigger('click')
      expect(openPdf).toHaveBeenCalled()
      w.unmount()
    })
  })

  it('keeps the receipt as a button in the row of the table', async () => {
    const w = mountView(['folio.read', 'reservation.read'])
    await flushPromises()
    expect(w.get('[data-testid=payment-PAY000001] [data-testid=receipt-PAY000001]').text()).toBe('Receipt')
  })

  it('has a short bar on a phone: "Filter" with the number of filters that are on (another day, a method), and them in a sheet', async () => {
    await onAPhone(async () => {
      const w = mountView()
      await flushPromises()
      expect(w.get('[data-testid=open-filters]').text()).toBe('Filter') // the day shown to begin with is not a filter
      expect(w.find('input[name=business_date]').exists()).toBe(false)
      await w.get('[data-testid=open-filters]').trigger('click')
      await flushPromises()
      const sheet = document.body.querySelector('[data-testid=filter-sheet]')!
      const method = sheet.querySelector('select[name=method]') as HTMLSelectElement
      method.value = 'CASH'
      method.dispatchEvent(new Event('change'))
      await flushPromises()
      expect(w.get('[data-testid=filter-count]').text()).toBe('(1)')
      w.unmount()
      document.body.innerHTML = ''
    })
  })

  it('writes every figure of the summary through the money formatter, with "Dikembalikan" for what was refunded', async () => {
    setLocale('id')
    const w = mountView()
    GET.mockResolvedValue({ data: { ...page, totals: [{ payment_method: 'CASH', paid: '1500000', refunded: '250000', net: '1250000' }] } })
    await flushPromises()
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    const cash = w.get('[data-testid=total-CASH]').text()
    expect(cash).toContain('1.250.000')
    expect(cash).toContain('Dibayar 1.500.000 · Dikembalikan 250.000')
    expect(cash).not.toMatch(/\d{7}/) // no figure without its thousands separators
    expect(cash).not.toContain('Direfund')
    setLocale('en')
  })

  it('shows the summary cards at every width: a phone, a laptop and a desktop', async () => {
    for (const width of [390, 1366, 1440]) {
      const wide = window.innerWidth
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      const w = mountView()
      await flushPromises()
      expect(w.find('[data-testid=totals]').exists(), `${width}px`).toBe(true)
      expect(w.get('[data-testid=total-CASH]').text(), `${width}px`).toContain('100,000')
      w.unmount()
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: wide })
    }
  })

  it('keeps the totals of the search that is shown when an older search answers last', async () => {
    let answerFirst: (v: unknown) => void = () => undefined
    const slow = new Promise((resolve) => {
      answerFirst = resolve
    })
    const get = vi.fn().mockReturnValueOnce(slow).mockResolvedValue({ data: page })
    const w = mountView(['folio.read'], get)
    await flushPromises()
    expect(w.find('[data-testid=totals]').exists()).toBe(false) // the first search is still on its way
    await w.get('form[role=search]').trigger('submit') // a second search, which answers first
    await flushPromises()
    expect(w.get('[data-testid=total-CASH]').text()).toContain('100,000')
    answerFirst({ data: { data: [], totals: [] } }) // the older one answers last, without totals
    await flushPromises()
    expect(w.get('[data-testid=total-CASH]').text()).toContain('100,000')
    expect(w.find('[data-testid=payment-PAY000001]').exists()).toBe(true) // and its rows are not shown either
  })

  it('names the folio of a payment by its number, with a link to it, and never as "#id"', async () => {
    const w = mountView()
    GET.mockResolvedValue({ data: { data: [
      { id: 6, payment_number: 'PAY000006', folio_id: 26, folio_number: 'FOL000026', payment_type: 'PAYMENT', payment_method: 'CASH', amount: '1000', status: 'POSTED' },
      { id: 7, payment_number: 'PAY000007', folio_id: 31, payment_type: 'PAYMENT', payment_method: 'CASH', amount: '1000', status: 'POSTED' }, // an answer without the number
    ], totals: [] } })
    await flushPromises()
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    const link = w.get('[data-testid=payment-PAY000006] a[href="/folios/26"]')
    expect(link.text()).toBe('FOL000026')
    expect(w.get('[data-testid=payment-PAY000006]').text()).not.toContain('#26')
    expect(w.get('[data-testid=payment-PAY000007] a[href="/folios/31"]').text()).toBe('#31') // the old way when the API gives no number
  })
})

describe('CashierView, what is seen is what is sent', () => {
  it('does not load while a date is half typed, and says why', async () => {
    const w = mountView()
    await flushPromises()
    const before = GET.mock.calls.length
    await w.get('form[role=search] input[data-slot=date-input-text]').setValue('3/2')
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(GET.mock.calls.length).toBe(before)
    expect(w.text()).toContain('Write as dd/mm/yyyy')
  })
})

describe('CashierView, show more keeps the filter of the page it continues', () => {
  it('asks the next page with the method of the first page, not the edited one; a new filter starts again', async () => {
    const row = (id: number) => ({ id, payment_number: `PAY00000${id}`, folio_id: 3, payment_type: 'PAYMENT', payment_method: 'CASH', amount: '10', status: 'POSTED' })
    const w = mountView(['folio.read'], vi.fn(async (_p: string, o: { params: { query: { cursor?: string } } }) => ({ data: { data: o.params.query.cursor ? [row(2)] : [row(1)], totals: [], next_cursor: o.params.query.cursor ? undefined : 'c2' } })))
    await flushPromises()
    const query = (i: number) => (GET.mock.calls[i]?.[1] as { params: { query: Record<string, unknown> } }).params.query
    expect(query(0)).toMatchObject({ business_date: '2026-09-30', cursor: undefined })
    await w.get('select[name=method]').setValue('CARD') // edited, not applied
    await w.get('[data-testid=more]').trigger('click')
    await flushPromises()
    expect(GET.mock.calls).toHaveLength(2)
    expect(query(1)).toMatchObject({ business_date: '2026-09-30', cursor: 'c2' })
    expect(query(1).method).toBeUndefined()
    expect(w.find('[data-testid=payment-PAY000001]').exists()).toBe(true)
    expect(w.find('[data-testid=payment-PAY000002]').exists()).toBe(true)
    await w.get('form[role=search]').trigger('submit')
    await flushPromises()
    expect(query(2)).toMatchObject({ method: 'CARD', cursor: undefined })
  })
})
