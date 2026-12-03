import type { ApiError } from '@/api/problem'
import type { Approval, Violation } from '@/api/types'

/** A refused sale and what is needed to go past it: the rules the stay breaks, and whether the booking may override them at all. */
export interface RestrictionRefusal {
  violations: Violation[]
  overridable: boolean
}

/** The override a request carries: a reason, and the approval when the person is not the one who approves. */
export interface RestrictionOverrideInput {
  reason: string
  approval?: Approval
}

/** Reads a 409 STAY_RESTRICTED (or null for any other error): the answer of the server, not a guess of the screen. */
export function refusalOf(error: ApiError | null): RestrictionRefusal | null {
  if (!error || error.code !== 'STAY_RESTRICTED') return null
  const violations = error.context.violations
  return { violations: Array.isArray(violations) ? (violations as Violation[]) : [], overridable: error.context.overridable !== false }
}

/**
 * Whether the server asks for the approver of a restriction override (422 APPROVAL_REQUIRED of the kind SALES_RESTRICTION, internal/iam/approval.go Verify): the override was sent as the
 * person's own and the rule of the property asks for someone else. The screen gives the error to the restriction box, whose dialog asks for credentials; not to the dialog of a price change.
 */
export function restrictionApprovalRequired(error: ApiError | null | undefined): boolean {
  return error?.code === 'APPROVAL_REQUIRED' && error.context.kind === 'SALES_RESTRICTION'
}
