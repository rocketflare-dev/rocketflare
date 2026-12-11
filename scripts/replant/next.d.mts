/** Hand-written types for `next.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
export function main(argv: readonly string[], io?: Io): Promise<number>
/** An item's `source.detail` as one line: a record as its fields, never `[object Object]`. */
export function detailText(detail: unknown): string
/** Where a moved symbol goes: the rewriter's path, or inside the importer's domain. */
export function moveHome(finding: { file?: string; moveTo?: string }): string | undefined
/** The lines that say what the rules closed in this run (none: no line). */
export function autoClosedLines(autoClosed: {
  closed?: readonly { id: string; rule: string; reason: string }[]
  commit?: string | null
}): string[]
/** A diff longer than this is named with its hunks' headers, not printed (`--full` prints it). */
export const INLINE_MAX: number
/** A diff file's lines for the print: whole when short or `full`; else its size and hunks. */
export function diffBlock(file: string, options?: { full?: boolean; wt?: string | null }): string[]
/** One item as a row of `next --all`. */
export function rowOf(
  state: import('./state.mjs').ReplantState,
  wt: string,
  item: import('./state.mjs').Item
): {
  id: string
  kind: string
  state: string
  paths: string[]
  summary: string
  proposal: string
  texts: string[]
}
export function pluginsStepGuide(
  inventory:
    | {
        plugins?: {
          id: string
          origin?: string
          source?: { repo?: string | null } | null
        }[]
      }
    | undefined
): { args: string[]; lines: string[] }
