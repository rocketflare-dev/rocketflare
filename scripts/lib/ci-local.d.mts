/** Hand-written types for `ci-local.mjs` (no `allowJs`). */
export interface PlannedStep {
  label: string
  kind: 'setup' | 'skip' | 'run'
  why: string | null
  run?: string
  env?: Record<string, string>
  requires?: string | null
  shell?: string | null
}
export interface PlannedJob {
  key: string
  id: string
  file: string
  workflowName: string
  name: string
  if: string | null
  needs: string[]
  timeoutMinutes: number
  steps: PlannedStep[]
}
export interface SkippedJob {
  key: string
  id: string
  file: string
  name: string
  reason: string
}
export interface JobContext {
  base: string
  ciPluginCount: number
  tempDir: string
  outputFile: string
  testPort: number
  databaseName: (db: string) => string
  databases?: Set<string>
  /**
   * Each copy job's path verdict (`jobVerdicts` in `scripts/lib/job-paths.mjs`), forced to
   * `run: true` for a job the run names or forces; a job absent here runs.
   */
  jobPaths?: Partial<Record<string, { run: boolean; reason: string }>>
  /** The plugins job's verdict alone, read when `jobPaths` has none for it; absent = it runs. */
  pluginsJob?: { run: boolean; reason: string }
}
export function triggersOnPullRequest(doc: unknown): boolean
export const SKIPPED_JOBS: Record<string, string>
export const SETUP_ACTIONS: Record<string, string>
export const STEP_OVERRIDES: Record<
  string,
  { skip?: string; run?: string; requires?: string; why?: string }
>
export const EXPRESSIONS: Record<
  string,
  { why: string; value: (ctx: JobContext) => unknown; reason?: (ctx: JobContext) => string }
>
export const RUNNER_VARIABLES: Record<string, { why: string; value: (ctx: JobContext) => string }>
export const WORKFLOW_COMMANDS: string[]
export function planWorkflows(workflows: { file: string; text: string }[]): {
  runnable: PlannedJob[]
  skipped: SkippedJob[]
  problems: string[]
  used: Set<string>
}
export function unusedEntries(used: Set<string>): string[]
export function rewrite(text: string, ctx: JobContext): { text: string; applied: string[] }
export function jobCondition(job: PlannedJob, ctx: JobContext): boolean
export function jobSkipReason(job: PlannedJob, ctx: JobContext): string
export function materializeStep(
  step: PlannedStep,
  ctx: JobContext
): { script: string; env: Record<string, string>; applied: string[] }
export function selectJobs(
  runnable: PlannedJob[],
  selected: string[]
): { jobs: PlannedJob[] } | { error: string }
export function failingLines(output: string, max?: number): string[]
export function formatDuration(ms: number): string

export const CI_RECORD_FILE: string
export interface CiRecordEntry {
  status: string
  failedStep: string | null
  gateFailed: string[] | null
  testRecord: { steps?: { files: string[] }[] } | null
  log?: string
  recordedAt?: string
}
export interface CiRecord {
  version: 1
  recordedAt: string
  head: string
  tree: string
  jobs: Record<string, CiRecordEntry>
}
export function runsGate(step: PlannedStep | undefined): boolean
export function gateFailedSteps(output: string): string[] | null
export function mergeCiRecord(
  previous: { jobs?: Record<string, CiRecordEntry> } | null,
  results: {
    id: string
    status: string
    failedStep: string | null
    gateFailed: string[] | null
    testRecord: unknown
    log: string
  }[],
  meta: { head: string; tree: string; at?: string }
): CiRecord
export interface Rerun {
  job: PlannedJob
  mode: 'tests' | 'whole'
  reason: string
  testRecord: CiRecordEntry['testRecord']
}
export function planRerun(
  record: { jobs?: Record<string, CiRecordEntry> } | null,
  runnable: PlannedJob[]
): { reruns: Rerun[]; passed: string[] } | { error: string }
export function rerunSteps(job: PlannedJob): (PlannedStep & { seedRecord?: boolean })[]
