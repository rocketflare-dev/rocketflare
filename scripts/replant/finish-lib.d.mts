/** Hand-written types for `finish-lib.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Item, ReplantState } from './state.mjs'

export function itemCommits(
  commits: readonly { sha: string | null; subject?: string; trailers: Record<string, string[]> }[]
): Record<
  string,
  {
    /** The commit that changed its files, or the one `--made-in` cited; null when nothing changed. */
    commit: string | null
    note: string
    rung: string | null
    testsFailing?: string | null
    /** The rule that closed it (`Replant-Auto`), else null. */
    auto?: string | null
  }
>
export function databaseSteps(args: {
  workbench: string
  legacyRole: string
  version: string
  replantMigration?: string
}): string[]
export function handOverSteps(args: {
  workbench: string
  wt: string
  copyRoot: string | null
  branch: string
  main: string
  /** The app's 0.x role: the hand-over names the `DROP ROLE` a person may run once it is idle. */
  legacyRole?: string
  /** The release replanted onto, named in the hand-over's install line. */
  version?: string
}): string[]
export function renderReport(args: {
  state: ReplantState
  inventory: Record<string, unknown> | null
  items: readonly Item[]
  commits: Record<
    string,
    {
    commit: string | null
    note: string
    rung: string | null
    testsFailing?: string | null
    /** The rule that closed it (`Replant-Auto`), else null. */
    auto?: string | null
  }
  >
  dropped?: readonly { path: string; why: string }[]
  checks?: readonly { command: string; result: string }[]
  others?: readonly { sha: string; subject: string }[]
  /** The worktree's root `package.json` `version`, when it could be read. */
  rootVersion?: string | null
  legacyRole: string
}): string
