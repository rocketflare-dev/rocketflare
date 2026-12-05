/**
 * Hand-written types for `api-table.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/api-table.test.ts` typechecks against this.
 */

export const API_TABLE_FILE: string
export const API_TABLE_FORMAT: number

/** One row: a member, or a kit-internal type a member reaches (`through`). */
export interface ApiTableRow {
  /** The ledger's hash of the signature; null where the app composes the shape (name only). */
  hash: string | null
  /** Keys of the rows the signature names. */
  refs: string[]
  /** `since` null = the table's own release. */
  deprecated: { use: string | null; since: string | null } | null
}

/** A member a release took away. `in` null = the table's own release. */
export interface ApiTableRemoved {
  in: string | null
  use: string | null
}

export interface ApiTable {
  format: number
  /** The release the table belongs to (`release.json` beside it), or null. */
  kitVersion: string | null
  members: ReadonlyMap<string, ApiTableRow>
  through: ReadonlyMap<string, ApiTableRow>
  removed: ReadonlyMap<string, ApiTableRemoved>
  /** Every entry the table covers (members and removed): an entry outside it is never judged. */
  entries: ReadonlySet<string>
  row(key: string): ApiTableRow | null
}

export function parseApiTable(
  json: unknown,
  options?: { kitVersion?: string | null }
): { table: ApiTable; error?: undefined } | { table?: undefined; error: string }
export function readApiTable(repoRoot: string): ApiTable | null
export function readApiTableState(repoRoot: string): {
  table: ApiTable | null
  reason: string | null
}
export function entryOf(key: string): string
export function reachedKeys(table: ApiTable, key: string): string[]

/** `{ [entry]: [symbol names] }`, as a plugin manifest records it. */
export type ApiUses = Readonly<Record<string, readonly string[]>>
export function apiTableHashes(uses: ApiUses | null | undefined, table: ApiTable | null): Record<string, string>

interface At {
  key: string
  entry: string
  symbol: string
}
export type ApiFinding =
  | (At & { kind: 'removed'; in: string | null; use: string | null })
  | (At & { kind: 'missing' })
  | (At & { kind: 'changed'; own: true; through: string[] })
  | (At & { kind: 'reaches-changed'; through: string[] })
  | (At & { kind: 'deprecated'; use: string | null; since: string | null })
  | (At & { kind: 'unrecorded' })
  | { kind: 'gone-refs'; key: null; entry: null; symbol: null; keys: string[] }
  | { kind: 'outside-api'; key: null; entry: string; symbol: null }

export interface ApiComparison {
  status: 'compatible' | 'incompatible' | 'unknown'
  reason: string | null
  removed: ApiFinding[]
  changed: ApiFinding[]
  warnings: ApiFinding[]
}

/** A plugin's recorded `uses` and `hashes` against an API table. Pure; never throws. */
export function compareWithApiTable(
  recorded: { uses?: ApiUses | null; hashes?: Readonly<Record<string, string>> | null } | null,
  table: ApiTable | null
): ApiComparison

export interface ApiPlugin {
  id?: string
  version?: string | null
  hashesFrom?: string | null
}
export function describeApiFinding(f: ApiFinding, table: ApiTable | null, plugin?: ApiPlugin): string
export function apiFindingAdvice(f: ApiFinding, plugin?: ApiPlugin, table?: ApiTable | null): string
export function nextMinor(version: string | null | undefined): string | null
export function compareVersions(a: string, b: string): number

export interface ApiRange {
  fits: string[]
  oldest: string | null
  newest: string | null
  results: Array<{
    version: string
    status: ApiComparison['status']
    fits: boolean
    removed: string[]
    changed: string[]
    reason: string | null
  }>
}
export function apiRange(
  recorded: { uses?: ApiUses | null; hashes?: Readonly<Record<string, string>> | null } | null,
  tables: ReadonlyArray<{ version: string; table: ApiTable | null }>,
  options?: { acceptChanged?: boolean }
): ApiRange
