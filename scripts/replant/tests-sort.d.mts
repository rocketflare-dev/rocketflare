/** Hand-written types for `tests-sort.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
/** The command (`replant tests`): its exit code. */
export function main(argv: readonly string[], io?: Io): Promise<number>
/** The ids of the changed kit tests whose copy differs from the pin only mechanically. */
export function mechanicalCopies(
  wt: string,
  report: { files: readonly { id: string; path: string; class: string; evidence?: { copyOid?: string } }[] },
  kit: { pinText(rel: string): string | null },
  formatter: { formatAll(entries: { key: string; rel: string; text: string }[]): Map<string, string> } | null
): Set<string>
