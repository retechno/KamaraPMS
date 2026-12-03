import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@/i18n'
import { blockerTexts } from './blockers'

// D2b #8 (_laporan 172): the blockers of a month of tax and of a bank statement come with codes (blocker_details), so they are said in the language of the page
describe('blockerTexts', () => {
  afterEach(async () => {
    await setLocale('en')
  })

  it('says each blocker of a month of tax in Indonesian, with its params', async () => {
    await setLocale('id')
    const texts = blockerTexts('taxReturns.blocker_', ['The month is not over yet.', 'Only 3 of 30 business days are closed with their journal.', 'x', 'y'], [
      { code: 'MONTH_NOT_OVER' },
      { code: 'DAYS_NOT_CLOSED', params: { posted: '3', days: '30' } },
      { code: 'BEFORE_ACCOUNTING', params: { start: '2026-09-30' } },
      { code: 'TAX_DIFFERS', params: { folios: '220000.000', books: '200000.000' } },
    ])
    expect(texts[0]).toBe('Bulan ini belum berakhir.')
    expect(texts[1]).toBe('Baru 3 dari 30 hari bisnis yang ditutup dengan jurnalnya.')
    expect(texts[2]).toBe('Bulan ini sebelum akuntansi dimulai pada 30 Sep 2026.')
    expect(texts[3]).toBe('Pajak di folio (220.000) berbeda dari pembukuan (200.000).')
  })

  it('says each blocker of a bank statement in Indonesian', async () => {
    await setLocale('id')
    const texts = blockerTexts('reconcile.blocker_', ['a', 'b', 'c'], [
      { code: 'PREVIOUS_NOT_RECONCILED' },
      { code: 'LINES_UNMATCHED' },
      { code: 'CLEARED_NOT_CLOSING', params: { cleared: '750000', closing: '800000' } },
    ])
    expect(texts).toEqual([
      'Rekening koran sebelum ini belum direkonsiliasi.',
      'Ada baris rekening koran yang belum dicocokkan dengan pembukuan.',
      'Baris jurnal yang sudah dicocokkan berjumlah 750.000, bukan saldo akhir bank 800.000.',
    ])
  })

  it('keeps the sentence of the server for a code it has no text for, or without codes', () => {
    expect(blockerTexts('reconcile.blocker_', ['A new reason.'], [{ code: 'NEW_ONE' }])).toEqual(['A new reason.'])
    expect(blockerTexts('reconcile.blocker_', ['An old server.'], undefined)).toEqual(['An old server.'])
  })
})
