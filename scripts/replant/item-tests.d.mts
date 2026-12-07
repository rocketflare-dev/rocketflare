/** Hand-written types for `item-tests.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const ROLE_FILES: readonly string[]
export const ROUTES_DIR: string
/** Whether a change to the path selects kit tests (the rule `next` orders items by). */
export function pathSelectsTests(p: string): boolean
/** The kit packages (and installed plugin packages) whose files a change names, sorted. */
export function editedPackages(changed: readonly string[]): string[]
export type ItemTests = { web: string[]; apps: string[]; packages: string[]; reasons: string[] }
/** The tests an item's change touches, over the facts. */
export function selectItemTests(
  root: string,
  facts: {
    changed: readonly string[]
    /** Whether the change to a role file touches a line about roles (default: yes). */
    roleChange?: (file: string) => boolean
    /** The app's own plugin packages: their tests are selected, never named for the variable. */
    own?: readonly string[]
  }
): ItemTests
/** A changed line of a role file that is about roles. */
export const ROLE_LINE: RegExp
/** Whether the worktree's change to `file` touches a line about roles. */
export function roleLinesChanged(wt: string, file: string): boolean
/** The same, from the worktree. */
export function itemTests(wt: string, changed: readonly string[]): ItemTests
