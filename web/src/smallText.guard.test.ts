import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Text is 12 px at the least. `text-[10px]` and `text-[11px]` were used for chips, table heads and sub-labels; they are 12 px now (`text-[12px]`: the root font is 15 px, so `text-xs` is 11.25 px).
 * The only small text left is the axis of a chart that is `aria-hidden` (read by nobody, it only draws the scale). A new place needs a reason in this list.
 */
const AXES = new Set(['components/app/NightsChart.vue', 'views/dashboard/PerformanceView.vue'])
const root = join(__dirname) // web/src

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path)
    return /\.(vue|ts)$/.test(name) && !name.endsWith('.test.ts') ? [path] : []
  })
}

// One test per file (as PageHeader.slots): a single test that read every source went past the time limit of a test when the whole suite ran beside
// it (docs/user-guide/_laporan.md section 9); a file takes a few milliseconds.
const files = sources(root).map((f) => [relative(root, f).split(sep).join('/'), f] as const)

describe('the smallest text', () => {
  it('reads every source, and every axis of the list is one of them', () => {
    expect(files.length).toBeGreaterThan(100)
    const names = new Set(files.map(([name]) => name))
    expect([...AXES].filter((file) => !names.has(file))).toEqual([])
  })

  it.each(files)('is 12 px in %s, but on the aria-hidden axes of a chart', (name, file) => {
    expect(/text-\[1[01]px\]/.test(readFileSync(file, 'utf8')), AXES.has(name) ? `${name} is an axis of the list and keeps its small text` : `${name} has text below 12 px`).toBe(AXES.has(name))
  })

  it('keeps the small text of the axes aria-hidden', () => {
    const nights = readFileSync(join(root, 'components/app/NightsChart.vue'), 'utf8')
    expect(nights).toMatch(/text-\[10px\][^"]*"\s+aria-hidden="true"/)
    const performance = readFileSync(join(root, 'views/dashboard/PerformanceView.vue'), 'utf8')
    expect(performance).toMatch(/aria-hidden="true">\s*<span class="block h-0.5[^\n]*\n\s*<small class="mt-1 text-\[10px\]/)
  })

  it('makes the badge 12 px', () => {
    expect(readFileSync(join(root, 'components/ui/badge/index.ts'), 'utf8')).toContain('text-[12px] font-medium')
  })
})
