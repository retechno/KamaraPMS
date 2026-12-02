import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@/i18n'
import { statementDescription } from './statementDescription'

// The texts the server writes (internal/cityledger/service.go Statement).
const line = (kind: string, description: string, folio_number?: string) => ({ kind, description, folio_number })

describe('statementDescription', () => {
  afterEach(async () => {
    await setLocale('en')
  })

  it('builds the text from the kind and the fields of the line', () => {
    expect(statementDescription(line('TRANSFER', 'Folio FOL000001', 'FOL000001'))).toBe('Folio FOL000001')
    expect(statementDescription(line('RECEIPT', 'Receipt (BANK_TRANSFER)'))).toBe('Receipt (Bank transfer)')
    expect(statementDescription(line('CREDIT_NOTE', 'Credit note · invoice CINV000001'))).toBe('Credit note · invoice CINV000001')
    expect(statementDescription(line('WRITE_OFF', 'Write-off · invoice CINV000002'))).toBe('Write-off · invoice CINV000002')
    expect(statementDescription(line('CREDIT_NOTE', 'Credit note · transfer PAY000041'))).toBe('Credit note · transfer PAY000041')
    expect(statementDescription(line('CREDIT_NOTE', 'Credit note'))).toBe('Credit note')
  })

  it('writes them in Indonesian on an Indonesian screen', async () => {
    await setLocale('id')
    expect(statementDescription(line('TRANSFER', 'Folio FOL000001', 'FOL000001'))).toBe('Folio FOL000001')
    expect(statementDescription(line('RECEIPT', 'Receipt (BANK_TRANSFER)'))).toBe('Penerimaan (Transfer bank)')
    expect(statementDescription(line('RECEIPT', 'Receipt (CASH)'))).toBe('Penerimaan (Tunai)')
    expect(statementDescription(line('CREDIT_NOTE', 'Credit note · invoice CINV000001'))).toBe('Nota kredit · invoice CINV000001')
    expect(statementDescription(line('WRITE_OFF', 'Write-off · invoice CINV000002'))).toBe('Penghapusan piutang · invoice CINV000002')
    expect(statementDescription(line('CREDIT_NOTE', 'Credit note · transfer PAY000041'))).toBe('Nota kredit · pemindahan PAY000041')
  })

  it('keeps a text that does not follow the pattern, and a method the page does not know', async () => {
    await setLocale('id')
    expect(statementDescription(line('TRANSFER', 'Folio FOL000001'))).toBe('Folio FOL000001') // no folio number in the line
    expect(statementDescription(line('RECEIPT', 'Receipt (VOUCHER)'))).toBe('Penerimaan (VOUCHER)')
    expect(statementDescription(line('RECEIPT', 'Something else'))).toBe('Something else')
    expect(statementDescription(line('WRITE_OFF', 'Write-off of something'))).toBe('Write-off of something')
    expect(statementDescription(line('OTHER', 'Anything'))).toBe('Anything')
  })
})
