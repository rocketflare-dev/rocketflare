/**
 * Hand-written types for `kit-boundaries.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries*.test.ts` typecheck against this.
 */
import type { MapGroup, SplitEntry } from './kit-packages.mjs'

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
/** An import from outside a package into a file that is not one of its public modules. */
export const INTERNAL: 'internal'
/** Whether `file` is one of the listed public modules under `root` (`PACKAGE_ENTRIES`). */
export function isPackageEntry(
  file: string,
  list: { root: string; entries: readonly string[] }
): boolean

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
}

export interface Placement {
  group: string
  kind: GroupKind
  rank: number | null
  unit?: string
  /** The file's context, when its package has contexts. */
  context?: string
  contextRank?: number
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

/** An import from outside a package into one of its files that is not a listed public module. */
export interface InternalViolation extends Edge {
  kind: typeof INTERNAL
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
  /** Imports from outside a listed package into a file that is not one of its public modules. */
  internalViolations: InternalViolation[]
  /** The internal imports the fourth baseline holds: all but those FROM a non-vendored plugin. */
  internalRatcheted: InternalViolation[]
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
  /** The packages with listed public modules (default `PACKAGE_ENTRIES`). */
  entries?: Readonly<Record<string, { root: string; entries: readonly string[] }>>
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
}): CompiledGroup[]
export function classifyFile(
  file: string,
  context: { map: CompiledGroup[]; domains: readonly string[] }
): Classification
export function checkoutScope(repoRoot: string, scope?: readonly string[]): string[]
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
export function formatMatrix(matrix: Matrix, title?: string): string
export function formatContexts(contexts: readonly ContextReport[]): string
export function formatReport(report: Report, options?: { top?: number }): string
