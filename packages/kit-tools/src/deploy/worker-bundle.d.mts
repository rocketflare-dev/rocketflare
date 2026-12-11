/**
 * Hand-written types for `worker-bundle.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

export const WORKER_ENTRY: string
export const SHARED_BY_PLUGINS: string

export interface WorkerReportModule {
  id: string
  size: number
  literals?: number
}
export interface WorkerReportChunk {
  file: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  facade?: string | null
  sha256: string
  imports?: string[]
  dynamicImports?: string[]
  modules: WorkerReportModule[]
}
export interface WorkerBudget {
  banMode: 'report' | 'fail'
  neverAtStartup: string[]
}
export interface WorkerReport {
  webDir: string
  outDir?: string
  budget: WorkerBudget
  /** The plugins the app wrote itself: their startup code is the app's. */
  appOwnedPlugins?: string[]
  chunks: WorkerReportChunk[]
  modules: Record<string, { importers?: string[]; imports?: string[]; dynamicImports?: string[] }>
}

export interface WorkerMeasure {
  chunks: { startup: number; all: number }
  bytes: number
  code: number
  byOwner: Record<string, number>
  byUnit: { owner: string; unit: string; code: number }[]
  banned: { spec: string; chain: string[]; placed?: boolean }[]
  budget: WorkerBudget
  modules: number
}

type ReadPackage = (file: string) => { exports?: Record<string, unknown> } | null
interface MeasureOptions {
  repoRoot?: string
  readPackage?: ReadPackage
}

export function libraryOf(id: string): { name: string; root: string; file: string } | null
export function ownerOfSource(id: string): { owner: string; unit: string }
export function owners(
  report: Pick<WorkerReport, 'chunks' | 'modules' | 'appOwnedPlugins'>
): Map<string, string>
export function staticGraph(
  apiDir: string,
  entry?: string
): { chunks: Set<string>; importer: Map<string, string>; missing: string[] }
export function readWorkerReport(
  apiDir: string
): { report: WorkerReport; file: string; problem?: undefined } | { problem: string; report?: undefined }
export function parseBan(spec: string): { name: string; sub: string | null }
export function matchesBan(
  id: string,
  ban: { name: string; sub: string | null },
  repoRoot: string,
  readPackage?: ReadPackage
): boolean
export function shortId(id: string): string
export function measureWorkerBundle(
  apiDir: string,
  options?: MeasureOptions
): WorkerMeasure | { problem: string }
export function checkWorkerBundle(
  apiDir: string,
  options?: MeasureOptions
): { problems: string[]; warnings: string[]; measure: WorkerMeasure | null }
export function describeWorkerBundle(m: WorkerMeasure, options?: { top?: number }): string[]
