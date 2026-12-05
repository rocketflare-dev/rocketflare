/** Hand-written types for `next-done.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'
import type { Item } from './state.mjs'

export const USAGE: string
/** The files an import item's specifier resolves to from its importer (relative and `@/` only). */
export function importTargets(item: Item): string[]
/** Why `--also <other>` may not close with `item`, or null. */
export function alsoProblem(
  item: Item,
  other: Item | null,
  facts?: { linked?: readonly string[]; changed?: readonly string[] }
): string | null
/** Why closing `item` is refused, or null. */
export function closeProblem(
  item: Item,
  facts: {
    changed: readonly string[]
    nothing: boolean
    rung?: string
    ownership: Record<string, { mode?: string } | undefined>
    patchFiles: ReadonlySet<string>
  }
): string | null
/** The units' public functions file and the command that writes it, worktree-relative. */
export const UNIT_DOORS: Readonly<{ file: string; bin: string }>
/** Write the units' public functions file again from the source, when the worktree has the command. */
export function regenerateUnitDoors(wt: string): { changed: boolean; problem: string | null }
/** Run the kit tests an item's change brings into the gate. */
export function runItemTests(
  wt: string,
  changed: readonly string[]
): {
  ran: { label: string; ok: boolean; out: string }[]
  failed: { label: string; ok: boolean; out: string }[]
  reasons: string[]
}
export function main(argv: readonly string[], io?: Io): Promise<number>
