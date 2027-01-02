/**
 * Hand-written types for `test-plan.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/gate.test.ts` is what typechecks against this.
 */

export type TestTarget = 'local' | 'remote'
export type TestDriver = 'postgres' | 'neon'
type Env = Record<string, string | undefined>

export const DEFAULT_TEST_PORTS: Readonly<{ postgres: number }>
/** The host port `docker-compose.test.yml` publishes (the kit's when it does not say). */
export function testPorts(composeText: string, env?: Env): { postgres: number }
/** The port of `.env.test`'s `DATABASE_URL`, or null. */
export function envTestDatabasePort(envTestText: string, env?: Env): number | null
export const COMPOSE_FILE: string
export const WEB_DIR: string
export const TARGET_HINT: string

export function resolveTarget(
  env: Env
): { target: TestTarget; suiteDriver: TestDriver } | { error: string }

export interface TestStep {
  label: string
  /** Relative to the repository root. */
  cwd: string
  command: string[]
  /** The vitest projects a web step runs (absent for a step that is not one `vitest run`). */
  projects?: string[]
  /** `--failed`: the label the record keeps, without what the re-run says about it. */
  baseLabel?: string
  /** `--failed`: the repo-relative files a step was narrowed to. */
  selected?: string[]
  env: Record<string, string>
}

export interface TestPlan {
  target: TestTarget
  suiteDriver: TestDriver
  /** Start the compose database before the steps. */
  compose: boolean
  banner: string
  steps: TestStep[]
  notes: string[]
}

/** The config every web vitest run is handed (the test kit's, adding the always tier), from apps/web. */
export const VITEST_CONFIG: string
/** The package projects' config (the kit packages' tests over the fixture app), from apps/web. */
export const PKG_VITEST_CONFIG: string
/** Whether every one of `projects` is a package project (`pkg-*`). */
export function isPkgStep(projects: readonly string[]): boolean
/** `vitest <command>` in apps/web over the kit's config (or `config`), with `.env.test` loaded. */
export function vitestCommand(command: string, args?: string[], config?: string): string[]
/** `vitest run` over `projects` in apps/web with `.env.test` loaded; `extra` are files or filters. */
export function vitest(projects: string[], extra?: string[]): string[]
/** What a failed web step adds to vitest's own words (a `driver` run that found no file), or null. */
export function failureHint(step: Pick<TestStep, 'projects'>): string | null

/** The lane a step runs in: one test database each, or none. */
export type TestLane = 'app-db' | 'app' | 'kit-db' | 'kit'
export function laneOf(step: Pick<TestStep, 'projects'>): TestLane
/** Below this many cores the steps run one after another. */
export const PARALLEL_CORES: number
/** The vitest workers of each lane and the lane of a step, or null when the steps run in turn. */
export function laneWorkers(
  plan: { target: string; steps: Pick<TestStep, 'projects'>[] },
  machine: { cores: number; kitOnly: boolean; env?: Env }
): {
  /** By lane: a `TestLane` each, or `db` and `none` where the cores are too few for that. */
  workers: Record<string, number>
  laneOf(step: Pick<TestStep, 'projects'>): string
} | null

export const SUITES: Record<'api' | 'ui' | 'config' | 'driver' | 'kit-only' | 'pkg', string[]>

export function planTests(
  env: Env,
  tree: {
    kitOnly: boolean
    webOnly?: boolean
    fixture?: boolean
  }
): TestPlan | { error: string }

export function planSuites(
  env: Env,
  input: {
    suites: string[]
    files: string[]
    kitOnly: boolean
    fixture?: readonly string[]
  }
): TestPlan | { error: string }

export function planSelectedTests(
  env: Env,
  selection: {
    projects: Record<string, string[]>
    packages: string[]
  }
): TestPlan | { error: string }

/** `TEST_FILES_FROM`: the variable naming a file of test paths and globs that narrows a full run. */
export const TEST_FILES_ENV: string
/** The patterns of a `TEST_FILES_FROM` file: one path or glob a line, comments and blanks dropped. */
export function parseTestList(text: string): string[]
/** A full run narrowed to the listed web test files, with the other packages first. */
export function planListedTests(
  env: Env,
  input: {
    all: { file: string; project: string }[]
    patterns: string[]
    root: string
  }
): TestPlan | { error: string }
