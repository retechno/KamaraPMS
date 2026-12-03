import type { ApiError } from '@/api/problem'
import type { AssetDetail } from '@/api/types'
import { t, te } from '@/i18n'

/**
 * Whether the details of an asset can be changed (Ubah data): the same rule as the server, an active asset whose disposal does not wait for an
 * approver (internal/assets/register.go UpdateAsset: ASSET_STATUS_INVALID, DISPOSAL_PENDING).
 */
export function assetEditable(a: Pick<AssetDetail, 'status' | 'disposal_pending'>): boolean {
  return a.status === 'ACTIVE' && !a.disposal_pending
}

/**
 * Whether the register ever depreciated, revalued, disposed of or reclassified the asset: a row of its ledger other than OPEN, ACQUIRE and
 * REVERSAL that no reversal undoes (the query AssetHasRegisterEvents of internal/assets/queries.sql, read from the ledger the page has).
 */
export function hasRegisterEvents(ledger: AssetDetail['ledger']): boolean {
  const reversed = new Set(ledger.map((e) => e.reverses_id).filter((id): id is number => id !== null && id !== undefined))
  return ledger.some((e) => !['OPEN', 'ACQUIRE', 'REVERSAL'].includes(e.kind) && !reversed.has(e.id))
}

/**
 * Whether an asset can be cancelled (Batalkan aset): the same rule as the server, an active asset whose disposal does not wait and that the
 * register has not depreciated or changed (internal/assets/register.go CancelAsset: ASSET_STATUS_INVALID, DISPOSAL_PENDING, ASSET_HAS_DEPRECIATION).
 */
export function assetCancellable(a: Pick<AssetDetail, 'status' | 'disposal_pending' | 'ledger'>): boolean {
  return assetEditable(a) && !hasRegisterEvents(a.ledger)
}

/**
 * Why a journal line cannot become an asset, or add value to one: 409 LINE_NOT_ELIGIBLE carries the reason in its context
 * (internal/assets/acquire.go lineCategory). '' for another error, or a reason the page has no words for (the message of the code is shown then).
 */
export function notEligibleText(e: ApiError | null | undefined): string {
  const reason = e?.code === 'LINE_NOT_ELIGIBLE' ? e.context.reason : undefined
  return typeof reason === 'string' && te(`assets.make.notEligible.${reason}`) ? t(`assets.make.notEligible.${reason}` as never) : ''
}
