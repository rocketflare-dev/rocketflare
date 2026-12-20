/**
 * Hand-written types for `test-record.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/test-record.test.ts` typechecks against this.
 */
import type { TestPlan, TestStep } from './internal/test-plan.mjs'

type Env = Record<string, string | undefined>

export const RECORD_FILE: string
export const RECORD_VERSION: 1

export interface RecordedStep {
  label: string
  status: 'failed' | 'not-run'
  cwd: string
  command: string[]
  env: Record<string, string>
  projects: string[] | null
  /** Repo-relative; empty means the step re-runs whole. */
  files: string[]
}

export interface TestRecord {
  version: 1
  recordedAt: string
  target: string
  suiteDriver: string
  testKitPackages: string | null
  steps: RecordedStep[]
}

export type StepResult =
  | { status: 'passed' }
  | { status: 'failed'; files: string[] }
  | { status: 'not-run' }

export function withResultsReporter(
  command: string[],
  file: string,
  options?: { githubActions?: boolean }
): string[]
export function failedFilesOf(report: unknown, root: string): string[]
export interface StepTiming {
  /** Milliseconds from the spawn to the exit. */
  total: number
  /** To vitest's start (`RUN`): vitest and its config. Absent without a report. */
  startup?: number
  /** From there to the first test file's start: global setup, workers. Absent without a file. */
  setup?: number
  /** The first test file's start to the exit. */
  files?: number
}
export function stepTiming(report: unknown, at: { started: number; ended: number }): StepTiming
export function timingText(timing: StepTiming): string
export function buildRecord(input: {
  plan: { target: string; suiteDriver: string; steps: TestStep[] }
  results: StepResult[]
  root: string
  testKitPackages?: string | null
  at?: string
}): TestRecord
export function isRecord(value: unknown): value is TestRecord
export function planFailed(
  env: Env,
  record: unknown,
  where: { root: string; exists?: (absolute: string) => boolean }
): TestPlan | { nothing: string } | { error: string }
