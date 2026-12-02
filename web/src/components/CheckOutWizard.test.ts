import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import CheckOutWizard from './CheckOutWizard.vue'

let POST = vi.fn()
let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { POST: (...a: unknown[]) => POST(...a), GET: (...a: unknown[]) => GET(...a) } }))

const detail = (departure: string, balance = '0') => ({
  stay: { id: 5, stay_number: 'STY000001', arrival_date: '2026-09-30', departure_date: departure, status: 'OPEN', version: 3 },
  folios: [{ id: 8, folio_number: 'FOL000001', status: 'OPEN', balance }],
}) as never

function mountWizard(d: never, permissions = ['payment.post', 'frontdesk.checkout']) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const property = usePropertyStore()
  property.currentId = 7
  property.clock = { business_date: '2026-09-30' } as never
  useAuthStore().me = { properties: [{ id: 7, permissions }], user: { is_tenant_admin: false } } as never
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }] })
  return mount(CheckOutWizard, { props: { detail: d }, global: { plugins: [pinia, router] } })
}

const result = { stay: { id: 5, status: 'CHECKED_OUT' }, posted_room_charges: [{ service_date: '2026-09-30', total: '1100000' }], folios: [{ id: 8, folio_number: 'FOL000001', status: 'CLOSED' }], housekeeping: 'DIRTY' }

describe('CheckOutWizard', () => {
  beforeEach(() => {
    POST = vi.fn().mockResolvedValue({ data: result })
    GET = vi.fn(async (path: string) => {
      if (path.endsWith('/cashier/settings')) return { data: { require_shift_for_cash: false } }
      if (path.endsWith('/check-out/preview')) return { data: null } // no preview: the wizard shows the balances
      return { data: detail('2026-09-30', '0') }
    })
  })

  it('checks out on the departure day with the stay version and an idempotency key', async () => {
    const w = mountWizard(detail('2026-09-30'))
    await flushPromises() // the check-out waits for the preview
    await w.get('[data-testid=checkout-submit]').trigger('click')
    await flushPromises()
    const call = POST.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/properties/{propertyId}/stays/{id}/check-out')
    expect(call?.[1]).toMatchObject({ params: { path: { propertyId: 7, id: 5 } }, body: { version: 3, confirm_early_departure: false } })
    expect(typeof call?.[1].params.header['Idempotency-Key']).toBe('string')
    expect(w.get('[data-testid=checkout-done]').text()).toContain('Dirty') // the status in words, not the code
    expect(w.get('[data-testid=checkout-done]').text()).not.toContain('DIRTY')
    expect(w.emitted('done')).toHaveLength(1)
  })

  it('needs an explicit confirmation for an early departure', async () => {
    const w = mountWizard(detail('2026-10-03'))
    await flushPromises() // no preview here: the booked departure after today is an early departure
    expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
    await w.get('input[name=confirm_early]').setValue(true)
    await w.get('[data-testid=checkout-submit]').trigger('click')
    await flushPromises()
    expect(POST.mock.calls[0]?.[1]).toMatchObject({ body: { version: 3, confirm_early_departure: true } })
  })

  it('points to the folios that still have a balance and keeps the dialog open on a refusal', async () => {
    const company = mountWizard(owing('500000', 'COMPANY'))
    await flushPromises()
    expect(company.get('[data-testid=open-folio-8]').attributes('href')).toBe('/folios/8')
    // the folios are at zero as far as the wizard knows; the server may still refuse (a charge posted meanwhile)
    const w = mountWizard(owing('0'))
    await flushPromises()
    POST.mockRejectedValue(new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'FOLIO_NOT_BALANCED', detail: 'not balanced' }))
    await w.get('[data-testid=checkout-submit]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=checkout-error]').text()).toContain('FOLIO_NOT_BALANCED')
    expect(w.find('[data-testid=checkout-done]').exists()).toBe(false)
    expect(w.emitted('done')).toBeUndefined()
  })
  const owing = (balance: string, type = 'GUEST') => ({
    stay: { id: 5, stay_number: 'STY000001', arrival_date: '2026-09-30', departure_date: '2026-09-30', status: 'OPEN', version: 3 },
    folios: [{ id: 8, folio_number: 'FOL000001', folio_type: type, status: 'OPEN', balance }],
  }) as never
  const paymentCalls = () => POST.mock.calls.filter((c) => String(c[0]).endsWith('/payments'))

  it('takes the payment of a guest folio that owes, then reads the stay again and lets the check-out go on', async () => {
    POST = vi.fn().mockResolvedValue({ data: { id: 1 } })
    const w = mountWizard(owing('250000'))
    expect((w.get('input[name=pay_amount]').element as HTMLInputElement).value).toBe('250000')
    await w.get('select[name=pay_method]').setValue('CARD')
    await w.get('[data-testid=checkout-pay-submit]').trigger('click')
    await flushPromises()
    const call = paymentCalls()[0]
    expect(call?.[0]).toBe('/api/v1/properties/{propertyId}/folios/{id}/payments')
    expect(call?.[1]).toMatchObject({ params: { path: { propertyId: 7, id: 8 } }, body: { amount: '250000', payment_method: 'CARD' } })
    expect(GET).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/stays/{id}', expect.anything())
    expect(w.find('[data-testid=checkout-pay]').exists()).toBe(false)
    expect(w.get('[data-testid=checkout-paid]').classes()).toContain('notice')
  })

  it('warns of a credit when the amount is above the balance, and still posts it', async () => {
    POST = vi.fn().mockResolvedValue({ data: { id: 1 } })
    const w = mountWizard(owing('100000'))
    expect(w.find('[data-testid=overpay-warning]').exists()).toBe(false)
    await w.get('input[name=pay_amount]').setValue('150000')
    expect(w.get('[data-testid=overpay-warning]').text()).toContain('credit')
    await w.get('[data-testid=checkout-pay-submit]').trigger('click')
    await flushPromises()
    expect(paymentCalls()).toHaveLength(1)
  })

  it('tries the same payment again with the same key after the network dropped, but a changed amount is another request', async () => {
    POST = vi.fn().mockRejectedValue(new Error('network'))
    const w = mountWizard(owing('100000'))
    const press = async () => {
      await w.get('[data-testid=checkout-pay-submit]').trigger('click')
      await flushPromises()
    }
    await press()
    expect(w.get('[data-testid=payment-lost]').text()).toBe('Connection lost. The payment may already be recorded. Press Pay again; it will not be recorded twice.')
    expect(w.get('[data-testid=checkout-pay-submit]').attributes('disabled')).toBeUndefined() // pressing again is what the message asks for
    await press()
    const keyOf = (i: number) => paymentCalls()[i]?.[1].params.header['Idempotency-Key']
    expect(keyOf(1)).toBe(keyOf(0))
    await w.get('input[name=pay_amount]').setValue('90000')
    await press()
    expect(keyOf(2)).not.toBe(keyOf(0))
  })

  it('renews the key once the server has answered (a refusal), so the next attempt is a new request', async () => {
    POST = vi.fn().mockRejectedValue(new ApiError({ type: 't', title: 'x', status: 409, code: 'NO_OPEN_SHIFT', detail: 'x' }))
    const w = mountWizard(owing('100000'))
    for (let i = 0; i < 2; i++) {
      await w.get('[data-testid=checkout-pay-submit]').trigger('click')
      await flushPromises()
    }
    expect(w.find('[data-testid=payment-lost]').exists()).toBe(false) // a refusal is an answer: it is shown as the server worded it
    expect(paymentCalls()[1]?.[1].params.header['Idempotency-Key']).not.toBe(paymentCalls()[0]?.[1].params.header['Idempotency-Key'])
  })

  it('keeps the payment and says so when the check-out is refused after it', async () => {
    POST = vi.fn(async (path: string) => {
      if (path.endsWith('/payments')) return { data: { id: 1 } }
      throw new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'STAY_VERSION_CONFLICT', detail: 'moved' })
    })
    GET = vi.fn(async () => ({ data: detail('2026-09-30', '0') }))
    const w = mountWizard(owing('100000'))
    await w.get('[data-testid=checkout-pay-submit]').trigger('click')
    await flushPromises()
    await w.get('[data-testid=checkout-submit]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=checkout-payment-kept]').text()).toContain('stays posted')
    expect(paymentCalls()).toHaveLength(1)
  })

  it('sends a company folio to its folio with a sentence and offers no payment form', () => {
    const w = mountWizard(owing('500000', 'COMPANY'))
    expect(w.find('[data-testid=checkout-pay]').exists()).toBe(false)
    expect(w.get('[data-testid=company-folio-8]').text()).toContain('billed to a company')
  })

  it('tells the guest to be refunded first when the folio is in credit, with no payment form', () => {
    const w = mountWizard(owing('-80000'))
    expect(w.find('[data-testid=checkout-pay]').exists()).toBe(false)
    expect(w.get('[data-testid=refund-first-8]').text()).toContain('Refund')
    expect(w.get('[data-testid=refund-first-8] a').attributes('href')).toBe('/folios/8')
  })

  it('shows no payment form to a role that cannot post payments', () => {
    const w = mountWizard(owing('100000'))
    useAuthStore().me = { properties: [{ id: 7, permissions: ['frontdesk.checkout'] }], user: { is_tenant_admin: false } } as never
    return w.vm.$nextTick().then(() => expect(w.find('[data-testid=checkout-pay]').exists()).toBe(false))
  })
  it('disables the check-out while a guest folio is not at zero, and says why by the button', async () => {
    const w = mountWizard(owing('250000'))
    expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=checkout-due-reason]').text()).toBe('Pay the balance of 250,000 first.')
    const credit = mountWizard(owing('-80000'))
    expect(credit.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
    expect(credit.get('[data-testid=checkout-due-reason]').text()).toBe('Refund the credit of 80,000 first.')
    const zero = mountWizard(owing('0'))
    await flushPromises()
    expect(zero.get('[data-testid=checkout-submit]').attributes('disabled')).toBeUndefined()
    expect(zero.find('[data-testid=checkout-due-reason]').exists()).toBe(false)
  })

  it('disables the check-out while a company folio is not at zero, as the server refuses any open folio with a balance', async () => {
    // folios/stayfolio.go CloseStayFolios: FOLIO_NOT_BALANCED for every OPEN folio of the stay that is not at zero, a company folio included
    const w = mountWizard(owing('500000', 'COMPANY'))
    await flushPromises()
    expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=checkout-due-reason]').text()).toBe('Settle company folio FOL000001 first: it is not at zero.')
    const zero = mountWizard(owing('0', 'COMPANY'))
    await flushPromises()
    expect(zero.get('[data-testid=checkout-submit]').attributes('disabled')).toBeUndefined()
  })

  it('names the folios closed by the check-out with their status in words', async () => {
    const w = mountWizard(detail('2026-09-30'))
    await flushPromises()
    await w.get('[data-testid=checkout-submit]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Folio FOL000001 Closed')
    expect(w.text()).not.toContain('CLOSED')
  })

  it('enables the check-out once the payment has settled the folio', async () => {
    POST = vi.fn().mockResolvedValue({ data: { id: 1 } })
    GET = vi.fn(async () => ({ data: owing('0') }))
    const w = mountWizard(owing('100000'))
    await w.get('[data-testid=checkout-pay-submit]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeUndefined()
  })

  it('forgets the check-out error and the "fix what it said" message after a payment, and tells the page to read the stay again', async () => {
    const both = (guest: string) => ({
      stay: { id: 5, stay_number: 'STY000001', arrival_date: '2026-09-30', departure_date: '2026-09-30', status: 'OPEN', version: 3 },
      folios: [
        { id: 8, folio_number: 'FOL000001', folio_type: 'GUEST', status: 'OPEN', balance: guest },
        { id: 9, folio_number: 'FOL000002', folio_type: 'COMPANY', status: 'OPEN', balance: '0' },
      ],
    }) as never
    POST = vi.fn(async (path: string) => {
      if (path.endsWith('/payments')) return { data: { id: 1 } }
      throw new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'FOLIO_NOT_BALANCED', detail: 'not balanced' })
    })
    GET = vi.fn(async () => ({ data: both('0') }))
    const w = mountWizard(both('0'))
    await flushPromises()
    await w.get('[data-testid=checkout-submit]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=checkout-error]').exists()).toBe(true)
    await w.setProps({ detail: both('100000') }) // the page read the stay again: the guest owes now
    await w.get('[data-testid=checkout-pay-submit]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid=checkout-error]').exists()).toBe(false)
    expect(w.find('[data-testid=checkout-payment-kept]').exists()).toBe(false)
    expect(w.emitted('paid')).toHaveLength(1)
  })

  describe('what the check-out preview of the server says', () => {
    // GET /stays/{id}/check-out/preview: the departure the check-out settles, and per folio balance + room charges = due
    const pv = (o: { balance?: string; rooms?: string; due?: string; early?: boolean; departure?: string } = {}) => ({
      data: {
        business_date: '2026-09-30', departure_date: o.departure ?? '2026-09-30', early_departure: o.early ?? false, room_charges: [],
        folios: [{ folio_id: 8, folio_number: 'FOL000001', folio_type: 'GUEST', balance: o.balance ?? '0', room_charges: o.rooms ?? '0', due: o.due ?? o.balance ?? '0' }],
      },
    })
    const previewCalls = () => GET.mock.calls.filter((c) => String(c[0]).endsWith('/check-out/preview'))
    const serve = (preview: () => unknown, stay: () => unknown) => vi.fn(async (path: string) => {
      if (path.endsWith('/cashier/settings')) return { data: { require_shift_for_cash: false } }
      if (path.endsWith('/check-out/preview')) return preview()
      return { data: stay() }
    })

    it('asks for the room charges the check-out posts on a folio that is at zero today', async () => {
      GET = serve(() => pv({ balance: '0', rooms: '550000', due: '550000' }), () => owing('0'))
      POST = vi.fn().mockResolvedValue({ data: { id: 1 } })
      const w = mountWizard(owing('0'))
      await flushPromises()
      expect(previewCalls()[0]?.[1]).toMatchObject({ params: { path: { propertyId: 7, id: 5 } } })
      expect(w.get('[data-testid=tonight-charge-8]').text()).toContain('550')
      expect((w.get('input[name=pay_amount]').element as HTMLInputElement).value).toBe('550000')
      expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
      expect(w.get('[data-testid=checkout-due-reason]').text()).toContain('550')
      expect(POST.mock.calls.some((c) => String(c[0]).includes('/night-audit/'))).toBe(false) // the night audit's dry run is not read any more
    })

    it('KD-06: an early leaver who arrived before today pays the balance only, and the check-out goes on', async () => {
      // the guest is booked to 3 Oct and leaves on 1 Oct in the daytime: the check-out cuts the stay to today and posts nothing for tonight
      const stay = { ...(owing('605000') as object), stay: { id: 5, stay_number: 'STY000001', arrival_date: '2026-09-29', departure_date: '2026-10-03', status: 'OPEN', version: 3 } }
      GET = serve(() => pv({ balance: '605000', early: true, departure: '2026-10-01' }), () => stay)
      const w = mountWizard(stay as never)
      await flushPromises()
      expect(w.find('[data-testid=tonight-charge-8]').exists()).toBe(false)
      expect((w.get('input[name=pay_amount]').element as HTMLInputElement).value).toBe('605000')
      expect(w.get('[data-testid=step-departure]').text()).toContain('2026') // the stay ends on the date the server says
      GET = serve(() => pv({ balance: '0', early: true, departure: '2026-10-01' }), () => ({ ...stay, folios: [{ id: 8, folio_number: 'FOL000001', folio_type: 'GUEST', status: 'OPEN', balance: '0' }] }))
      POST = vi.fn(async (path: string) => (path.endsWith('/payments') ? { data: { id: 1 } } : { data: result }))
      await w.get('select[name=pay_method]').setValue('CARD')
      await w.get('[data-testid=checkout-pay-submit]').trigger('click')
      await flushPromises()
      await w.get('input[name=confirm_early]').setValue(true)
      expect(w.find('[data-testid=checkout-due-reason]').exists()).toBe(false)
      expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeUndefined()
      await w.get('[data-testid=checkout-submit]').trigger('click')
      await flushPromises()
      expect(POST.mock.calls.find((c) => String(c[0]).endsWith('/check-out'))?.[1]).toMatchObject({ body: { confirm_early_departure: true } })
    })

    it('reads the preview again after a payment and lets the check-out go once the folio is at zero', async () => {
      let balance = '150000'
      GET = serve(() => pv({ balance, rooms: '550000', due: balance === '150000' ? '700000' : '0' }), () => owing(balance))
      POST = vi.fn(async (path: string) => {
        if (path.endsWith('/payments')) { balance = '-550000'; return { data: { id: 1 } } }
        return { data: result }
      })
      const w = mountWizard(owing('150000'))
      await flushPromises()
      expect((w.get('input[name=pay_amount]').element as HTMLInputElement).value).toBe('700000')
      await w.get('select[name=pay_method]').setValue('CARD')
      await w.get('[data-testid=checkout-pay-submit]').trigger('click')
      await flushPromises()
      expect(paymentCalls()[0]?.[1]).toMatchObject({ body: { amount: '700000', payment_method: 'CARD' } })
      expect(previewCalls()).toHaveLength(2) // read again with the stay
      expect(w.find('[data-testid=checkout-pay]').exists()).toBe(false)
      expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeUndefined()
    })

    it('asks every role that may check out, and keeps the balance when the preview fails', async () => {
      GET = serve(() => pv({ balance: '0', rooms: '550000', due: '550000' }), () => owing('0'))
      mountWizard(owing('0'), ['frontdesk.checkout']) // no folio.post_charge, no nightaudit.run: the same amounts
      await flushPromises()
      expect(previewCalls()).toHaveLength(1)

      GET = serve(() => { throw new ApiError({ type: 't', title: 'Conflict', status: 409, code: 'STAY_NOT_OPEN', detail: 'gone' }) }, () => owing('250000'))
      const w = mountWizard(owing('250000'))
      await flushPromises()
      expect((w.get('input[name=pay_amount]').element as HTMLInputElement).value).toBe('250000')
      expect(w.find('[data-testid=tonight-charge-8]').exists()).toBe(false)
    })

    it('a folio in credit after the room charges is refunded first, with the amount the server says', async () => {
      GET = serve(() => pv({ balance: '-700000', rooms: '550000', due: '-150000' }), () => owing('-700000'))
      const w = mountWizard(owing('-700000'))
      await flushPromises()
      expect(w.get('[data-testid=refund-first-8]').text()).toContain('150')
      expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
    })

    it('KD-06: waits for the preview before it asks about an early departure; a night that ends tomorrow is not early', async () => {
      // one night, arrived today, booked to leave tomorrow: the check-out ends the stay on arrival + 1, its booked date.
      // The departure date is after the business date, which the wizard used to read as an early departure until the server answered.
      const stay = { ...(owing('0') as object), stay: { id: 5, stay_number: 'STY000001', arrival_date: '2026-09-30', departure_date: '2026-10-01', status: 'OPEN', version: 3 } }
      let answer: (v: unknown) => void = () => {}
      GET = serve(() => new Promise((r) => { answer = r }), () => stay)
      const w = mountWizard(stay as never)
      await flushPromises()
      expect(w.find('input[name=confirm_early]').exists()).toBe(false) // not asked before the server says
      expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeDefined()
      answer(pv({ balance: '0', early: false, departure: '2026-10-01' }))
      await flushPromises()
      expect(w.find('input[name=confirm_early]').exists()).toBe(false)
      expect(w.get('[data-testid=step-departure]').text()).toContain('matches the business date')
      expect(w.get('[data-testid=checkout-submit]').attributes('disabled')).toBeUndefined()
      await w.get('[data-testid=checkout-submit]').trigger('click')
      await flushPromises()
      expect(POST.mock.calls.find((c) => String(c[0]).endsWith('/check-out'))?.[1]).toMatchObject({ body: { confirm_early_departure: false } })
    })
  })
})
