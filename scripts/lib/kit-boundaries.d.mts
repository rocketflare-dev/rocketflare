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

export type ViolationKind = 'shell' | 'upward' | 'plugin' | 'cloudflare' | 'cloudflare-alias'
export type GroupKind = 'package' | 'shell' | 'plugin'

export interface CompiledGroup {
  id: string
  kind: 'package' | 'shell'
  rank: number | null
  include: RegExp[]
  exclude: RegExp[]
}

export interface Placement {
  group: string
  kind: GroupKind
  rank: number | null
  unit?: string
}

export type Classification = Placement | { error: 'unclassified' | 'claimed twice'; claims: Placement[] }

export interface Edge {
  from: string
  to: string
  fromGroup: string
  toGroup: string
  kind: ViolationKind | null
  typeOnly: boolean
  line: number
}

export interface Violation extends Edge {
  kind: ViolationKind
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
  files: { file: string; group: string | null; kind: GroupKind | null; lines: number }[]
  problems: { file: string; error: string; claims: string[] }[]
  violations: Violation[]
  /** The violations the baseline holds: all but those FROM a non-vendored plugin tree. */
  ratcheted: Violation[]
  /** Every binding read outside the shell and the platform package, a plugin's own excepted. */
  bindingReads: BindingRead[]
  /** The binding reads the second baseline holds: all but those in a non-vendored plugin tree. */
  bindingRatcheted: BindingRead[]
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
  named: { specifier: string; imported: string; local: string; line: number }[]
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
  bindingReads: {
    total: number
    outsideRatchet: number
    byGroup: BindingReadCount[]
    byBinding: BindingReadCount[]
    byFile: BindingReadCount[]
  }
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
  from: Pick<Placement, 'group' | 'kind' | 'rank'>,
  to: Pick<Placement, 'group' | 'kind' | 'rank'>
): ViolationKind | null
export function vendoredPlugins(repoRoot: string): string[]
export function analyse(repoRoot: string, options?: AnalyseOptions): Analysis
export function violationLine(v: Violation): string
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
export function formatMatrix(matrix: Matrix): string
export function formatReport(report: Report, options?: { top?: number }): string
