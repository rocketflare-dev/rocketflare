/**
 * Hand-written types for `kit-boundaries.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries*.test.ts` typecheck against this.
 */
import type { MapGroup, SplitEntry } from './kit-packages.mjs'

export const BASELINE_FILE: string
export const WORKER_TYPES_FILE: string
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

export interface Analysis {
  files: { file: string; group: string | null; kind: GroupKind | null; lines: number }[]
  problems: { file: string; error: string; claims: string[] }[]
  violations: Violation[]
  /** The violations the baseline holds: all but those FROM a non-vendored plugin tree. */
  ratcheted: Violation[]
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
}

export interface Dependencies {
  imports: { specifier: string; typeOnly: boolean; line: number }[]
  globals: { name: string; typeOnly: boolean; line: number }[]
  computed: number[]
  types: TypeFacts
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
export function readDependencies(
  file: string,
  text: string,
  cfNames?: ReadonlySet<string>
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
export function compareBaseline(
  violations: readonly Violation[],
  baselineLines: readonly string[]
): { added: string[]; fixed: string[] }
export function buildReport(
  result: Analysis,
  options?: { packages?: readonly MapGroup[]; split?: readonly SplitEntry[] }
): Report
export function buildMatrix(result: Analysis, packages?: readonly MapGroup[]): Matrix
export function formatMatrix(matrix: Matrix): string
export function formatReport(report: Report, options?: { top?: number }): string
