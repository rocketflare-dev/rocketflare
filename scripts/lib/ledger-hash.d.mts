/**
 * Hand-written types for `ledger-hash.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `apps/web/tests/kit-only/ledger-hash.test.ts` typechecks against this.
 */
import type ts from 'typescript6'

export const SHAPE_VERSION: number
export const HASH_LENGTH: number
export const LEDGER_DIR: string
export const OLD_LEDGER_DIR: string
export const LEDGER_SCHEMA_VERSION: number
export const REGISTRY_INTERFACES: readonly string[]

export type TypeScript = typeof ts

export function loadTypeScript(): TypeScript
export function hashShape(shape: string): string
export function fixtureRegistrySource(
  ts: TypeScript,
  fileName: string,
  text: string,
  repoRoot: string
): string

export interface ProgramOptions {
  configPath?: string
  repoRoot?: string
  roots?: readonly string[]
  registry?: 'app' | 'fixture'
  /** Sources read from disk, shared between programs (the lib, dependencies' types). */
  cache?: Map<string, ts.SourceFile | undefined>
  /** Sources in memory, by path (absolute, or relative to the working directory). */
  files?: Record<string, string>
  /** A root file of the config left out of the program (a file it imports still loads). */
  skipRoot?: (fileName: string) => boolean
}
export function createProgram(ts: TypeScript, options: ProgramOptions): ts.Program

/** A `@deprecated` tag: the replacement its text opens with (`Use X.`), or null. */
export interface Deprecation {
  use: string | null
}

/** A deprecated member of a row's type (a hash cannot see the tag). */
export interface MemberDeprecation {
  member: string
  use: string | null
  /** Only some of the member's signatures are deprecated. */
  overload?: true
}

/** One export of one module, before it is keyed. */
export interface ExportRow {
  name: string
  kind: string
  shape: string
  hash: string
  refs: string[]
  deprecated: Deprecation | null
  deprecatedMembers: MemberDeprecation[] | null
  /** Each `refs` name → the origins it stands for in this row; not written to a ledger file. */
  refOrigins: Record<string, string[]>
  /** What the walk could not write canonically (none, in the kit). */
  fallbacks: string[]
  /** Where it is declared, `<file>#<name>`; not written to a ledger file. */
  origin: string | null
}

export interface LedgerHasher {
  exportsOf(file: string): ExportRow[]
  checker: ts.TypeChecker
}
export function createLedgerHasher(
  ts: TypeScript,
  program: ts.Program,
  options?: { repoRoot?: string; isRepoFile?: (fileName: string) => boolean }
): LedgerHasher

export type Tier = 'public' | 'kit-internal'

export interface LedgerEntry {
  pkg: string
  subpath: string
  file: string
  tier: Tier
}

export interface LedgerRow extends ExportRow {
  key: string
  pkg: string
  tier: Tier
}

export function rowKey(pkg: string, subpath: string, name: string): string
export function ledgerRows(
  hasher: LedgerHasher,
  entries: readonly LedgerEntry[],
  repoRoot?: string
): LedgerRow[]
export function renderLedger(
  pkg: string,
  rows: readonly (Pick<LedgerRow, 'key' | 'kind' | 'tier' | 'hash' | 'refs' | 'deprecated'> & {
    deprecatedMembers?: MemberDeprecation[] | null
  })[]
): string
export function staleOutputs(
  outputs: readonly (readonly [string, string])[],
  read: (file: string) => string | null
): (readonly [string, string])[]
export function registryLeaks<R extends { key: string; hash: string }>(
  appRows: readonly R[],
  fixtureRows: readonly R[],
  exempt?: Readonly<Record<string, string>>
): { differ: R[]; fixtureOnly: R[] }
export const exists: (p: string) => boolean
