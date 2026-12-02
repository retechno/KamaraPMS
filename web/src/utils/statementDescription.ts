import { t, te } from '@/i18n'

/** The fields of a line of a company's statement that say what it is. */
export interface StatementDescribed {
  kind: string
  description: string
  folio_number?: string
}

/**
 * The description of a line of a company's statement in the language of the page. The server writes it in English
 * (internal/cityledger/service.go Statement): "Folio " + the folio number on a transfer, "Receipt (" + the payment method + ")" on a receipt,
 * "Credit note" or "Write-off" with " · invoice " + the invoice number or " · transfer " + the transfer number on an adjustment. The page builds
 * the text from the kind and the fields of the line; what is only in the server's text (the method, the number of the invoice or transfer) is read
 * from its fixed pattern. A text that does not follow the pattern is shown as the server sent it.
 */
export function statementDescription(line: StatementDescribed): string {
  const desc = line.description
  switch (line.kind) {
    case 'TRANSFER':
      return line.folio_number ? t('clAccount.stmtTransfer', { folio: line.folio_number }) : desc
    case 'RECEIPT': {
      const m = /^Receipt \(([A-Z_]+)\)$/.exec(desc)
      if (!m) return desc
      const code = m[1] ?? ''
      const key = `clAccount.method_${code}`
      return t('clAccount.stmtReceipt', { method: te(key) ? t(key as never) : code })
    }
    case 'CREDIT_NOTE':
    case 'WRITE_OFF': {
      const m = /^(Credit note|Write-off)(?: · (invoice|transfer) (.+))?$/.exec(desc)
      if (!m) return desc
      const what = t(line.kind === 'CREDIT_NOTE' ? 'clAccount.creditNote' : 'clAccount.writeOff')
      if (!m[2]) return what
      return t(m[2] === 'invoice' ? 'clAccount.stmtOnInvoice' : 'clAccount.stmtOnTransfer', { what, number: m[3] ?? '' })
    }
    default:
      return desc
  }
}
