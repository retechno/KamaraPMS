import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A code of the API (BANK_TRANSFER, ALREADY_POSTED, payment.posted) must not reach the screen as text. These tests read the sources:
 * the words a template writes itself and the messages of the language files may not hold such a code. A code that reaches the screen
 * from data goes through `labelOf` / `statusText` (see src/i18n/labels.ts); that part is covered by the tests of each page.
 */
const SRC = path.resolve(__dirname, '..')
const CODE = /\b[A-Z]{2,}(?:_[A-Z0-9]{2,})+\b/

function vueFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return vueFiles(p)
    return e.name.endsWith('.vue') ? [p] : []
  })
}

/** What a template says in its own words: the text between tags, without the interpolations and the attributes. */
function literalText(template: string): string[] {
  return template
    .replace(/\{\{[\s\S]*?\}\}/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .split(/<(?:[^>"']|"[^"]*"|'[^']*')*>/) // a tag, whose quoted attributes may hold a >, as in an arrow function
    .map((x) => x.trim())
    .filter(Boolean)
}

// Text that is a code on purpose: it is what the person types or compares to, not a label.
const ALLOWED_TEMPLATE_TEXT = new Set<string>([])
// BANK_TRANSFER, or an audit action such as stay.checked_in
const DOTTED = /\b[a-z]+(?:_[a-z]+)*\.[a-z]+(?:_[a-z]+)+\b/

/** The template of a file, "" when it has none. */
const templateOf = (file: string): string => /<template>([\s\S]*)<\/template>\s*(?:<style|$)/.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? ''

// One test per file (as PageHeader.slots): a single test that read every template went past its time limit when the whole suite ran beside it
// (docs/user-guide/_laporan.md section 9); a file takes a few milliseconds.
const files = vueFiles(SRC).map((f) => [path.relative(SRC, f).replaceAll('\\', '/'), f] as const)

describe('no raw codes in what is written for people', () => {
  it('reads every template', () => {
    expect(files.length).toBeGreaterThan(100)
  })

  it.each(files)('has no API code as the literal text of the template of %s', (name, file) => {
    const hits = literalText(templateOf(file)).filter((text) => CODE.test(text) && !ALLOWED_TEMPLATE_TEXT.has(text))
    expect(hits.map((text) => `${name}: ${text}`)).toEqual([])
  })

  it.each(files)('has no API code in a placeholder, title, label or aria-label that the template of %s writes itself', (name, file) => {
    const hits: string[] = []
    for (const [, attr, value] of templateOf(file).matchAll(/(?<![:@\w.-])(placeholder|title|aria-label|alt|label)="([^"]*)"/g)) {
      if (CODE.test(value ?? '') || DOTTED.test(value ?? '')) hits.push(`${name}: ${attr}="${value}"`)
    }
    expect(hits).toEqual([])
  })

  it.each(['en', 'id'])('has no API code in a message of the language file %s, except the ones that name a configuration setting', (lang) => {
    const hits: string[] = []
    const source = fs.readFileSync(path.join(SRC, 'i18n', 'locales', `${lang}.ts`), 'utf8')
    for (const [, key, value] of source.matchAll(/^\s*(\w+): '((?:[^'\\]|\\.)*)',?$/gm)) {
      // a message that names an environment variable (PMS_SMTP_HOST) is for the administrator; the error code tables are keyed by code
      if (CODE.test(key ?? '')) continue
      if (/\bPMS_[A-Z_]+\b/.test(value ?? '')) continue
      if (CODE.test(value ?? '')) hits.push(`${lang}.${key}: ${value}`)
    }
    expect(hits).toEqual([])
  })
})
