import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/** docs/glossary.md: one Indonesian term for each concept. The words below were replaced; they must not come back in the Indonesian messages. */
const BANNED: [RegExp, string][] = [
  [/\bIn-house\b/i, 'Menginap'],
  [/Night audit/i, 'Audit malam'],
  [/City ledger/i, 'Piutang perusahaan'],
  [/Tape chart/i, 'Bagan kamar'],
  [/Rate plan/i, 'Paket tarif'],
  [/Tahun fiskal/i, 'Tahun buku'],
  [/\bhutang\b/i, 'utang'],
  [/Pengembalian pajak/i, 'SPT Masa PPN'],
  [/Credit note/i, 'Nota kredit'],
  [/ranjang/i, 'tempat tidur'],
  [/dibatalkan \(void\)/, 'di-void'],
  [/Kredit pajak awal/, 'Saldo awal kredit pajak'],
  [/\b[Ff]aktur (?:baru|\{number\})|Buat faktur|\bfaktur \{number\}/, 'Invoice (invoice piutang perusahaan: "Invoice baru", "Invoice {number}")'],
  [/Faktur (?:piutang|diterbitkan$)/, 'Invoice (piutang perusahaan): "Faktur" hanya untuk faktur pajak'],
  [/\bwaste\b/i, 'bahan terbuang'],
  [/\bEntertainment\b|\bhiburan\b/i, 'Jamuan'],
  [/modul inventory/i, 'modul Persediaan'],
]

describe('the glossary of the Indonesian messages', () => {
  it('has none of the English or non-standard terms it replaced', () => {
    // the platform console's messages are in their own files (locales/platform/*.id.ts)
    const platformDir = path.resolve(__dirname, 'locales', 'platform')
    const files = [path.resolve(__dirname, 'locales', 'id.ts'), ...fs.readdirSync(platformDir).filter((f) => f.endsWith('.id.ts')).map((f) => path.join(platformDir, f))]
    const source = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
    const hits: string[] = []
    for (const [, key, value] of source.matchAll(/^\s*(\w+): '((?:[^'\\]|\\.)*)',?$/gm)) {
      for (const [banned, use] of BANNED) {
        // a key of the table of error codes or a permission is not a message
        if (banned.test(value ?? '')) hits.push(`${key}: ${value} (use "${use}")`)
      }
    }
    expect(hits).toEqual([])
  })
})
