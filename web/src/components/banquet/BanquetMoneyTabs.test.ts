import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { usePropertyStore } from '@/stores/property'
import BanquetCloseDialog from './BanquetCloseDialog.vue'
import BanquetDepositTab from './BanquetDepositTab.vue'
import BanquetFolioTab from './BanquetFolioTab.vue'
import BanquetLinesTab from './BanquetLinesTab.vue'
import BanquetPolicyDialog from './BanquetPolicyDialog.vue'

let GET = vi.fn()
let PUT = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), POST: vi.fn(), PUT: (...a: unknown[]) => PUT(...a), PATCH: vi.fn(), DELETE: vi.fn() } }))

const event = (over: Record<string, unknown> = {}) => ({ id: 20, number: 'BQ-000020', name: 'Lokakarya', status: 'DEFINITE', booking_group_id: null, sessions: [], ...over })
const estimate = (over: Record<string, unknown> = {}) => ({ lines: [], by_code: [], net: '0', service: '0', tax: '0', total: '0', ...over })
const money = (over: Record<string, unknown> = {}) => ({
  posting_mode: 'AUTO', posting_mode_own: false, estimate: estimate(), deposit_received: '0', schedule: [], schedule_total: '0', overdue: false,
  folio: { id: 5, number: 'FOL000005', status: 'OPEN', debit: '0', credit: '0', balance: '0' },
  policy: { base: '', tiers: [], current: null, days_left: 0 }, postings: [], cancelled_fee_item_id: null, groups: [], ...over,
})
const group = { group_id: 3, code: 'GRP1', name: 'Rombongan Maju', folio_id: 9, folio_number: 'FOL000009' }

const mounted: VueWrapper[] = []
async function mountTab(component: unknown, props: Record<string, unknown>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  usePropertyStore().currentId = 7
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }, { path: '/folios/:id', component: { template: '<div />' } }] })
  await router.push('/')
  GET = vi.fn(async () => ({ data: { items: [] } }))
  const w = mount(component as never, { attachTo: document.body, props: props as never, global: { plugins: [pinia, router] } })
  mounted.push(w)
  await flushPromises()
  return w
}
const body = (sel: string) => new DOMWrapper(document.body.querySelector(sel) as Element)
const folioProps = (over: Record<string, unknown> = {}) => ({ propertyId: 7, event: event(), money: money(), businessDate: '2026-10-22', canManage: true, ...over })

afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  setLocale('en')
})

describe('the transfer of the bill of an event to a group', () => {
  it('is open for an event that is not linked when a group has an open master folio, and links it in the dialog', async () => {
    const w = await mountTab(BanquetFolioTab, folioProps({ money: money({ groups: [group] }) }))
    const button = w.get('[data-testid=transfer-open]')
    expect(button.attributes('disabled')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid=transfer-dialog]')).not.toBeNull()
    expect(body('[data-testid=transfer-dialog]').text()).toContain('GRP1 · Rombongan Maju · FOL000009')
    expect(document.body.querySelector('[data-testid=transfer-link-note]')).not.toBeNull()
  })

  it('is off, and says why, when no group has an open master folio and the event is not linked', async () => {
    const w = await mountTab(BanquetFolioTab, folioProps())
    const button = w.get('[data-testid=transfer-open]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('title')).toBe('No group has an open master folio: open the master folio of a group first.')
  })

  it('is off, and says why, for a person who cannot manage the banquet', async () => {
    const w = await mountTab(BanquetFolioTab, folioProps({ canManage: false, money: money({ groups: [group] }) }))
    const button = w.get('[data-testid=transfer-open]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('title')).toBe('You need the permission to manage the banquet to transfer a bill.')
  })

  it('stays open for an event that is already linked even when no other group is listed', async () => {
    const w = await mountTab(BanquetFolioTab, folioProps({ event: event({ booking_group_id: 3 }) }))
    expect(w.get('[data-testid=transfer-open]').attributes('disabled')).toBeUndefined()
  })
})

describe('the estimate of an event', () => {
  it('shows the revenue by the number and the name of the account of the ledger, one row for the codes that share an account', async () => {
    const by_code = [
      { charge_code_id: 1, charge_code: 'BQT_FB', gl_account_code: '4240', gl_account_name: 'Pendapatan F&B banquet', net: '27686441' },
      { charge_code_id: 2, charge_code: 'BQT_EQUIPMENT', gl_account_code: '4410', gl_account_name: 'Sewa ruang rapat', net: '2461017' },
      { charge_code_id: 3, charge_code: 'BQT_ROOM', gl_account_code: '4410', gl_account_name: 'Sewa ruang rapat', net: '3691542' },
    ]
    const w = await mountTab(BanquetLinesTab, { propertyId: 7, event: event({ sessions: [{ id: 1, name: 'Fullday', session_date: '2026-12-01', status: 'ACTIVE', room_name: 'Saraswati A' }] }), lines: { lines: [], estimate: estimate({ by_code, net: '33839000' }) }, money: money(), items: [], packages: [], defaultMode: 'EXCLUSIVE', canManage: true })
    const list = w.get('[data-testid=estimate-by-code]')
    expect(list.findAll('li')).toHaveLength(2)
    expect(list.text()).toContain('4240 Pendapatan F&B banquet')
    expect(list.text()).toContain('4410 Sewa ruang rapat')
    expect(list.text()).not.toContain('BQT_FB')
  })
})

describe('the numbers and the codes of the money tabs', () => {
  const tier = (id: number, from: number, to: number | null, percent: string) => ({ id, days_from: from, days_to: to, percent, action: 'FEE' })

  it('writes the percents of the schedule and of the policy in the language of the page, without the zeros that say nothing', async () => {
    await setLocale('id')
    const m = money({ estimate: estimate({ total: '10000000', net: '8000000' }), schedule: [{ seq: 1, label: 'DP', due_date: '2026-11-01', percent: '30.00', amount: '3000000', cumulative: '3000000', status: 'PAID' }, { seq: 2, label: 'Pelunasan', due_date: '2026-11-20', percent: '12.50', amount: '1250000', cumulative: '4250000', status: 'DUE' }],
      policy: { base: 'NET', tiers: [tier(1, 0, 6, '100.00'), tier(2, 7, null, '25.00')], current: null, days_left: 10 } })
    const w = await mountTab(BanquetDepositTab, { propertyId: 7, event: event(), money: m, canManage: true, canConfirm: true })
    expect(w.get('[data-testid=schedule-1]').text()).toContain('30%')
    expect(w.get('[data-testid=schedule-2]').text()).toContain('12,5%')
    expect(w.get('[data-testid=schedule-table]').text()).not.toContain('30.00')
    expect(w.get('[data-testid=tier-percent-1]').text()).toBe('100%')
    expect(w.get('[data-testid=tier-percent-2]').text()).toBe('25%')
  })

  it('names the tier of a cancellation with its percent written for people', async () => {
    await setLocale('id')
    const quote = { policy_defined: true, days_before: 5, base: 'NET', base_amount: '8000000', tier: tier(1, 0, 6, '12.50'), fee: '1000000', deposits_held: '0', applied: '0', refundable: '0' }
    const w = await mountTab(BanquetCloseDialog, { open: false, propertyId: 7, event: event(), as: 'cancel', reasons: [] })
    GET = vi.fn(async () => ({ data: quote }))
    await w.setProps({ open: true } as never)
    await flushPromises()
    expect(body('[data-testid=close-tier]').text()).toBe('Tingkat 12,5%: biaya 1.000.000')
  })

  it('names the charge code of a component of a package, not its code', async () => {
    const line = { id: 5, session_id: 1, line_no: 1, item_id: null, package_id: 2, description: 'Paket rapat', basis: 'PER_PAX', quantity: '1', unit_price: '250000', price_mode: 'EXCLUSIVE', discount_pct: null, discount_amount: null, discount_by: null, discount_approved_by: null, charge_code_id: null, charge_code: null, fb_class: null, pos_product_id: null,
      components: [{ item_id: 8, name: 'Coffee break', charge_code_id: 4, charge_code: 'BQT_FB', qty_per_pax: '2', list_price: '50000', sort_order: 1, fb_class: 'FOOD', pos_product_id: null }] }
    const items = [{ id: 8, code: 'CB', name: 'Coffee break', kind: 'MENU', unit_basis: 'PER_PAX', charge_code_id: 4, charge_code: 'BQT_FB', charge_code_name: 'Makanan banquet', price_mode: 'EXCLUSIVE', list_price: '50000', fb_class: 'FOOD', pos_product_id: null, description: null, is_active: true }]
    const w = await mountTab(BanquetLinesTab, { propertyId: 7, event: event({ sessions: [{ id: 1, name: 'Fullday', session_date: '2026-12-01', status: 'ACTIVE', room_name: 'Saraswati A' }] }), lines: { lines: [line], estimate: estimate() }, money: money(), items, packages: [], defaultMode: 'EXCLUSIVE', canManage: true })
    const text = w.get('[data-testid=line-5]').text()
    expect(text).toContain('Coffee break × 2 · Makanan banquet')
    expect(text).not.toContain('BQT_FB')
  })

  it('shows what the server says about the tiers under them, in the language of the page', async () => {
    await setLocale('id')
    const w = await mountTab(BanquetPolicyDialog, { open: false, propertyId: 7, eventId: 20, policy: { base: 'NET', tiers: [tier(1, 0, 6, '100.00'), tier(2, 5, null, '50.00')], current: null, days_left: 10 } })
    await w.setProps({ open: true } as never)
    await flushPromises()
    PUT = vi.fn(async () => {
      throw new ApiError({ type: 'about:blank', title: 'invalid', status: 422, code: 'VALIDATION_FAILED', errors: [{ field: 'tiers', code: 'TIER_OVERLAP', message: 'two tiers share a day' }] } as never)
    })
    await body('[data-testid=policy-dialog] form').trigger('submit')
    await flushPromises()
    expect(body('[data-testid=tiers-error]').text()).toBe('Dua tingkat mencakup hari yang sama.')
  })
})
