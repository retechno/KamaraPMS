import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Popover, PopoverContent, PopoverTrigger } from '.'

// The content is rendered in a portal (a Teleport has no element of its own to take an attribute): what the page gives the PopoverContent
// (a data-testid, an aria-label) goes on the panel itself, and Vue is not told that an attribute had nowhere to go.
describe('PopoverContent', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('puts the attributes it is given on the panel, with its class, and no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const Host = defineComponent(() => () =>
      h(Popover, { open: true }, () => [h(PopoverTrigger, () => 'Open'), h(PopoverContent, { class: 'w-80', 'data-testid': 'bell-content', 'aria-label': 'Notices' }, () => 'Hello')]))
    const wrapper = mount(Host, { attachTo: document.body })
    await new Promise((r) => setTimeout(r, 0))
    const panel = document.body.querySelector('[data-testid="bell-content"]')
    expect(panel, 'the data-testid is on the panel').not.toBeNull()
    expect(panel!.getAttribute('data-slot')).toBe('popover-content')
    expect(panel!.getAttribute('aria-label')).toBe('Notices')
    expect(panel!.className).toContain('w-80')
    expect(panel!.textContent).toContain('Hello')
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('Extraneous non-props attributes'))).toEqual([])
    wrapper.unmount()
    warn.mockRestore()
  })
})
