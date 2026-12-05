/** Hand-written types for `status.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
/** The command: its exit code. */
export function main(argv: readonly string[], io?: Io): number
import type { ReplantState } from './state.mjs'
/** The worktree's state, rebuilt or reconciled from its history (and written back when it was). */
export function loadWorktreeState(
  wt: string,
  options?: { main?: string }
): { state: ReplantState; wt: string; notes: string[] } | { problem: string }
