import { expect, type Locator, type Page } from 'playwright/test'
import { displayDate } from './factories'

type Scope = Page | Locator

/** The page of a scope. A locator given to `filter({ has })` is matched inside the element it filters, so it must start from the page, not from the scope (a scope-rooted one never matches). */
const pageOf = (scope: Scope): Page => ('page' in scope ? scope.page() : scope)

/** Types a date into a DateInput (components/ui/date-input): the text field takes dd/mm/yyyy; the hidden native field holds the `name`. */
export async function setDate(scope: Scope, name: string, iso: string): Promise<void> {
  const field = scope.locator('[data-slot=date-input]').filter({ has: pageOf(scope).locator(`input[name="${name}"]`) }).locator('[data-slot=date-input-text]')
  await field.fill(displayDate(iso))
  await field.blur()
}

/** Chooses an option of a Combobox (components/ui/combobox) by its label (or a part of it). The combobox mirrors its value in a hidden <select name>. */
export async function pickCombo(scope: Scope, name: string, label: string | RegExp): Promise<void> {
  const box = scope.locator('[data-slot=combobox]').filter({ has: pageOf(scope).locator(`select[name="${name}"]`) })
  const input = box.locator('input').first()
  await input.click()
  if (typeof label === 'string') await input.fill(label)
  await pageOf(scope).locator('[data-slot=combobox-content] [role=option]').filter({ hasText: label }).first().click()
}

/** Sets a room type <select name> by its id and, when that changes it, waits for the page to load the rooms of the type (GET availability/rooms). */
export async function chooseRoomType(scope: Scope, name: string, typeId: number): Promise<void> {
  const select = scope.locator(`select[name="${name}"]`)
  await expect(select.locator(`option[value="${typeId}"]`)).toBeAttached()
  if ((await select.inputValue()) === String(typeId)) return
  const loaded = pageOf(scope).waitForResponse((r) => r.url().includes('/availability/rooms') && r.url().includes(`room_type_id=${typeId}`))
  await select.selectOption(String(typeId))
  await loaded
}

/**
 * Chooses the first room a room Combobox offers READY (its label has no "not ready" tag) and returns its label ("204 · Bersih · Queen").
 * Parallel tests take rooms too, so a room picked beforehand may be gone from the list, and a room offered unready is refused without
 * the override (ROOM_NOT_READY): pms-seed makes some rooms dirty, such as 103.
 */
export async function pickFirstReadyRoom(scope: Scope, name: string, notReadyTag: string): Promise<string> {
  const tag = notReadyTag.trim()
  const options = scope.locator(`select[name="${name}"] option:not([value="0"]):not([disabled])`)
  let label = ''
  await expect.poll(async () => (label = (await options.allTextContents()).map((l) => l.trim()).find((l) => !l.includes(tag)) ?? ''),
    { message: `a ready room is offered in ${name}` }).not.toBe('')
  await pickCombo(scope, name, label)
  return label
}

/**
 * Chooses a given room in a room Combobox and returns its label ("204 · Bersih · Queen"): a room the test took from the worker's share
 * (Factories.freeRoom), which no test running at the same time takes, so it is still offered, and offered ready.
 */
export async function pickRoom(scope: Scope, name: string, roomId: number): Promise<string> {
  const option = scope.locator(`select[name="${name}"] option[value="${roomId}"]`)
  await expect(option, `room ${roomId} is offered in ${name}`).toBeAttached()
  const label = ((await option.textContent()) ?? '').trim()
  await pickCombo(scope, name, label)
  await expect(scope.locator(`select[name="${name}"]`)).toHaveValue(String(roomId))
  return label
}

/** Chooses the first real option of a Combobox (skips a placeholder such as "Choose an account", which has the value 0). */
export async function pickFirstCombo(scope: Scope, name: string, skip = 0): Promise<string> {
  const box = scope.locator('[data-slot=combobox]').filter({ has: pageOf(scope).locator(`select[name="${name}"]`) })
  const options = box.locator(`select[name="${name}"] option:not([value="0"]):not([disabled])`)
  await expect(options.nth(skip)).toBeAttached()
  const value = (await options.nth(skip).getAttribute('value')) ?? ''
  const label = (await options.nth(skip).textContent())?.trim() ?? ''
  await pickCombo(scope, name, label)
  return value
}

/** Like pickFirstCombo, but returns the label of the option that was chosen. */
export async function pickFirstLabel(scope: Scope, name: string): Promise<string> {
  const box = scope.locator('[data-slot=combobox]').filter({ has: pageOf(scope).locator(`select[name="${name}"]`) })
  const option = box.locator(`select[name="${name}"] option:not([value="0"]):not([disabled])`).first()
  await expect(option).toBeAttached()
  const label = (await option.textContent())?.trim() ?? ''
  await pickCombo(scope, name, label)
  return label
}

/** Chooses an option of a native <select name> by its visible label (or a part of it). */
export async function pickSelect(scope: Scope, name: string, label: string | RegExp): Promise<void> {
  const select = scope.locator(`select[name="${name}"]`)
  await expect(select.locator('option').filter({ hasText: label }).first()).toBeAttached()
  const value = await select.locator('option').filter({ hasText: label }).first().getAttribute('value')
  await select.selectOption(value ?? { label: String(label) })
}

/** The success toast that a step shows (ToastHost: data-testid toast-success). */
export async function expectSuccessToast(page: Page, text?: string | RegExp): Promise<void> {
  const toast = page.getByTestId('toast-success').last()
  await expect(toast).toBeVisible()
  if (text) await expect(page.getByTestId('toast-success').filter({ hasText: text }).first()).toBeVisible()
}

export async function expectNoErrorToast(page: Page): Promise<void> {
  await expect(page.getByTestId('toast-error')).toHaveCount(0)
}

/** Confirms the dialog of useConfirm (components/app/feedback). */
export async function confirmDialog(page: Page): Promise<void> {
  await page.getByTestId('confirm-dialog').getByTestId('confirm-ok').click()
}

/** A page opened without a 403 or an error notice: the heading is there and no "no access" block. */
export async function expectPageReady(page: Page): Promise<void> {
  await expect(page.locator('main h1, main [data-testid=page-title], [data-testid=page-title]').first()).toBeVisible()
  await expect(page.getByTestId('no-access')).toHaveCount(0)
}

/** The value of a number shown with Indonesian grouping ("1.250.000"), as a number. */
export function idNumber(text: string): number {
  const m = text.replace(/\s/g, '').match(/-?[\d.]+(,\d+)?/)
  return m ? Number(m[0].replace(/\./g, '').replace(',', '.')) : NaN
}
