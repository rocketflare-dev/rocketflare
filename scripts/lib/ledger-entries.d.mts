/**
 * Hand-written types for `ledger-entries.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/ledger-hash.test.ts` typechecks against this.
 */
import type { Tier } from './ledger-hash.mjs'

export const TIERS: readonly Tier[]

export interface PackageEntry {
  subpath: string
  file: string
  tier: Tier
}

/** What the boundary map provides: its packages, and each one's listed modules. */
export interface EntryLists {
  KIT_PACKAGES: readonly { id: string }[]
  packageEntries(id: string, options?: { repoRoot?: string }): readonly PackageEntry[]
}

export function packageEntries(
  repoRoot: string,
  options?: { lists?: EntryLists }
): Map<string, PackageEntry[]>
