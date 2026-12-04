import { i18n, t } from '@/i18n'
import { formatDate, formatMoney } from '@/utils/format'

/** Why a month of tax or a bank statement cannot be closed yet, as the server sends it beside its sentence: blocker_details, one per sentence of blockers, in the same order. */
export interface CodedBlocker {
  code: string
  params?: Record<string, string>
}

/** How a param of a blocker is shown: a date or an amount of money; any other param is shown as it comes. */
const FORMATS: Record<string, (v: string) => string> = { start: formatDate, folios: formatMoney, books: formatMoney, cleared: formatMoney, closing: formatMoney }

/**
 * The blockers in the language of the page: the text `${prefix}${code}` with its params, or the sentence of the server for a code the page has no text for (or when the server sent no codes).
 * Taxes: internal/taxfiling/model.go Worksheet.block; bank statements: internal/bankrec/model.go Summary.block.
 */
export function blockerTexts(prefix: string, sentences: readonly string[], details: readonly CodedBlocker[] | undefined): string[] {
  return sentences.map((sentence, i) => {
    const d = details?.[i]
    const key = d ? `${prefix}${d.code}` : ''
    if (!key || !i18n.global.te(key)) return sentence
    const params = Object.fromEntries(Object.entries(d?.params ?? {}).map(([k, v]) => [k, (FORMATS[k] ?? String)(v)]))
    return t(key as never, params as never)
  })
}
