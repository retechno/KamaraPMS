import { ApiError } from '@/api/problem'

/**
 * How a screen names the parts of a field path of the server: a word for a field (`amount`), or, for a list
 * (`lines[0]`), a function of the position the server gives (0-based for a list sent by the screen).
 */
export type FieldLabels = Record<string, string | ((index: number) => string)>

/**
 * The name of a field path of the server in the words of the screen: `lines[0].amount` is "Line 1 · Amount". A part
 * the screen has no word for is left out, so a raw path is never shown (an empty name when none is known).
 */
export function fieldPathLabel(path: string, labels: FieldLabels): string {
  const parts: string[] = []
  for (const segment of path.split('.')) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)\])?$/.exec(segment)
    if (!m) continue
    const label = labels[m[1]!]
    if (label === undefined) continue
    if (m[2] !== undefined) parts.push(typeof label === 'function' ? label(Number(m[2])) : label)
    else if (typeof label === 'string') parts.push(label)
  }
  return parts.filter((p) => p !== '').join(' · ')
}

/** The shape of a path without its positions: `lines[3].amount` is `lines[].amount`. */
const shapeOf = (path: string) => path.replace(/\[\d+\]/g, '[]')

/**
 * The field errors a notice lists: those of no input that writes its own message under it (`shown`, exact paths or
 * shapes such as `lines[].amount`), each as "name: message" in the language of the page.
 */
export function noticeFieldErrors(error: ApiError | null | undefined, labels: FieldLabels, shown: readonly string[] = [], limit = 6): string[] {
  if (!error) return []
  const inline = new Set(shown)
  return error.fieldErrors
    .filter((f) => !inline.has(f.field) && !inline.has(shapeOf(f.field)))
    .slice(0, limit)
    .map((f) => {
      const name = fieldPathLabel(f.field, labels)
      const text = ApiError.fieldErrorText(f)
      return name ? `${name}: ${text}` : text
    })
}
