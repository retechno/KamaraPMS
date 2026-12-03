import { describe, expect, it } from 'vitest'
import { setLocale } from '@/i18n'
import { ApiError, toApiError } from './problem'

describe('toApiError', () => {
  it('keeps the stable code and details of a problem document', () => {
    const err = toApiError(
      {
        type: 'urn:kamarapms:problem:VALIDATION_FAILED',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'VALIDATION_FAILED',
        detail: 'check the input',
        errors: [{ field: 'arrival_date', code: 'REQUIRED', message: 'arrival date is required' }],
        context: { nights: ['2026-10-01'] },
        request_id: 'abc',
      },
      422,
    )
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('VALIDATION_FAILED')
    expect(err.status).toBe(422)
    expect(err.message).toBe('check the input')
    expect(err.fieldMessage('arrival_date')).toBe('arrival date is required')
    expect(err.fieldMessage('departure_date')).toBeUndefined()
    expect(err.context).toEqual({ nights: ['2026-10-01'] })
    expect(err.requestId).toBe('abc')
    expect(err.retryable).toBe(false)
  })

  it('marks retryable contention errors', () => {
    const err = toApiError(
      { type: 't', title: 'Conflict', status: 409, code: 'RESOURCE_BUSY', retryable: true },
      409,
    )
    expect(err.retryable).toBe(true)
  })

  it('wraps non-problem responses', () => {
    const err = toApiError('<html>bad gateway</html>', 502)
    expect(err.code).toBe('UNEXPECTED_RESPONSE')
    expect(err.status).toBe(502)
  })
})

describe('ApiError in another language', () => {
  it('names what could not be corrected after the day changed: a charge, a payment or a receipt (KD-08)', async () => {
    const late = (subject?: string) => toApiError({ type: 't', title: 'T', status: 409, code: 'CORRECTION_REQUIRES_ADJUSTMENT', detail: 'server', context: { business_date: '2026-10-01', ...(subject ? { subject } : {}) } }, 409)
    try {
      await setLocale('id')
      expect(late('CHARGE').message).toBe('Hanya biaya yang diposting pada tanggal bisnis berjalan yang bisa di-reverse. Koreksi biaya hari sebelumnya dengan penyesuaian.')
      expect(late('PAYMENT').message).toBe('Hanya pembayaran pada tanggal bisnis berjalan yang bisa di-void. Untuk pembayaran hari sebelumnya, pakai refund.')
      expect(late('RECEIPT').message).toBe('Hanya tanda terima pada tanggal bisnis berjalan yang bisa dibatalkan.')
      // without a subject the code keeps its own sentence
      expect(late().message).toBe('Hanya transaksi pada tanggal bisnis berjalan yang bisa dibatalkan.')
    } finally {
      await setLocale('en')
    }
  })

  it('says that a line of the transfer code TRF goes back with Return (context.subject TRANSFER_LINE, internal/folios/transfer.go refuseTransferLine)', async () => {
    const refused = (subject?: string) => toApiError({ type: 't', title: 'T', status: 409, code: 'FOLIO_TRANSFER_INVALID', detail: 'server', context: subject ? { subject } : {} }, 409)
    try {
      await setLocale('id')
      expect(refused('TRANSFER_LINE').message).toBe('Baris transfer saldo (kode TRF) tidak di-reverse atau dipindah: kembalikan dengan Kembalikan (di folio asalnya, Tampilkan yang ditransfer). Beban POS ke kamar ditarik dari bill outletnya.')
      expect(refused().message).toBe('Biaya tidak bisa dipindah ke sana: kedua folio harus terbuka dan satu reservasi, dan hanya biaya yang bisa dipindah.')
    } finally {
      await setLocale('en')
    }
    expect(refused('TRANSFER_LINE').message).toBe('server') // in English the sentence of the server
  })

  const problem = (code: string, detail: string) => toApiError({ type: 't', title: 'T', status: 409, code, detail, errors: [{ field: 'room', code: 'REQUIRED', message: 'room is required' }] }, 409)

  it('keeps the server sentence in English and speaks Indonesian when the language has a text for the code', async () => {
    const err = problem('ROOM_NOT_READY', 'the room is not ready for check-in')
    expect(err.message).toBe('the room is not ready for check-in')
    expect(err.fieldMessage('room')).toBe('room is required')
    try {
      await setLocale('id')
      expect(err.message).toBe('Kamar belum siap untuk check-in.')
      expect(err.serverMessage).toBe('the room is not ready for check-in')
      expect(err.fieldMessage('room')).toBe('Wajib diisi.')
      // a code the language has no text for keeps what the server said
      expect(problem('SOMETHING_NEW', 'something new happened').message).toBe('something new happened')
      expect(problem('NETWORK_ERROR', 'x').message).toBe('Server tidak dapat dijangkau.')
    } finally {
      await setLocale('en')
    }
  })

  it('has Indonesian words for the field errors of a guest identity, a weak password and a room without the kept bed', async () => {
    const fields = toApiError({
      type: 't', title: 'T', status: 422, code: 'VALIDATION_FAILED', detail: 'invalid', errors: [
        { field: 'id_number', code: 'INCOMPLETE', message: 'id_type and id_number go together' },
        { field: 'new_password', code: 'WEAK_PASSWORD', message: 'at least 12 characters' },
        { field: 'room_id', code: 'ROOM_BED_MISMATCH', message: 'the reservation keeps another bed than this room has' },
      ],
    }, 422)
    expect(fields.fieldMessage('new_password')).toBe('at least 12 characters')
    try {
      await setLocale('id')
      expect(fields.fieldMessage('id_number')).toBe('Isi bersama isian pasangannya, atau kosongkan semuanya.')
      expect(fields.fieldMessage('new_password')).toBe('Kata sandi harus 12 sampai 128 karakter.')
      expect(fields.fieldMessage('room_id')).toBe('Reservasi ini mengunci tipe tempat tidur lain dari yang dimiliki kamar ini.')
    } finally {
      await setLocale('en')
    }
  })

  it('has Indonesian words for the field errors of a folio and an outlet lock (internal/folios charges.go, transfer.go, outletlock.go)', async () => {
    const fields = toApiError({
      type: 't', title: 'T', status: 422, code: 'VALIDATION_FAILED', detail: 'invalid', errors: [
        { field: 'stay_id', code: 'ONLY_ON_MASTER', message: 'only on the master folio of a group' },
        { field: 'item_ids', code: 'TOO_MANY_ITEMS', message: 'at most 200 charges in a request' },
        { field: 'outlet_ids', code: 'OUTLET_NOT_FOUND', message: 'no such outlet in this property' },
      ],
    }, 422)
    expect(fields.fieldMessage('item_ids')).toBe('at most 200 charges in a request')
    try {
      await setLocale('id')
      expect(fields.fieldMessage('stay_id')).toBe('Hanya untuk master folio grup.')
      expect(fields.fieldMessage('item_ids')).toBe('Terlalu banyak baris dalam satu permintaan (paling banyak 200): pilih lebih sedikit.')
      expect(fields.fieldMessage('outlet_ids')).toBe('Outlet tidak ada di properti ini.')
    } finally {
      await setLocale('en')
    }
  })
})
