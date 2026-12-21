/** Hand-written types for `map-state.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export const BUILD_DIR: string
export const BUILDS_DIR: string
export const STATE_FILE: string
export const REQUEST_FILE: string
export const LOCK_FILE: string
export const STATE_VERSION: 1
export const LOCK_STALE_MS: number

export interface MapRule {
  id: string
  text: string
}
export interface MapCoverage {
  tests: { file: string; name: string }[]
  notBuilt: string[]
}
export interface MapTicket {
  id: string
  kind: string
  goal: string
  rules: string[]
  after: string[]
  status: 'open' | 'done'
  feature?: string
  doneAt?: string
  coverage?: Record<string, MapCoverage>
}
export interface MapFeature {
  name: string
  rules: string[]
  agent: boolean
  import: boolean
}
export interface MapState {
  version: 1
  destination: string
  startedAt: string
  /** `start --app`: the build begins with the setup phase. */
  setup: boolean
  unattended: boolean
  /** `start --stage N`: the design stage it builds, else absent. */
  stage?: number
  owner: string | null
  phase: string
  rules: MapRule[]
  decisions: { text: string; at: string }[]
  features: MapFeature[]
  tickets: MapTicket[]
  steps: {
    integrate: string | null
    walk: { sentence: string; answer: string }[]
    report: string | null
    /** A `said` was recorded after the start: the person's own answer is in the request. */
    asked?: boolean
  }
  finishedAt?: string
  stoppedAt?: string
  stopReason?: string
}

export function buildOpen(root: string): boolean
export function readState(root: string): MapState | null
export function writeAtomic(file: string, text: string): void
export function writeState(root: string, state: MapState): void
export function withLock<T>(
  root: string,
  fn: () => T,
  options?: { staleMs?: number; waitMs?: number; now?: () => number }
): T
export function updateState(
  root: string,
  change: (state: MapState) => MapState | null | undefined
): MapState | null | undefined
export function appendRequest(
  root: string,
  words: string,
  options?: { at?: string; first?: boolean }
): void
export function readRequest(root: string): string
export function writeReport(root: string, name: string, text: string): void
export function slugOf(text: string): string
export function archiveBuild(root: string, state: MapState, options?: { date?: Date }): string
export function ago(iso: string, now?: number): string
export function openBuildLine(state: MapState, now?: number): string
export function ruleCoverage(state: MapState): {
  tests: Map<string, { file: string; name: string }[]>
  reasons: Map<string, string[]>
}
export function statusLine(state: MapState): string
