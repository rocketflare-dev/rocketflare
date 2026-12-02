/**
 * Types for `kit-conformance.mjs` (no `allowJs`): `apps/web/tests/kit-only/kit-conformance.test.ts`
 * typechecks against this.
 */
import type { Analysis, Resolution } from './kit-boundaries.d.mts'
import type { ContractDeclaration, ContractStatus } from './kit-conformance-contracts.d.mts'

export const CONFORMANCE_BASELINE_FILE: string
export const COVERED: 'covered'
export const MISSING: 'declared, suite missing'
export const CONFORMANCE_BASELINE_HEADER: readonly string[]
export const PROBE_PREFIX: string
export const SUITES: readonly { package: string; prefix?: string }[]

export interface Contract extends Required<Omit<ContractDeclaration, 'callers'>> {
  package: string
  callers: string[]
}

export interface Marker {
  id: string | null
  line: number
  /** The binding the suite is held in, when it is held in one. */
  name?: string
  problem?: string
  file: string
  runBy: string[]
}

export interface Caller {
  file: string
  package: string
}

export interface RouteCall {
  file: string
  package: string
  path: string
  owner: string | null
}

export interface ConformanceRow {
  id: string
  package: string
  status: ContractStatus
  callers: Record<string, number>
  suites: string[]
}

export interface ConformanceResult {
  rows: ConformanceRow[]
  failing: string[]
  problems: string[]
}

export function declaredContracts(declaration?: Readonly<Record<string, readonly ContractDeclaration[]>>): {
  contracts: Contract[]
  problems: string[]
}
export function findMarkers(
  file: string,
  text: string
): { id: string | null; line: number; name?: string; problem?: string }[]
export function scanMarkers(input: {
  files: readonly string[]
  read: (file: string) => string
  resolve: (importer: string, specifier: string) => Resolution
}): Marker[]
export function routePath(literal: string): string
export function routeLiterals(file: string, text: string): string[]
export function routeOwner(contracts: readonly Pick<Contract, 'id' | 'routes'>[], path: string): string | null
export function deriveCallers(
  contracts: readonly Contract[],
  analysis: Pick<Analysis, 'files' | 'edges'>,
  options: {
    read: (file: string) => string
    resolve?: ((importer: string, specifier: string) => Resolution) | null
    roots?: Readonly<Record<string, readonly (readonly [string, string])[]>>
    routeCallerPackages?: readonly string[]
  }
): { callers: Map<string, Caller[]>; routes: RouteCall[]; problems: string[] }
export function parseConformanceBaseline(text: string): string[]
export function formatConformanceBaseline(ids: Iterable<string>): string
export function checkConformance(input: {
  contracts: readonly Contract[]
  markers: readonly Marker[]
  callers: ReadonlyMap<string, readonly Caller[]>
  routes?: readonly RouteCall[]
  baseline: readonly string[]
  committed?: readonly { ref: string; lines: readonly string[] }[]
}): ConformanceResult
export function updatedBaseline(
  failing: readonly string[],
  baseline: readonly string[],
  committed?: readonly { ref: string; lines: readonly string[] }[]
): string[]
export function committedBaselines(repoRoot: string): { ref: string; lines: string[] }[]
export function runConformance(
  repoRoot: string,
  analysis: Pick<Analysis, 'files' | 'edges'>,
  options?: { committed?: readonly { ref: string; lines: readonly string[] }[] }
): ConformanceResult & {
  baseline: string[]
  committed: { ref: string; lines: string[] }[]
  markers: Marker[]
  callers: Map<string, Caller[]>
  routes: RouteCall[]
}
