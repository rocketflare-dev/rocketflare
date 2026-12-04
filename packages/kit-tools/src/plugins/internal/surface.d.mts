/**
 * Hand-written types for `surface.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/surface.test.ts` is what typechecks against this.
 */

/** One entry of the ledger: the specifier a plugin writes, and the module it resolves to. */
export interface LedgerEntry {
  /** The ledger's KEY — the specifier as a plugin spells it. */
  import: string
  /** Repo-relative path of the module that entry IS. */
  file: string
}
export const LEDGER_ENTRIES: readonly LedgerEntry[]

export const SURFACE_JSON: string
export const SURFACE_SCHEMA_VERSION: number
/** `{ '@rf': '@/plugins/api', '@rf/*': '@/plugins/api/*' }` — second names for a declared entry. */
export const SURFACE_ALIASES: Readonly<Record<string, string>>
/** `specifier` with its alias applied, or unchanged. */
export function unalias(specifier: string, aliases?: Readonly<Record<string, string>>): string

export function pluginEntriesUnder(root: string, id: string): string[]
export const PLUGIN_ROOTS: readonly string[]
export const DECLARED_PACKAGE_ENTRIES: readonly string[]
export function isDeclaredEntry(normalised: string): boolean
export const DECLARED_ENTRIES: readonly string[]
export const RESERVED_PLUGIN_IDS: ReadonlySet<string>
export const SUGGESTED_ENTRY: ReadonlyArray<readonly [string, string]>
export const FORMER_SUGGESTED_ENTRY: ReadonlyArray<readonly [string, string]>

export function normaliseModulePath(p: string): string
export function pluginIdOfPath(repoPath: string): string | null
export function resolveSpecifier(importer: string, specifier: string): string | null
export function ledgerEntryOfModule(modulePath: string | null | undefined): string | null
/** The DECLARED entry a resolved module falls under, or null. Exact, or a directory prefix. */
export function declaredEntryOf(modulePath: string | null | undefined): string | null
/**
 * A repo path back to the specifier a plugin writes — the inverse of `resolveSpecifier`, and the
 * key `usesOf` records an unledgered declared entry under.
 */
export function canonicalSpecifier(modulePath: string | null | undefined): string | null
export function suggestionFor(target: string): string

/** One static import or re-export, with the names it binds. */
export interface ModuleImport {
  specifier: string
  /** The EXPORTED names (`import { a as b }` is `a`). Empty for a namespace or default import. */
  names: string[]
  /** `import * as x` — binds no attributable name, so `names` is empty and this says why. */
  namespace: boolean
  typeOnly: boolean
  /** 1-based, so a diagnostic can name the line to edit rather than only the file. */
  line: number
}
export function moduleImports(source: string, fileName?: string): ModuleImport[]

export interface StaticImport {
  specifier: string
  typeOnly: boolean
  line: number
}
export function staticImports(source: string): StaticImport[]

/** One member the kit provides, as the ledger recorded it. */
export interface LedgerMember {
  entry: string
  kind: string
  /** `foo`, or `Type.member` for an expanded interface member. */
  name: string
}

/** The kit's public API, with membership keyed `"<entry> :: <name>"`. */
export interface Ledger {
  /** Which file it was read from: always `docs/plugin-surface.json` now. */
  source?: 'json'
  /** The aliases the JSON records. */
  aliases?: Readonly<Record<string, string>>
  members: ReadonlyMap<string, LedgerMember>
  size: number
  has(entry: string, name: string): boolean
  get(entry: string, name: string): LedgerMember | undefined
}

/** `docs/plugin-surface.json`; null when it is absent, unparseable or the wrong shape — never a throw. */
export function readLedger(repoRoot: string): Ledger | null
/** The JSON alone: null when absent, unparseable or the wrong shape. */
export function readSurfaceJson(repoRoot: string): Ledger | null

/**
 * `{ [entry]: [sorted unique symbol names] }`, derived from the plugin's own imports.
 *
 * Every DECLARED entry is recorded, ledgered or not — which entries the ledger may judge is
 * `missingFrom`'s policy, deliberately not this measurement's.
 */
export type PluginUses = Record<string, string[]>
export function usesOf(repoRoot: string, pluginId: string): PluginUses

/** One symbol a plugin names that the kit no longer provides. */
export interface MissingSymbol {
  entry: string
  symbol: string
  /** The replacement import when the symbol moved entry; null when it exists nowhere. */
  suggestion: string | null
}
export function missingFrom(
  uses: PluginUses | null | undefined,
  ledger: Ledger | null | undefined
): MissingSymbol[]

/** Whether a plugin may import `file`, a host module: the one plugin import rule's predicate. */
export function isDeclaredForPlugins(file: string): boolean

/** A published plugin's recorded import past the declared entries. */
export interface PublishedCrossing {
  plugin: string
  /** The module's file today. */
  target: string
  /** The last release of the plugin known to make it; a later release is held to the rule. */
  through: string
  reason: string
}
export interface AppWrittenMember {
  /** `<package subpath>#<name>` of the kit-package form, or null for a member only the app builds. */
  form: string | null
  /** How the form is called, for the message. */
  call?: string
  /** What else the caller must know (the context it needs), for the message. */
  note?: string
  /** How a sealed plugin receives a member with no form. */
  reason?: string
}
export const APP_WRITTEN_MEMBERS: Readonly<Record<string, AppWrittenMember>>
export function appWrittenAdvice(
  entry: string,
  symbol: string,
  members?: Readonly<Record<string, AppWrittenMember>>
): string | null
export const PUBLISHED_PLUGIN_CROSSINGS: readonly PublishedCrossing[]
/** The recorded crossing covering `pluginId` at `version` reaching `target`, or null. */
export function recordedCrossing(
  pluginId: string,
  version: string | null | undefined,
  target: string,
  crossings?: readonly PublishedCrossing[]
): PublishedCrossing | null

/** One source parsed to its ESTree program; throws naming the file when no reading parses. */
export function parseProgram(source: string, fileName?: string): { body: unknown[] }

/** Every module specifier a source names: declarations, literal dynamic and type-level imports. */
export function importSpecifiers(source: string, fileName?: string): StaticImport[]

/** One (entry, symbol) pair of `uses`. */
export interface UsesSymbol {
  entry: string
  symbol: string
}
/** Recorded `uses` against derived `uses`: used-not-recorded and recorded-not-used. */
export function usesDrift(
  recorded: PluginUses | null | undefined,
  derived: PluginUses | null | undefined
): { unrecorded: UsesSymbol[]; unused: UsesSymbol[] }

export const PLUGIN_LEDGER_FILE: string
export interface PluginLedgerRow {
  kind: string
  /** Null for a row whose shape depends on the app's registries: never compared. */
  hash: string | null
  refs: string[]
  deprecated: { since: string | null; use: string | null } | null
}
export interface PluginLedger {
  rows: ReadonlyMap<string, PluginLedgerRow>
  get(entry: string, name: string): PluginLedgerRow | undefined
}
/** `docs/ledger/plugin-entries.json`, or null when absent (a copy) or unreadable. */
export function readPluginLedger(repoRoot: string): PluginLedger | null
/** `{ "<entry>#<name>": "<hash>" }`: the used rows and every row they reach through `refs`. */
export function usesHashes(
  uses: PluginUses | null | undefined,
  ledger: PluginLedger | null | undefined
): Record<string, string>
export interface HashDrift {
  missing: UsesSymbol[]
  changed: (UsesSymbol & { own: boolean; through: string[] })[]
  goneRefs: string[]
  deprecated: (UsesSymbol & { use: string | null })[]
}
/** Recorded `hashes` against this kit's plugin ledger; empty without either. */
export function hashDrift(
  uses: PluginUses | null | undefined,
  recorded: Readonly<Record<string, string>> | null | undefined,
  ledger: PluginLedger | null | undefined
): HashDrift
