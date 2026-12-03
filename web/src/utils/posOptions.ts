import type { PosCatalog } from '@/api/types'
import { t } from '@/i18n'

type OptionGroup = NonNullable<PosCatalog['products'][number]['option_groups']>[number]

/**
 * The first option group whose choices are outside its limits, said in the language of the page; null when every group is within them. It is the rule of the server
 * (internal/pos/bills.go:505-509: per group, the number chosen from min_select to max_select), checked before the line is sent so the person sees which group and what it takes,
 * where the server only answers OPTION_GROUP_LIMIT with an English sentence.
 */
export function optionLimitIssue(groups: OptionGroup[], picked: Record<number, number[]>): string | null {
  for (const g of groups) {
    const n = (picked[g.id ?? 0] ?? []).filter((id) => id > 0).length
    const min = g.min_select
    const max = g.max_select
    if (n >= min && n <= max) continue
    const group = g.name
    if (min === max) return t('posBill.optionExact', { group, n: min })
    if (min === 0) return t('posBill.optionAtMost', { group, max })
    return t('posBill.optionRange', { group, min, max })
  }
  return null
}
