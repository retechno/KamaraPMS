import type { ComputedRef, InjectionKey } from 'vue'

/**
 * Given by a `FormField` to the control in its slot: whether the field draws a hint or an error of its own under the control. A control that floats a line
 * under itself (the weekday of `DateInput`) then puts that line in the flow instead, so that it comes before the hint and does not cover it.
 */
export const FIELD_HAS_NOTE: InjectionKey<ComputedRef<boolean>> = Symbol('fieldHasNote')
