/** Hand-written types for `ledger-api-table.mjs` (the workspace has no `allowJs`). */

export const API_TABLE_FILE: string

/** A ledger row as `scripts/kit-ledger.mjs` generates it (only what the table reads). */
export interface LedgerRowIn {
  key: string
  hash: string | null
  tier?: string
  origin?: string | null
  refOrigins?: Record<string, string[]>
  deprecated?: { use: string | null } | null
}

export interface BuiltRow {
  hash: string | null
  refs: string[]
  deprecated: { use: string | null; since: string | null } | null
  same?: string | null
}

export interface BuiltApiTable {
  members: Map<string, BuiltRow>
  aliases: Map<string, string>
  through: Map<string, BuiltRow>
  removed: Map<string, { in: string | null; use: string | null }>
  counts: Record<string, number>
}

/** True when a plugin-entry row's shape reaches a declaration in an app file (no hash). */
export function composesTheApp(
  row: { refOrigins?: Record<string, string[]> },
  entryFiles: ReadonlySet<string>
): boolean

export function isDeclaredPackageModule(
  pkg: string,
  subpath: string,
  declared?: readonly string[]
): boolean
export function packageMemberKey(pkg: string, subpath: string, name: string): string
export function buildApiTable(input: {
  pluginRows: readonly LedgerRowIn[]
  packageRows: readonly LedgerRowIn[]
  prior?: { version: string; text: string } | null
  declared?: readonly string[]
}): BuiltApiTable
export function renderApiTable(table: Omit<BuiltApiTable, 'counts'>): string
