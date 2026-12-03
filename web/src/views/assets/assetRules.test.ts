import { describe, expect, it } from 'vitest'
import type { AssetDetail } from '@/api/types'
import { assetCancellable, assetEditable, hasRegisterEvents } from './assetRules'

// Batalkan aset follows the server case by case: internal/assets/register.go CancelAsset (lines 312-322) refuses
//   - an asset that is not ACTIVE: ASSET_STATUS_INVALID (register.go:312-314; statuses ACTIVE, DISPOSED, CANCELLED in migration 00093 fa_assets_status_ck),
//   - an asset whose disposal waits for an approver: DISPOSAL_PENDING (register.go:315-317),
//   - an asset the register has depreciated or changed: ASSET_HAS_DEPRECIATION (register.go:318-322), from the query AssetHasRegisterEvents
//     (internal/assets/queries.sql:286-290): a row of fa_ledger whose kind is not OPEN, ACQUIRE or REVERSAL and that no row reverses (reverses_id).
// The kinds of the ledger are those of migration 00093 fa_ledger_kind_ck: OPEN, ACQUIRE, CAPITALIZE, DEPRECIATE, RECLASS_OUT, RECLASS_IN, DISPOSE, REVERSAL.
type Entry = AssetDetail['ledger'][number]
let next = 1
const row = (kind: string, reverses_id: number | null = null): Entry =>
  ({ id: next++, kind, event_date: '2026-11-30', cost_delta: '0', accum_delta: '0', months_delta: 0, source_type: 'X', source_id: 1, reverses_id, created_at: '2026-12-01T00:00:00Z' }) as Entry
const asset = (over: Partial<Pick<AssetDetail, 'status' | 'disposal_pending' | 'ledger'>> = {}) =>
  ({ status: 'ACTIVE', disposal_pending: false, ledger: [row('OPEN')], ...over }) as Pick<AssetDetail, 'status' | 'disposal_pending' | 'ledger'>

describe('assetCancellable: the rule of CancelAsset', () => {
  it('an active asset with only its opening or acquisition is cancelled', () => {
    expect(assetCancellable(asset())).toBe(true)
    expect(assetCancellable(asset({ ledger: [row('ACQUIRE')] }))).toBe(true)
    expect(assetCancellable(asset({ ledger: [] }))).toBe(true)
  })

  it.each(['DISPOSED', 'CANCELLED'])('an asset %s is not (ASSET_STATUS_INVALID, register.go:312)', (status) => {
    expect(assetCancellable(asset({ status: status as AssetDetail['status'] }))).toBe(false)
  })

  it('an asset whose disposal waits for an approver is not (DISPOSAL_PENDING, register.go:315)', () => {
    expect(assetCancellable(asset({ disposal_pending: true }))).toBe(false)
  })

  it.each(['CAPITALIZE', 'DEPRECIATE', 'RECLASS_OUT', 'RECLASS_IN', 'DISPOSE'])('a row %s of the register stops it (ASSET_HAS_DEPRECIATION, queries.sql:289)', (kind) => {
    expect(assetCancellable(asset({ ledger: [row('OPEN'), row(kind)] }))).toBe(false)
  })

  it('a row that a reversal undoes does not stop it (queries.sql:290), one that is left does', () => {
    const depr = row('DEPRECIATE')
    expect(assetCancellable(asset({ ledger: [row('OPEN'), depr, row('REVERSAL', depr.id)] }))).toBe(true)
    const first = row('DEPRECIATE')
    const second = row('DEPRECIATE')
    expect(assetCancellable(asset({ ledger: [row('OPEN'), first, second, row('REVERSAL', first.id)] }))).toBe(false)
  })

  it('a reversal row alone is not an event of the register (queries.sql:289)', () => {
    expect(hasRegisterEvents([row('OPEN'), row('REVERSAL', 999)])).toBe(false)
  })
})

describe('assetEditable: the rule of UpdateAsset', () => {
  it('needs an active asset whose disposal does not wait, whatever its ledger', () => {
    expect(assetEditable(asset({ ledger: [row('OPEN'), row('DEPRECIATE')] }))).toBe(true)
    expect(assetEditable(asset({ status: 'DISPOSED' }))).toBe(false)
    expect(assetEditable(asset({ disposal_pending: true }))).toBe(false)
  })
})
