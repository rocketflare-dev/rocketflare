/** Hand-written types for `tests-sort-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const MAKEUP_PINS: readonly { re: RegExp; seam: string }[]
export function makeupPinOf(p: string): string | null
export const TESTKIT_REPLACEMENTS: Readonly<Record<string, string>>
export function specifiersOf(code: string, file: string): string[]
export function resolveAtPin(
  spec: string,
  from: string,
  context: { has(p: string): boolean; scope: string }
): string | null
export interface HelperProblem {
  specifier: string
  was: string
  now: string | null
  why: string
  replacement: string | null
}
export function helperImports(
  code: string,
  file: string,
  context: {
    pinHas(p: string): boolean
    scope: string
    home(p: string): string | null
    testkitExports: readonly string[] | null
  }
): { problems: HelperProblem[]; rewritable: number }
export function extractAddedBlocks(
  copyCode: string,
  kitCode: string,
  file: string
): { added: string[]; other: string[]; text: string | null }
export function extractedPathOf(old: string): string
/** A test's imports folded away: the names they bind, sorted, and the text without them. */
export function importFold(code: string, file: string): { names: string[]; rest: string } | null
/** Whether a normalised copy differs from the normalised kit text only by formatting and import moves. */
export function mechanicalOnly(
  copyNormal: string,
  kitNormal: string,
  file: string,
  fold: (text: string) => string
): boolean
