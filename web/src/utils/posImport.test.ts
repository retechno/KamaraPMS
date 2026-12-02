import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { importFileText, importRowText } from './posImport'

// The rows the server refuses, as internal/pos/importcsv.go writes them.
const row = (field: string, code: string, detail: string) => ({ row: 3, field, code, detail })

describe('the refusals of the CSV import of products', () => {
  beforeEach(async () => {
    await setLocale('en')
  })

  it('says a refused row by its column and its code in Indonesian, with the value the server did not find', async () => {
    await setLocale('id')
    expect(importRowText(row('category', 'NOT_FOUND', 'no such active category: DRINK'))).toBe('Baris 3: Kategori (category) · Tidak ada kategori aktif dengan kode DRINK.')
    expect(importRowText(row('code', 'DUPLICATE', 'the code is on row 2'))).toBe('Baris 3: Kode (code) · Kode yang sama ada di baris 2.')
    expect(importRowText(row('is_sold', 'INVALID_VALUE', 'yes or no'))).toBe('Baris 3: Dijual (is_sold) · Isi yes atau no.')
    // a code of the money check of the price: the sentence of the field error
    expect(importRowText(row('price', 'NEGATIVE', 'must not be negative'))).toBe('Baris 3: Harga (price) · Tidak boleh negatif.')
    // a code nothing knows: the detail of the server rather than nothing
    expect(importRowText(row('price', 'SOMETHING_NEW', 'odd'))).toBe('Baris 3: Harga (price) · odd')
  })

  it('keeps the column names of the file in English', () => {
    expect(importRowText(row('charge_code', 'NOT_FOUND', 'no such charge code a sale may use: SPA'))).toBe('Row 3: charge_code · No active charge code a sale may use with the code SPA.')
  })

  it('says why the whole file was refused, with the column it names', async () => {
    await setLocale('id')
    const refused = (code: string, message: string) => new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'the import is invalid', errors: [{ field: 'csv', code, message }] })
    expect(importFileText(refused('UNKNOWN_COLUMN', 'unknown column: colour'))).toBe('Kolom tidak dikenal: colour.')
    expect(importFileText(refused('MISSING_COLUMN', 'missing column: code'))).toBe('Kolom wajib tidak ada: code.')
    expect(importFileText(refused('TOO_MANY_ROWS', 'at most 2000 rows in one import'))).toBe('Paling banyak 2000 baris dalam sekali impor.')
    expect(importFileText(new ApiError({ type: 't', title: 'Forbidden', status: 403, code: 'PERMISSION_DENIED' }))).toBeUndefined()
  })
})
