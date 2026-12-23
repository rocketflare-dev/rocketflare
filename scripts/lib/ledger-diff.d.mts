/**
 * Hand-written types for `ledger-diff.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `apps/web/tests/kit-only/ledger-diff.test.ts` typechecks against this.
 */
import type { Deprecation, MemberDeprecation, Tier } from './ledger-hash.mjs'

export const LEDGER_DIR: string
export const OLD_LEDGER_DIR: string

/** `git <args>` in `root`: stdout, or null when git refuses. */
export type GitRead = (root: string, args: readonly string[]) => string | null
export const gitRead: GitRead
export function refExists(root: string, ref: string, options?: { git?: GitRead }): boolean

/** A row as a ledger file holds it. */
export interface StoredRow {
  kind: string
  tier: Tier
  hash: string
  refs: string[]
  deprecated?: Deprecation | null
  deprecatedMembers?: MemberDeprecation[] | null
}
/** A row as this tree generates it: the stored fields plus where it and its refs are declared. */
export interface LiveRow extends StoredRow {
  key: string
  pkg: string
  origin: string | null
  refOrigins: Record<string, string[]>
}

export function readLedgerAt(
  root: string,
  ref: string,
  options?: { git?: GitRead }
): Map<string, StoredRow> | null
export function releaseTags(root: string, options?: { git?: GitRead }): string[]
export function lastReleasedVersion(root: string): string | null

export type SinceOf = (key: string, member?: string) => string | null
export function deprecationHistory(options: {
  refVersion: string
  tags: readonly string[]
  readAt: (tag: string) => Map<string, StoredRow> | null
}): SinceOf
export function removableFrom(since: string): string

export interface LedgerChange {
  key: string
  pkg: string
  kind: 'added' | 'removed' | 'changed'
  /** The tier that governs it: the ref's for a removal, this tree's otherwise. */
  tier: Tier
  via?: 'tier'
  before?: StoredRow
  after?: LiveRow
  sameAs?: string
  refsChanged?: { name: string; origin: string; key: string | null }[]
  namedBy?: number
}
export interface LedgerDeprecation {
  key: string
  pkg: string
  tier: Tier
  member?: string
  use: string | null
  overload?: true
}
export interface LedgerDiff {
  changes: LedgerChange[]
  deprecations: LedgerDeprecation[]
  /** Packages with rows now and none at the ref; absent when there is none. */
  newPackages?: string[]
}
export function diffLedgers(
  before: ReadonlyMap<string, StoredRow>,
  after: readonly LiveRow[]
): LedgerDiff

export interface Declaration {
  row: string
  change: string
  member?: string
  file: string
}
export function checkExports(options: {
  diff: LedgerDiff
  declarations: readonly Declaration[]
  sinceOf: SinceOf
  ref: string
  refVersion: string | null
  nextVersion?: string | null
}): { problems: string[]; notes: string[]; minimum: ReleaseMinimum | null }

/** With no next version named: the release that may ship public additions or deprecations. */
export interface ReleaseMinimum {
  version: string
  additions: string[]
  note: string
}

export function formatDiff(diff: LedgerDiff, options?: { ref?: string; sinceOf?: SinceOf }): string
export function diffJson(
  diff: LedgerDiff,
  options?: { ref?: string; sinceOf?: SinceOf }
): { ref: string | undefined; packages: Record<string, Record<string, unknown[]>> }

export interface NoteExportEntry {
  row: string
  change: string
  member?: string
  use?: string
}
/** The public rows a release adds, by new package or by subpath. */
export interface AddedSummary {
  scope: string
  count: number
  newPackage?: true
}
export function addedSummary(diff: LedgerDiff | null): AddedSummary[]
export function noteExports(options: {
  diff: LedgerDiff | null
  declarations: readonly Declaration[]
}): { entries: NoteExportEntry[]; added: AddedSummary[]; internal: string[] }
export function withExports(
  text: string,
  exports: {
    entries: readonly NoteExportEntry[]
    added?: readonly AddedSummary[]
    internal?: readonly string[]
  }
): string

export interface LedgerGateResult {
  status: 'no-ledger' | 'no-baseline' | 'checked'
  problems: string[]
  notes: string[]
  minimum?: ReleaseMinimum | null
  diff: LedgerDiff | null
  declarations: readonly Declaration[]
  sinceOf?: SinceOf
}
export function generateRowsAt(root: string): Promise<LiveRow[]>
export function ledgerGate(options: {
  root: string
  ref: string | null
  nextVersion?: string | null
  declarations?: readonly Declaration[]
  generateRows?: (root: string) => Promise<readonly LiveRow[]> | readonly LiveRow[]
  git?: GitRead
}): Promise<LedgerGateResult>
