import type { ApiError } from '@/api/problem'
import type { PosImportResult } from '@/api/types'
import { t, te } from '@/i18n'

type RowError = PosImportResult['errors'][number]

/**
 * A refused row of the CSV import of products, in the language of the page: "Row 3: Kategori (category) · Tidak ada kategori aktif dengan kode DRINK.". The server names the column and a
 * stable code, and adds an English detail with the value it did not find or the row that has the same code (internal/pos/importcsv.go:118-188); the sentence is built here from the column
 * and the code, the value is taken from the end of the detail. A pair the language has no sentence for falls back to `fieldErrors.<CODE>`, then to the detail of the server.
 */
export function importRowText(e: RowError): string {
  const column = te(`pos.products.csvColumn.${e.field}`) ? t(`pos.products.csvColumn.${e.field}` as never) : e.field
  const detail = e.detail ?? ''
  const issueKey = `pos.products.csvIssue.${e.field}_${e.code}`
  let issue: string
  if (te(issueKey)) {
    // "no such active category: DRINK" names the value after the colon; "the code is on row 4" names the first row
    const value = /: (.*)$/.exec(detail)?.[1] ?? ''
    const first = /row (\d+)$/.exec(detail)?.[1] ?? ''
    issue = t(issueKey as never, { value, first } as never)
  } else if (te(`fieldErrors.${e.code}`)) {
    issue = t(`fieldErrors.${e.code}` as never)
  } else {
    issue = detail || e.code
  }
  return `${t('pos.products.csvRow', { row: e.row })}: ${column} · ${issue}`
}

/** Why the whole file was refused (the field `csv`: empty, unreadable, an unknown or a missing column, too many rows), with the column it names; undefined for another refusal. */
export function importFileText(err: ApiError | null): string | undefined {
  const f = err?.fieldErrors.find((x) => x.field === 'csv')
  if (!f) return undefined
  const key = `pos.products.csvFile.${f.code}`
  if (!te(key)) return err?.fieldMessage('csv')
  // "unknown column: colour", "missing column: code"
  const column = /column: (.*)$/.exec(f.message ?? '')?.[1] ?? ''
  return t(key as never, { column } as never)
}
