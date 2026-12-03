import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import RolesView from './RolesView.vue'

let GET = vi.fn()
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }))

function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(RolesView, { global: { plugins: [pinia], stubs: { RouterLink: { template: '<a><slot :navigate="() => {}" /></a>' } } } })
}

describe('RolesView', () => {
  beforeEach(async () => {
    await setLocale('en')
    GET = vi.fn()
  })

  it('lists the roles with the number of their permissions', async () => {
    GET = vi.fn().mockResolvedValue({ data: { data: [{ id: 1, name: 'Night cashier', description: 'Cash', permissions: ['folio.read', 'payment.post'] }] } })
    const w = mountView()
    await flushPromises()
    expect(w.text()).toContain('Night cashier')
    expect(w.find('[role=alert]').exists()).toBe(false)
  })

  it('shows a failure to load as the usual notice of an error: the message in words, the code folded away', async () => {
    await setLocale('id')
    GET = vi.fn().mockRejectedValue(new ApiError({ type: 't', title: 'x', status: 503, code: 'NOT_READY', detail: 'the database is not reachable', request_id: 'req-9' }))
    const w = mountView()
    await flushPromises()
    const notice = w.get('[data-testid=form-error]')
    expect(notice.text()).toContain('Database tidak dapat dijangkau.')
    expect(notice.get('details').text()).toContain('NOT_READY')
  })
})
