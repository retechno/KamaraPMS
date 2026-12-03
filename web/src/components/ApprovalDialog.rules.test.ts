import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError } from '@/api/problem'
import type { ApprovalKind } from '@/api/types'
import { useApprovalRulesStore } from '@/stores/approvalRules'
import { useAuthStore } from '@/stores/auth'
import ApprovalDialog from './ApprovalDialog.vue'

// The dialog says the rule of the property for the correction (docs/architecture/32-distinct-approver.md): nothing for FREE, someone else for DISTINCT, and for DISTINCT_ABOVE it depends on the amount.
const $ = (sel: string) => new DOMWrapper(document.body.querySelector(sel) as Element)
const exists = (sel: string) => document.body.querySelector(sel) !== null

type R = { rule: 'FREE' | 'DISTINCT' | 'DISTINCT_ABOVE'; threshold?: string }
async function mountDialog(rule: R | null, props: Record<string, unknown> = {}, admin = false) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, email: 'clerk@hotel.com', is_tenant_admin: admin }, properties: [] } as never
  if (rule) useApprovalRulesStore().rules = [{ kind: 'REFUND' as ApprovalKind, rule: rule.rule, threshold: rule.threshold ?? null }]
  const w = mount(ApprovalDialog, { props: { title: 'Approve refund', kind: 'REFUND', ...props }, global: { plugins: [pinia] }, attachTo: document.body })
  await flushPromises()
  return w
}
const emailValue = () => ($('input[name=approval_email]').element as HTMLInputElement).value

describe('ApprovalDialog and the rule of the property', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('says nothing for a kind that is free, and keeps the email of the person', async () => {
    await mountDialog({ rule: 'FREE' }, { amount: '100' })
    expect(exists('[data-testid=approval-rule]')).toBe(false)
    expect(emailValue()).toBe('clerk@hotel.com')
  })

  it('says nothing when the kind is not named (a screen that does not know it)', async () => {
    await mountDialog({ rule: 'DISTINCT' }, { kind: undefined })
    expect(exists('[data-testid=approval-rule]')).toBe(false)
    expect(emailValue()).toBe('clerk@hotel.com')
  })

  it('DISTINCT: someone else, and the email is left empty', async () => {
    await mountDialog({ rule: 'DISTINCT' }, { amount: '100' })
    expect($('[data-testid=approval-rule]').attributes('data-rule')).toBe('distinct')
    expect($('[data-testid=approval-rule]').text()).toContain('someone other than you')
    expect(emailValue()).toBe('')
  })

  it('DISTINCT_ABOVE: above the limit someone else, at or under it their own', async () => {
    await mountDialog({ rule: 'DISTINCT_ABOVE', threshold: '500000' }, { amount: '500001' })
    expect($('[data-testid=approval-rule]').attributes('data-rule')).toBe('above')
    expect($('[data-testid=approval-rule]').text()).toContain('Above 500,000')
    expect(emailValue()).toBe('')
    document.body.innerHTML = ''
    await mountDialog({ rule: 'DISTINCT_ABOVE', threshold: '500000' }, { amount: '500000' })
    expect($('[data-testid=approval-rule]').attributes('data-rule')).toBe('within')
    expect($('[data-testid=approval-rule]').text()).toContain('Up to 500,000 you may approve it yourself')
    expect(emailValue()).toBe('clerk@hotel.com')
  })

  it('DISTINCT_ABOVE without the amount: the limit is said and the email stays', async () => {
    await mountDialog({ rule: 'DISTINCT_ABOVE', threshold: '500000' })
    expect($('[data-testid=approval-rule]').attributes('data-rule')).toBe('limit')
    expect(emailValue()).toBe('clerk@hotel.com')
  })

  it('a tenant administrator keeps their email and is told it is recorded', async () => {
    await mountDialog({ rule: 'DISTINCT' }, { amount: '100' }, true)
    expect($('[data-testid=approval-rule]').text()).toContain('As an administrator you may approve your own')
    expect(emailValue()).toBe('clerk@hotel.com')
    document.body.innerHTML = ''
    await mountDialog({ rule: 'DISTINCT_ABOVE', threshold: '1000' }, { amount: '1001' }, true)
    expect($('[data-testid=approval-rule]').text()).toContain('Above 1,000')
    expect($('[data-testid=approval-rule]').text()).toContain('administrator')
  })

  it('a refusal of the rule names the limit from the context', async () => {
    const error = new ApiError({ type: 't', title: 'Forbidden', status: 403, code: 'APPROVAL_SAME_USER', detail: 'the rule asks for another approver', context: { threshold: '500000', amount: '600000' } } as never)
    await mountDialog({ rule: 'DISTINCT_ABOVE', threshold: '500000' }, { amount: '600000', error })
    expect($('[data-testid=approval-same-user]').text()).toContain('Above 500,000')
  })

  it('does not wipe the email the person has typed when the rule arrives', async () => {
    const w = await mountDialog(null, { amount: '100' })
    await $('input[name=approval_email]').setValue('manager@hotel.com')
    useApprovalRulesStore().rules = [{ kind: 'REFUND' as ApprovalKind, rule: 'DISTINCT', threshold: null }]
    await flushPromises()
    expect(emailValue()).toBe('manager@hotel.com')
    w.unmount()
  })
})

// Owner decision #5 (docs/user-guide/_laporan.md §5.3): the fields of the approver are hidden when the rule in force for the kind and the amount needs no approver, the same as internal/iam/approval.go
// Verify: only a use case whose actor approves their own (ApprovalRequest.Own) skips the credentials, and only while the rule does not ask for someone else (asksForSomeoneElse). Each kind the screens
// open the dialog for is listed with the `own` its screen passes when the person holds every permission: the asset reversal and the POS void, complimentary and reopening are Own on the server; the
// other kinds always verify credentials (Own false), or their screens open the dialog only when the person lacks the approver permission or after the server asked for an approver.
const screenKinds: [ApprovalKind, boolean][] = [
  ['FOLIO_ADJUSTMENT', false], ['FOLIO_REVERSAL', false], ['REFUND', false], ['FOLIO_TRANSFER', false], ['STAY_RATE', false], ['RATE_OVERRIDE', false], ['SALES_RESTRICTION', false],
  ['FREE_ROOM', false], ['CITY_LEDGER_CREDIT', false], ['CITY_LEDGER_VOID', false], ['JOURNAL', false], ['FISCAL_YEAR', false], ['BANK', false], ['BANK_SETTLEMENT_VOID', false],
  ['BUDGET', false], ['PAYABLES', false], ['TAX_DOCUMENT', false], ['TAX_SETTINGS', false], ['SHIFT_VARIANCE', false], ['POS_VOID', true], ['POS_DISCOUNT', false], ['POS_COMP', true],
  ['POS_REOPEN', true], ['ROOM_CHARGE_RETURN_CLOSED', false], ['BANQUET_DISCOUNT', false], ['ASSET_DISPOSAL', true],
]

async function mountKind(kind: ApprovalKind, own: boolean, rule: R, amount?: string, error?: ApiError) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().me = { user: { id: 5, email: 'clerk@hotel.com', is_tenant_admin: false }, properties: [] } as never
  useApprovalRulesStore().rules = [{ kind, rule: rule.rule, threshold: rule.threshold ?? null }]
  const w = mount(ApprovalDialog, { props: { title: 'Approve', kind, amount, own, error }, global: { plugins: [pinia] }, attachTo: document.body })
  await flushPromises()
  return w
}
const fieldsShown = () => exists('input[name=approval_email]') && exists('input[name=approval_password]')

describe('ApprovalDialog hides the approver fields when the rule needs no approver', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it.each(screenKinds)('%s (own: %s)', async (kind, own) => {
    const w = await mountKind(kind, own, { rule: 'FREE' }, '100')
    expect(fieldsShown()).toBe(!own)
    if (own) {
      expect($('[data-testid=approval-dialog]').text()).toContain('no approver email or password is needed')
      expect(($('[data-testid=approval-submit]').element as HTMLButtonElement).disabled).toBe(false)
      await $('form').trigger('submit')
      expect(w.emitted('approveOwn')).toHaveLength(1)
      expect(w.emitted('approve')).toBeUndefined()
    }
    w.unmount()
    document.body.innerHTML = ''
    await mountKind(kind, own, { rule: 'DISTINCT' }, '100')
    expect(fieldsShown()).toBe(true) // someone else always types their credentials
    document.body.innerHTML = ''
    if (own) {
      await mountKind(kind, own, { rule: 'DISTINCT_ABOVE', threshold: '500' }, '500')
      expect(fieldsShown()).toBe(false) // equal to the limit is the person's own
      document.body.innerHTML = ''
      await mountKind(kind, own, { rule: 'DISTINCT_ABOVE', threshold: '500' }, '500.001')
      expect(fieldsShown()).toBe(true)
      document.body.innerHTML = ''
      await mountKind(kind, own, { rule: 'DISTINCT_ABOVE', threshold: '500' })
      expect(fieldsShown()).toBe(true) // the amount is not known: the limit may be passed
    }
  })

  it('shows the fields while the rule of the kind is not known', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().me = { user: { id: 5, email: 'clerk@hotel.com', is_tenant_admin: false }, properties: [] } as never
    mount(ApprovalDialog, { props: { title: 'Approve', kind: 'ASSET_DISPOSAL', amount: '100', own: true }, global: { plugins: [pinia] }, attachTo: document.body })
    await flushPromises()
    expect(fieldsShown()).toBe(true)
  })

  it('falls back to the fields with a short line when the server still asks for an approver, and sends the credentials then', async () => {
    const w = await mountKind('ASSET_DISPOSAL', true, { rule: 'FREE' }, '100')
    expect(fieldsShown()).toBe(false)
    await $('form').trigger('submit')
    expect(w.emitted('approveOwn')).toHaveLength(1)
    const error = new ApiError({ type: 't', title: 'Unprocessable', status: 422, code: 'APPROVAL_REQUIRED', detail: 'this change needs an approval' })
    await w.setProps({ error })
    await flushPromises()
    expect(fieldsShown()).toBe(true)
    expect($('[data-testid=approval-refused]').text()).toContain('The server now asks for an approver')
    expect(exists('[data-testid=approval-error]')).toBe(false) // the line says it; the raw refusal is not repeated
    await $('input[name=approval_email]').setValue('manager@hotel.com')
    await $('input[name=approval_password]').setValue('secret pass')
    await $('form').trigger('submit')
    expect(w.emitted('approve')).toEqual([[{ email: 'manager@hotel.com', password: 'secret pass' }]])
  })
})
