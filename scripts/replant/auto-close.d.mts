/** Hand-written types for `auto-close.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Dependency } from './carry-lib.mjs'
import type { Item, ReplantState } from './state.mjs'

export const AUTO_RULES: Readonly<
  Record<'range-kept' | 'import-gone' | 'no-dev-vars' | 'test-mechanical', string>
>
export function caretRange(
  range: string | null | undefined
): { major: number; minor: number | null; patch: string | undefined } | null
export function sameMajor(a: string | null | undefined, b: string | null | undefined): boolean
export function dependencyOf(item: Item): Dependency | null
export function rangeKeptReason(item: Item): string | null
export function importRef(item: Item): { file: string; specifier: string } | null
/** Every import an item is about: one per site of a grouped `plugin-convert-left`. */
export function importRefs(item: Item): { file: string; specifier: string }[]
export function holdsSpecifier(text: string, specifier: string): boolean
export function observeImports(state: ReplantState, wt: string): boolean
export function importGoneReason(item: Item, state: ReplantState, wt: string): string | null
export function noDevVarsReason(item: Item, state: ReplantState): string | null
export function closableByRule(
  state: ReplantState,
  wt: string
): { item: Item; rule: string; reason: string }[]
export function autoCloseMessage(
  version: string,
  closed: readonly { item: Pick<Item, 'id'>; rule: string; reason: string }[]
): string
export function autoClose(
  state: ReplantState,
  wt: string
): { closed: { id: string; rule: string; reason: string }[]; commit: string | null }
export function autoTrailers(
  trailers: Record<string, string[]>
): Record<string, { rule: string | null; reason: string }>
