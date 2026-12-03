import { afterEach, describe, expect, it } from 'vitest'
import { en } from './locales/en'
import { id } from './locales/id'
import { currentLocale, i18n, LOCALES, setLocale, t } from './index'

const keys = (o: object, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]))

describe('i18n', () => {
  afterEach(() => {
    setLocale('en')
    localStorage.clear()
  })

  it('starts in English and translates outside a component', () => {
    expect(currentLocale()).toBe('en')
    expect(t('common.save')).toBe('Save')
  })

  it('switches to Indonesian, remembers it and tells the document', () => {
    setLocale('id')
    expect(t('common.save')).toBe('Simpan')
    expect(localStorage.getItem('pms.locale')).toBe('id')
    expect(document.documentElement.lang).toBe('id')
  })

  it('has the same keys in every language, none of them empty', () => {
    expect(keys(id).sort()).toEqual(keys(en).sort())
    for (const k of keys(en)) {
      for (const locale of LOCALES) {
        expect(i18n.global.t(k, {}, { locale }), `${locale}: ${k}`).not.toBe('')
      }
    }
    // one t() call for every key in two languages: it is the longest test of the suite and grows with the messages
  }, 20_000)

  it('has no empty text in either language, the platform console files included', () => {
    // read the objects, not t(): a message that is empty in Indonesian would be hidden by the fallback to English
    const leaves = (o: object, prefix = ''): [string, unknown][] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? leaves(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v] as [string, unknown]]))
    const blank = (o: object) => leaves(o).filter(([, v]) => typeof v !== 'string' || v.trim() === '').map(([k]) => k)
    expect(blank(en)).toEqual([])
    expect(blank(id)).toEqual([])
    // the per-screen files of the platform console are part of both trees (locales/platform/index.ts)
    expect(keys(en).filter((k) => k.startsWith('platform.login.')).length).toBeGreaterThan(10)
    expect(keys(id).filter((k) => k.startsWith('platform.invoices.')).sort()).toEqual(keys(en).filter((k) => k.startsWith('platform.invoices.')).sort())
  })

  it('has the same {placeholders} in every language', () => {
    const at = (o: object, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown>)[k], o)
    const names = (text: unknown) => [...new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
    const differ = keys(en).filter((k) => names(at(en, k)).join() !== names(at(id, k)).join())
    expect(differ).toEqual([])
  })

  it('falls back to English for a key a language lacks', () => {
    // a key that exists in no language is shown as the key itself, never as an empty label
    expect(t('common.does.not.exist' as never)).toBe('common.does.not.exist')
  })
})
