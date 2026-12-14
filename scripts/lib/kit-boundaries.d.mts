/**
 * Hand-written types for `kit-boundaries.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries*.test.ts` typecheck against this.
 */
import type {
  EntryLists,
  EntryTier,
  MapGroup,
  PackageRoots,
  SplitEntry,
} from './kit-packages.mjs'

export const BASELINE_FILE: string
export const BINDING_BASELINE_FILE: string
export const WORKER_TYPES_FILE: string
export const APP_ENV_FILE: string
export const BINDING_READ: 'binding-read'
/** The name a read through a computed key (`c.env[name]`) is recorded under. */
export const DYNAMIC_BINDING: string
export const BINDING_BASELINE_HEADER: readonly string[]
export const PLATFORM_PACKAGE: string
export const KINDS: readonly ViolationKind[]
export const BASELINE_HEADER: readonly string[]
export const CONTEXT_BASELINE_FILE: string
export const CONTEXT_BASELINE_HEADER: readonly string[]
/** An import to a later context of the same package: its own baseline, never in `violations`. */
export const CONTEXT: 'context'
export const INTERNAL_BASELINE_FILE: string
export const INTERNAL_BASELINE_HEADER: readonly string[]
/** An import from outside a package into a module of it the importer may not reach. */
export const INTERNAL: 'internal'
/** Whether a plugin may import `file`, a kit package's module: a declared plugin entry. */
export function isDeclaredForPlugins(file: string): boolean

export type ViolationKind = 'shell' | 'upward' | 'plugin' | 'cloudflare' | 'cloudflare-alias'
export type GroupKind = 'package' | 'shell' | 'plugin'

export interface CompiledGroup {
  id: string
  kind: 'package' | 'shell' | 'context'
  rank: number | null
  include: RegExp[]
  exclude: RegExp[]
  /** A package's contexts, lowest first (`rank` is the index). */
  contexts?: CompiledGroup[]
  /** The package has moved: its folder is its claim, and `old` holds the globs it left. */
  moved?: true
  old?: { include: RegExp[]; exclude: RegExp[] }
}

/** What a stub at an old path re-exports: one kit package module, by name. */
export interface StubTarget {
  specifier: string
  package: string
  /** `./x` or `.`. */
  subpath: string
}

export interface Placement {
  group: string
  kind: GroupKind
  rank: number | null
  unit?: string
  /** The file's context, when its package has contexts. */
  context?: string
  contextRank?: number
  /** A stub at an old path of a moved package (shell): the module it re-exports. */
  stub?: StubTarget
}

export type Classification =
  | Placement
  | { error: string; claims: Pick<Placement, 'group'>[] }

export interface Edge {
  from: string
  to: string
  fromGroup: string
  toGroup: string
  kind: ViolationKind | typeof CONTEXT | typeof INTERNAL | null
  typeOnly: boolean
  line: number
  fromContext?: string
  toContext?: string
}

export interface Violation extends Edge {
  kind: ViolationKind
}

/** An import from a context of a package to a later context of the same package. */
export interface ContextViolation extends Edge {
  kind: typeof CONTEXT
  fromContext: string
  toContext: string
}

/**
 * An import from outside a package into a module of it the importer may not reach. `tier` is the
 * target's: `private` (on neither list), `kit-internal` (reached from the shell, a domain or a
 * plugin), or `public` (reached by a plugin, and not a declared plugin entry).
 */
export interface InternalViolation extends Edge {
  kind: typeof INTERNAL
  tier: EntryTier | 'private'
}

/** A recorded published-plugin crossing (none since 1.0; kept for a caller's own list). */
export interface PluginCrossingRecord {
  plugin: string
  target: string
  through: string
  reason: string
}
/** An installed plugin's crossings into one module, compared with `PUBLISHED_PLUGIN_CROSSINGS`. */
export interface PluginCrossing {
  plugin: string
  target: string
  tier: EntryTier | 'private'
  importers: string[]
  /** In `PUBLISHED_PLUGIN_CROSSINGS`, with its `reason`. */
  recorded: boolean
  reason?: string
}

/** One package's line in `pnpm kit:boundaries`: its modules by tier and who imports it. */
export interface EntriesRow {
  package: string
  modules: number
  public: number
  'kit-internal': number
  private: number
  /** Files outside the package importing it, by kind. */
  importers: { shell: number; domain: number; plugin: number; package: number }
  /** Its lines in the internal baseline. */
  internalImports: number
  /** Installed plugins' crossings into it. */
  pluginCrossings: number
}

/** A package file reading a binding off a bindings object (one per file and binding). */
export interface BindingRead {
  file: string
  group: string
  /** The binding's name, or `DYNAMIC_BINDING` for a computed key. */
  name: string
  /** Only a type names it (`Pick<AppBindings, 'AI'>`, `AppBindings['AI']`). */
  typeOnly: boolean
  line: number
}

export interface Analysis {
  files: {
    file: string
    group: string | null
    kind: GroupKind | null
    lines: number
    context?: string
    /** An app domain's file (`domain:<id>`), classified as shell. */
    unit?: string
    /** A stub at an old path of a moved package, classified as shell. */
    stub?: StubTarget
  }[]
  problems: { file: string; error: string; claims: string[] }[]
  /** Package files naming the app's alias or a path out of their package: never baselined. */
  escapes: { file: string; specifier: string; line: number; problem: string }[]
  violations: Violation[]
  /** The violations the baseline holds: all but those FROM a non-vendored plugin tree. */
  ratcheted: Violation[]
  /** Every binding read outside the shell and the platform package, a plugin's own excepted. */
  bindingReads: BindingRead[]
  /** The binding reads the second baseline holds: all but those in a non-vendored plugin tree. */
  bindingRatcheted: BindingRead[]
  /** Imports to a later context of the same package: the third baseline holds all of them. */
  contextViolations: ContextViolation[]
  /** Imports between the contexts of a package (`<barrel>#<name>` through an `export *` barrel). */
  contextEdges: Edge[]
  /** Imports from outside a listed package into a module of it the importer may not reach. */
  internalViolations: InternalViolation[]
  /** The internal imports the fourth baseline holds: all but those FROM a non-vendored plugin. */
  internalRatcheted: InternalViolation[]
  /** The rest: installed plugins' crossings, by plugin and module. Never ratcheted. */
  pluginCrossings: PluginCrossing[]
  /** Recorded crossings of an installed plugin that no longer occur. */
  stalePluginCrossings: PluginCrossingRecord[]
  edges: Edge[]
  unresolved: { file: string; specifier: string }[]
  computed: { file: string; line: number }[]
}

export interface AnalyseOptions {
  map?: CompiledGroup[]
  domains?: readonly string[]
  cfNames?: ReadonlySet<string>
  scope?: readonly string[]
  /** Plugin ids whose trees the ratchet covers (default `vendoredPlugins(repoRoot)`). */
  vendored?: readonly string[]
  /** The binding names (default `bindingNames(repoRoot)`). */
  bindingNames?: ReadonlySet<string>
  /** Each plugin's own bindings, never counted in its tree (default `pluginBindings(repoRoot)`). */
  pluginBindings?: ReadonlyMap<string, ReadonlySet<string>>
  /** Each package's public modules (default `PACKAGE_ENTRIES`); a package with none is unchecked. */
  entries?: EntryLists
  /** Each package's kit-internal modules (default `INTERNAL_ENTRIES`). */
  internal?: EntryLists
  /** Folder roots for packages `LAYOUT` does not place (default `PACKAGE_ROOTS`). */
  roots?: PackageRoots
  /** Whether a plugin may import a public module (default `isDeclaredForPlugins`). */
  pluginMayImport?: (file: string) => boolean
  /** The recorded published-plugin crossings (default `PUBLISHED_PLUGIN_CROSSINGS`). */
  pluginCrossings?: readonly PluginCrossingRecord[]
}

export interface Dependencies {
  imports: { specifier: string; typeOnly: boolean; line: number }[]
  globals: { name: string; typeOnly: boolean; line: number }[]
  computed: number[]
  types: TypeFacts
  bindingReads: { name: string; typeOnly: boolean; line: number }[]
}

/** Per file: type declarations and what they reference, exports, named imports and re-exports. */
export interface TypeFacts {
  decls: Map<string, Set<string>>
  direct: Set<string>
  exported: Map<string, string>
  reexports: { specifier: string; imported: string; exported: string }[]
  named: { specifier: string; imported: string; local: string; line: number; typeOnly: boolean }[]
  /** `export * from` specifiers. */
  stars: string[]
}

export type Resolution =
  | { file: string }
  | { platform: string }
  | { external: string }
  | { missing: string }

export interface Report {
  packages: {
    id: string
    rank: number
    files: number
    lines: number
    split: number
    reachedFiles: number
    reachedBy: number
  }[]
  totals: {
    violations: number
    outsideRatchet: number
    byKind: Record<ViolationKind, { value: number; typeOnly: number }>
    problems: number
    unresolved: number
    computedDynamicImports: number
  }
  pairs: { pair: string; kind: ViolationKind; value: number; typeOnly: number }[]
  offenders: { file: string; count: number }[]
  targets: { target: string; group: string; importers: number }[]
  split: (SplitEntry & { group: string | null })[]
  problems: Analysis['problems']
  unresolved: Analysis['unresolved']
  computed: Analysis['computed']
  matrix: Matrix
  contexts: ContextReport[]
  entries: EntriesRow[]
  bindingReads: {
    total: number
    outsideRatchet: number
    byGroup: BindingReadCount[]
    byBinding: BindingReadCount[]
    byFile: BindingReadCount[]
  }
}

/** One package's contexts: sizes, crossings, and the matrix between them. */
export interface ContextReport {
  package: string
  contexts: { id: string; files: number; lines: number }[]
  crossings: number
  typeOnly: number
  matrix: Matrix
}

export interface BindingReadCount {
  key: string
  value: number
  typeOnly: number
}

/** Imports between groups: `cells[row][column]`, rows importing columns. */
export interface Matrix {
  groups: string[]
  cells: { count: number; typeOnly: number; illegal: boolean }[][]
}

export function compileMap(options?: {
  packages?: readonly MapGroup[]
  shell?: MapGroup
  /** The checkout whose moved packages (`packages/<id>/package.json`) are claimed by folder. */
  repoRoot?: string
  /** The moved package ids, instead of reading `repoRoot`. */
  moved?: ReadonlySet<string>
  roots?: PackageRoots
}): CompiledGroup[]
export function classifyFile(
  file: string,
  context: {
    map: CompiledGroup[]
    domains: readonly string[]
    /** Reads a repo path, to tell a stub at a moved package's old path from a stray file. */
    read?: (file: string) => string
  }
): Classification
/** What a stub re-exports, or null when the text is not a stub. */
export function stubTarget(file: string, text: string): StubTarget | null
export function checkoutScope(repoRoot: string, scope?: readonly string[]): string[]
/** Scaffold snapshots a package carries as test data (the test kit's fixture app): never classified. */
export const SNAPSHOTS: readonly string[]
export function scopeFiles(
  repoRoot: string,
  scope?: readonly string[],
  ignored?: readonly string[]
): string[]
export function cloudflareGlobalNames(repoRoot: string): Set<string>
export function bindingNames(repoRoot: string): Set<string>
export function pluginBindings(repoRoot: string): Map<string, Set<string>>
export function readDependencies(
  file: string,
  text: string,
  cfNames?: ReadonlySet<string>,
  bindings?: ReadonlySet<string>
): Dependencies
export function carriers(
  facts: ReadonlyMap<string, { types: TypeFacts; resolved: ReadonlyMap<string, string> }>
): Map<string, Set<string>>
export function createResolver(repoRoot: string): (importer: string, specifier: string) => Resolution
export function edgeKind(
  from: Pick<Placement, 'group' | 'kind' | 'rank' | 'contextRank'>,
  to: Pick<Placement, 'group' | 'kind' | 'rank' | 'contextRank'>
): ViolationKind | typeof CONTEXT | null
export function vendoredPlugins(repoRoot: string): string[]
export function analyse(repoRoot: string, options?: AnalyseOptions): Analysis
export function violationLine(v: Violation | ContextViolation | InternalViolation): string
export function formatInternalBaseline(violations: readonly InternalViolation[]): string
export function formatContextBaseline(violations: readonly ContextViolation[]): string
export function formatBaseline(violations: readonly Violation[]): string
export function parseBaseline(text: string): string[]
export function compareBaseline<T = Violation>(
  violations: readonly T[],
  baselineLines: readonly string[],
  lineOf?: (v: T) => string
): { added: string[]; fixed: string[] }
export function bindingReadLine(r: BindingRead): string
export function formatBindingBaseline(reads: readonly BindingRead[]): string
export function buildReport(
  result: Analysis,
  options?: { packages?: readonly MapGroup[]; split?: readonly SplitEntry[] }
): Report
export function buildMatrix(result: Analysis, packages?: readonly MapGroup[]): Matrix
export function buildContextReport(
  result: Analysis,
  packages?: readonly MapGroup[]
): ContextReport[]
export function entriesReport(
  result: Analysis,
  options?: {
    packages?: readonly MapGroup[]
    entries?: EntryLists
    internal?: EntryLists
    roots?: PackageRoots
  }
): EntriesRow[]
export function formatEntries(rows: readonly EntriesRow[]): string[]
export function formatMatrix(matrix: Matrix, title?: string): string
export function formatContexts(contexts: readonly ContextReport[]): string
export function formatReport(report: Report, options?: { top?: number }): string
