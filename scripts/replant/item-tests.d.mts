/** Hand-written types for `item-tests.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const ROLE_FILES: readonly string[]
export const ROUTES_DIR: string
/** The packages a `.rocketflare.json` text gives to the app (`patch` or `eject`), sorted. */
export function ownedIds(manifestText: string | null | undefined): string[]
export type ItemTests = { web: string[]; apps: string[]; reasons: string[] }
/** The tests an item's change brings into the gate, over the facts. */
export function selectItemTests(
  root: string,
  facts: {
    changed: readonly string[]
    ownedBefore: readonly string[]
    ownedNow: readonly string[]
    /** Whether the change to a role file touches a line about roles (default: yes). */
    roleChange?: (file: string) => boolean
  }
): ItemTests
/** A changed line of a role file that is about roles. */
export const ROLE_LINE: RegExp
/** Whether the worktree's change to `file` touches a line about roles. */
export function roleLinesChanged(wt: string, file: string): boolean
/** The same, with HEAD's ownership against the worktree's. */
export function itemTests(wt: string, changed: readonly string[]): ItemTests
