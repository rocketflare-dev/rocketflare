/**
 * Hand-written types for `specifiers.mjs` (no `allowJs`). Keep in step with its exports.
 */

export const MODULE_EXT: RegExp
export function isRelative(specifier: string): boolean
export const PATH_CALLS: ReadonlySet<string>

/** One module-path string literal: its value, its span (quotes included) and how it is used. */
export interface SpecifierLiteral {
  value: string
  start: number
  end: number
  how: string
}
export function specifierLiterals(file: string, text: string): SpecifierLiteral[]
export function relativeSpecifier(fromFile: string, toFile: string, original: string): string
export function packageSpecifier(id: string, subpath: string, scope?: string): string
export function applyReplacements(
  source: string,
  replacements: readonly { start: number; end: number; text: string }[]
): string
export function requote(literal: string, value: string): string
