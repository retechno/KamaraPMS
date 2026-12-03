import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import ApprovalRulesView from './ApprovalRulesView.vue'

let GET = vi.fn()
let PUT = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a), PUT: (...a: unknown[]) => PUT(...a) } }))

const KINDS: [string, boolean, string][] = [
  ['FOLIO_ADJUSTMENT', true, 'correction.approve'], ['FOLIO_REVERSAL', true, 'correction.approve'], ['REFUND', true, 'correction.approve'], ['FOLIO_TRANSFER', true, 'correction.approve'],
  ['STAY_RATE', true, 'correction.approve'], ['RATE_OVERRIDE', true, 'reservation.override_rate_approve'], ['SALES_RESTRICTION', false, 'reservation.restriction_approve'],
  ['FREE_ROOM', true, 'reservation.complimentary_approve'], ['CITY_LEDGER_CREDIT', true, 'correction.approve'], ['CITY_LEDGER_VOID', true, 'correction.approve'], ['JOURNAL', true, 'correction.approve'],
  ['FISCAL_YEAR', false, 'correction.approve'], ['BANK', false, 'correction.approve'], ['BUDGET', false, 'budget.approve'], ['PAYABLES', true, 'correction.approve'],
  ['TAX_DOCUMENT', true, 'correction.approve'], ['TAX_SETTINGS', false, 'correction.approve'], ['SHIFT_VARIANCE', true, 'cashier.shift_approve'],
]
// approvers: BUDGET has one, SHIFT_VARIANCE nobody besides the administrators, the others three.
const approversOf = (k: string): number => (k === 'BUDGET' ? 1 : k === 'SHIFT_VARIANCE' ? 0 : 3)
function rules(over: Record<string, { rule: string; threshold: string | null }> = {}) {
  return KINDS.map(([kind, has_amount, permission]) => ({ kind, rule: over[kind]?.rule ?? 'FREE', threshold: over[kind]?.threshold ?? null, has_amount, permission, approvers: approversOf(kind), updated_at: null }))
}

function mountView(permissions = ['property.manage'], list = rules()) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, is_tenant_admin: false }, properties: [{ id: 7, code: 'BALI', name: 'Bali', permissions }] } as never
  const property = usePropertyStore()
  property.currentId = 7
  property.current = { id: 7, currency_decimals: 0 } as never
  GET = vi.fn().mockResolvedValue({ data: { data: list } })
  PUT = vi.fn().mockResolvedValue({ data: { data: list } })
  return mount(ApprovalRulesView, { global: { plugins: [pinia] } })
}

describe('ApprovalRulesView', () => {
  beforeEach(async () => {
    await setLocale('en')
    GET = vi.fn()
    PUT = vi.fn()
  })

  it('lists every kind with its rule, FREE by default', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.findAll('[data-testid^=rule-]').filter((e) => /^rule-[A-Z_]+$/.test(e.attributes('data-testid') ?? '')).length).toBe(18)
    expect((w.get('select[name=rule_REFUND]').element as HTMLSelectElement).value).toBe('FREE')
    expect(w.find('input[name=limit_REFUND]').exists()).toBe(false) // a limit only with the rule above a limit
    expect(w.get('[data-testid=save]').attributes('disabled')).toBeDefined() // nothing changed yet
  })

  it('offers "someone else above a limit" only to a kind that has an amount', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('select[name=rule_REFUND]').findAll('option').map((o) => o.attributes('value'))).toEqual(['FREE', 'DISTINCT', 'DISTINCT_ABOVE'])
    expect(w.get('select[name=rule_BANK]').findAll('option').map((o) => o.attributes('value'))).toEqual(['FREE', 'DISTINCT'])
    expect(w.get('[data-testid=rule-BANK]').text()).toContain('No amount')
  })

  it('saves only the kinds that were changed, a limit with the rule above a limit', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('select[name=rule_REFUND]').setValue('DISTINCT_ABOVE')
    await w.get('input[name=limit_REFUND]').setValue('500000')
    await w.get('select[name=rule_BANK]').setValue('DISTINCT')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(PUT).toHaveBeenCalledWith('/api/v1/properties/{propertyId}/approval-rules', {
      params: { path: { propertyId: 7 } },
      body: { rules: [{ kind: 'REFUND', rule: 'DISTINCT_ABOVE', threshold: '500000' }, { kind: 'BANK', rule: 'DISTINCT', threshold: null }] },
    })
    expect(w.get('[data-testid=notice]').text()).toContain('saved')
  })

  it('asks for the limit before it sends', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('select[name=rule_REFUND]').setValue('DISTINCT_ABOVE')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(PUT).not.toHaveBeenCalled()
    expect(w.get('[data-testid=rule-REFUND]').text()).toContain('Give the limit')
  })

  it('warns when fewer than two people besides the administrators can approve a kind that asks for someone else', async () => {
    const w = mountView(['property.manage'], rules({ BUDGET: { rule: 'DISTINCT', threshold: null }, SHIFT_VARIANCE: { rule: 'DISTINCT_ABOVE', threshold: '5000' }, REFUND: { rule: 'DISTINCT', threshold: null } }))
    await flushPromises()
    expect(w.get('[data-testid=warning-BUDGET]').text()).toContain('Only one person can approve this')
    expect(w.get('[data-testid=warning-SHIFT_VARIANCE]').text()).toContain('Nobody besides the administrators')
    expect(w.find('[data-testid=warning-REFUND]').exists()).toBe(false) // three can
    expect(w.find('[data-testid=warning-BANK]').exists()).toBe(false) // a free kind needs no warning
    // the warning follows the choice, before it is saved
    await w.get('select[name=rule_BUDGET]').setValue('FREE')
    expect(w.find('[data-testid=warning-BUDGET]').exists()).toBe(false)
  })

  it('is read-only without property.manage', async () => {
    const w = mountView(['reservation.read'])
    await flushPromises()
    expect(w.find('[data-testid=read-only]').exists()).toBe(true)
    expect(w.find('[data-testid=save]').exists()).toBe(false)
    // the table (with who can approve each kind) is for property.manage: it is not even asked for
    expect(GET).not.toHaveBeenCalled()
    expect(w.find('select[name=rule_REFUND]').exists()).toBe(false)
  })

  it('names the permission of the approver in words, not as a code', async () => {
    const w = mountView()
    await flushPromises()
    const text = w.get('[data-testid=permission-REFUND]').text()
    expect(text).toContain('The approver needs the permission')
    expect(text).toContain('Approve corrections')
    expect(text).not.toContain('correction.approve')
  })

  it('names the permission of every approver in words, the banquet and the asset ones too', async () => {
    await setLocale('id')
    const list = [...rules(), { kind: 'BANQUET_DISCOUNT', rule: 'FREE', threshold: null, has_amount: true, permission: 'banquet.confirm', approvers: 3, updated_at: null }, { kind: 'ASSET_DISPOSAL', rule: 'FREE', threshold: null, has_amount: true, permission: 'asset.dispose', approvers: 3, updated_at: null }, { kind: 'INV_COUNT', rule: 'FREE', threshold: null, has_amount: true, permission: 'inventory.approve', approvers: 3, updated_at: null }]
    const w = mountView(['property.manage'], list)
    await flushPromises()
    expect(w.get('[data-testid=permission-BANQUET_DISCOUNT]').text()).toContain('Mengonfirmasi acara (Definit)')
    expect(w.get('[data-testid=permission-ASSET_DISPOSAL]').text()).toContain('Menjual atau menghapus aset')
    expect(w.get('[data-testid=permission-INV_COUNT]').text()).toContain('Menyetujui selisih tagihan pemasok')
    for (const code of ['banquet.confirm', 'asset.dispose', 'inventory.approve']) expect(w.text()).not.toContain(code)
  })

  it('shows a refused rule under its own row: the place in the list sent names the kind', async () => {
    await setLocale('id')
    const w = mountView()
    await flushPromises()
    PUT = vi.fn().mockRejectedValue(new ApiError({ type: 't', title: 'T', status: 422, code: 'VALIDATION_FAILED', detail: 'invalid', errors: [
      { field: 'rules[1].threshold', code: 'INVALID_AMOUNT', message: 'a limit of zero or more' },
      { field: 'rules[0].rule', code: 'INVALID_VALUE', message: 'FREE, DISTINCT or DISTINCT_ABOVE' },
    ] }))
    await w.get('select[name=rule_BANK]').setValue('DISTINCT') // sent first
    await w.get('select[name=rule_REFUND]').setValue('DISTINCT_ABOVE')
    await w.get('input[name=limit_REFUND]').setValue('5')
    await w.get('form').trigger('submit')
    await flushPromises()
    // the body lists the rows in their order on the page: REFUND (index 0), then BANK (index 1)
    expect(w.get('[data-testid=rule-error-REFUND]').text()).toBe('Nilai tidak valid.')
    expect(w.get('[data-testid=limit-error-BANK]').text()).toBe('Jumlah tidak valid.')
    expect(w.find('[data-testid=rule-error-BANK]').exists()).toBe(false)
  })

  it('names the permission of the read-only note in words', async () => {
    const w = mountView(['reservation.read'])
    await flushPromises()
    expect(w.get('[data-testid=read-only]').text()).toContain('Edit property settings')
    expect(w.get('[data-testid=read-only]').text()).not.toContain('property.manage')
  })

  it('speaks Indonesian', async () => {
    await setLocale('id')
    const w = mountView(['property.manage'], rules({ BUDGET: { rule: 'DISTINCT', threshold: null } }))
    await flushPromises()
    expect(w.text()).toContain('Aturan persetujuan')
    expect(w.get('[data-testid=rule-REFUND]').text()).toContain('Pengembalian dana')
    expect(w.get('[data-testid=warning-BUDGET]').text()).toContain('Hanya satu orang')
  })
})
