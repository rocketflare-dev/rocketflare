/**
 * Hand-written types for `rekey-check.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `apps/web/tests/kit-only/codemod-layout.test.ts` typechecks against this.
 */

/** `old key → new key` per module (`<pkg>/<subpath>`), and the problems building it. */
export function keyMap(repoRoot?: string): { map: Map<string, string>; problems: string[] }

export interface LedgerComparison {
  oldRows: number
  newRows: number
  mapped: number
  renamed: number
  changed: string[]
  dropped: string[]
  added: string[]
  merged: string[]
}

/** Old rows against new ones, through `map` (module keys). */
export function compareLedgers(
  oldRows: Readonly<Record<string, unknown>>,
  newRows: Readonly<Record<string, unknown>>,
  map: ReadonlyMap<string, string>
): LedgerComparison
