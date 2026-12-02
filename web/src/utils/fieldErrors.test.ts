import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/problem'
import { setLocale } from '@/i18n'
import { fieldPathLabel, noticeFieldErrors } from './fieldErrors'

const labels = { lines: (i: number) => `Line ${i + 1}`, amount: 'Amount', buyer: '', name: 'Buyer name', rows: (n: number) => `CSV row ${n}` }
const refusal = (errors: { field: string; code: string; message?: string }[]) =>
  new ApiError({ type: 't', title: 'Invalid', status: 422, code: 'VALIDATION_FAILED', detail: 'invalid', errors } as never)

describe('field errors in the words of the screen', () => {
  it('names a path by the labels of its parts, and leaves out a part it has no word for', () => {
    expect(fieldPathLabel('lines[0].amount', labels)).toBe('Line 1 · Amount')
    expect(fieldPathLabel('rows[3].amount', labels)).toBe('CSV row 3 · Amount')
    expect(fieldPathLabel('buyer.name', labels)).toBe('Buyer name')
    expect(fieldPathLabel('lines[2].unknown', labels)).toBe('Line 3')
    expect(fieldPathLabel('Idempotency-Key', labels)).toBe('')
    expect(fieldPathLabel('lines', labels)).toBe('') // a list named without a place
  })

  it('lists the errors no input shows, with the message of the language of the page and never the path', async () => {
    const e = refusal([
      { field: 'lines[0].amount', code: 'NOT_POSITIVE', message: 'an amount above zero' },
      { field: 'lines[1].description', code: 'TOO_LONG', message: 'at most 300 characters' },
      { field: 'Idempotency-Key', code: 'INVALID_VALUE', message: '1 to 100 characters' },
    ])
    expect(noticeFieldErrors(e, labels, ['lines[].amount'])).toEqual(['Line 2: at most 300 characters', '1 to 100 characters'])
    try {
      await setLocale('id')
      expect(noticeFieldErrors(e, labels)).toEqual(['Line 1 · Amount: Harus lebih dari nol.', 'Line 2: Terlalu panjang.', 'Nilai tidak valid.'])
    } finally {
      await setLocale('en')
    }
    expect(noticeFieldErrors(null, labels)).toEqual([])
    expect(noticeFieldErrors(e, labels, [], 1)).toHaveLength(1)
  })
})
