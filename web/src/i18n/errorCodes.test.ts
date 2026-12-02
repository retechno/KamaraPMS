import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from './locales/en'
import { id } from './locales/id'

/** The Go files of the backend (not the tests): where the error codes are born. */
function goFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...goFiles(path))
    else if (name.endsWith('.go') && !name.endsWith('_test.go')) out.push(path)
  }
  return out
}

const CONSTRUCTOR = /apperr\.(?:New\(\w+\.\w+, |BadRequest\(|Unauthorized\(|Forbidden\(|NotFound\(|Conflict\(|Unavailable\(|Gone\(|Busy\()"([A-Z][A-Z0-9_]+)"/g
const CONSTRAINT_MAP = /\{apperr\.Kind\w+, "([A-Z][A-Z0-9_]+)"/g
// The helpers of a module that pass their first argument to apperr as the code: notFound("PO_NOT_FOUND", "order") in assets, banquet, inventory and pos,
// invalidCode in banquet, sessionError in iam and operator, and the refuse closure of the outlet charge check in folios.
const HELPER = /\b(?:notFound|invalidCode|sessionError|refuse)\("([A-Z][A-Z0-9_]+)"/g
// A code chosen into a variable before apperr gets it (`code := "APPROVAL_SAME_USER"` ... `apperr.New(apperr.KindForbidden, code, ...)`): read only in a
// file that hands such a variable to apperr, since elsewhere a `code` is a stored code (a print job's error, a setup issue) and not an answer.
const CODE_VARIABLE = /\bcode(?:, \w+)? :?= "([A-Z][A-Z0-9_]+)"/g
const PASSES_CODE_VARIABLE = /apperr\.(?:New\(\w+\.\w+, |BadRequest\(|Unauthorized\(|Forbidden\(|NotFound\(|Conflict\(|Unavailable\(|Gone\(|Busy\()code,/

describe('error codes', () => {
  it('every code the backend can answer with has a text in both languages', () => {
    const root = resolve(__dirname, '../../../internal')
    const codes = new Set<string>()
    for (const file of goFiles(root)) {
      const text = readFileSync(file, 'utf8')
      for (const re of [CONSTRUCTOR, CONSTRAINT_MAP, HELPER, ...(PASSES_CODE_VARIABLE.test(text) ? [CODE_VARIABLE] : [])]) {
        for (const m of text.matchAll(re)) codes.add(m[1]!)
      }
    }
    expect(codes.size).toBeGreaterThan(100) // the scan found the backend
    const missing = (messages: { errors: Record<string, string> }) => [...codes].filter((c) => !(c in messages.errors)).sort()
    // a new error code needs its sentences in locales/en.ts and locales/id.ts (namespace `errors`)
    expect({ en: missing(en), id: missing(id) }).toEqual({ en: [], id: [] })
    // it reads every Go file of the backend: slow when the whole suite runs at once
  }, 30_000)
})
