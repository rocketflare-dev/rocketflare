/**
 * Hand-written types for `ledger-entries.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/ledger-hash.test.ts` typechecks against this.
 */
import type { Tier } from './ledger-hash.mjs'

export const TIERS: readonly Tier[]
export const SUBPATH_ROOTS: readonly (readonly [string, string])[]
export function subpathOf(file: string, roots?: readonly (readonly [string, string])[]): string

export interface PackageEntry {
  subpath: string
  file: string
  tier: Tier
}

/** An entry list as `PACKAGE_ENTRIES` holds it: module paths under `root`, without extension. */
export interface EntryList {
  root: string
  entries: readonly string[]
}

export interface EntryLists {
  KIT_PACKAGES: readonly { id: string }[]
  PACKAGE_ENTRIES?: Readonly<Record<string, EntryList | readonly EntryList[]>>
  INTERNAL_ENTRIES?: Readonly<Record<string, EntryList | readonly EntryList[]>>
}

export function packageEntries(
  repoRoot: string,
  options?: { analysis?: unknown; lists?: EntryLists }
): Map<string, PackageEntry[]>
