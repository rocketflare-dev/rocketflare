/**
 * The record behind `pnpm test --failed`: what the last full run (or the last `--failed` run) of
 * this checkout left failing, per step, so the next run can repeat only that. Pure: test.mjs reads
 * and writes the file, this module decides what goes in it and what a re-run runs
 * (`packages/kit-tools/tests/config/test-record.test.ts`).
 *
 * A web step runs vitest with a json reporter beside the default one (`withResultsReporter`); its
 * failed files are kept repo-relative, so a record still means the same files in another worktree
 * of the same tree (`pnpm ci:local --failed` copies a job's record into its next worktree). A step
 * that failed outside any test file (a crash, an unhandled error), a step with no file list (the
 * other packages) and a step the run never reached are kept whole: `--failed` runs them as they
 * were.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { resolveTarget, vitest, WEB_DIR } from './internal/test-plan.mjs'

/** Where a checkout keeps its record, relative to its root (git-ignored). */
export const RECORD_FILE = '.test-results/last-failed.json'
export const RECORD_VERSION = 1

/**
 * Stands for the repository root in a recorded command: a step narrowed by `TEST_FILES_FROM` names
 * its files by absolute path, and the record may be read in another worktree.
 */
const ROOT_MARK = '<root>/'
const swapPrefix = (command, from, to) =>
  command.map(arg => (arg.startsWith(from) ? `${to}${arg.slice(from.length)}` : arg))

/**
 * `command` with vitest's json reporter writing to `file` beside the default reporter (and the
 * GitHub annotations reporter on Actions, which an explicit `--reporter` would otherwise drop).
 * @param {string[]} command
 * @param {string} file absolute
 * @param {{ githubActions?: boolean }} [options]
 */
export function withResultsReporter(command, file, { githubActions = false } = {}) {
  return [
    ...command,
    '--reporter=default',
    ...(githubActions ? ['--reporter=github-actions'] : []),
    '--reporter=json',
    `--outputFile.json=${file}`,
  ]
}

/**
 * The failed test files in a vitest json report, repo-relative and sorted. A file fails when a
 * test in it fails or it fails to load or a hook in it fails (`status: 'failed'`).
 * @param {unknown} report the parsed `--reporter=json` output
 * @param {string} root the repository root
 */
export function failedFilesOf(report, root) {
  const results = /** @type {{ testResults?: { name?: string, status?: string }[] }} */ (report)
    ?.testResults
  if (!Array.isArray(results)) return []
  const files = results
    .filter(r => r?.status === 'failed' && typeof r.name === 'string')
    .map(r => path.relative(root, path.resolve(root, /** @type {string} */ (r.name))))
  return [...new Set(files)].sort()
}

/**
 * How one step spent its time, in three parts: `startup` from the spawn to vitest's start (the
 * json report's `startTime`, when it prints `RUN`: vitest itself and the config, evaluated once
 * per project), `setup` from there to the first test file's start (global setup, the workers, the
 * first file's imports), `files` the rest. A step with no report (the other packages, an
 * interrupted run) has `total` only; a report with no file in the step, `startup` too.
 * @param {unknown} report the parsed `--reporter=json` output, or null
 * @param {{ started: number, ended: number }} at epoch milliseconds around the spawn
 * @returns {{ total: number, startup?: number, setup?: number, files?: number }} milliseconds
 */
export function stepTiming(report, { started, ended }) {
  const total = Math.max(0, ended - started)
  const within = t => typeof t === 'number' && t >= started && t <= ended
  const r = /** @type {{ startTime?: unknown, testResults?: { startTime?: unknown }[] }} */ (report)
  if (!within(r?.startTime)) return { total }
  const begun = /** @type {number} */ (r.startTime)
  const starts = Array.isArray(r.testResults)
    ? /** @type {number[]} */ (
        r.testResults.map(f => f?.startTime).filter(t => within(t) && t >= begun)
      )
    : []
  if (!starts.length) return { total, startup: begun - started }
  const first = Math.min(...starts)
  return { total, startup: begun - started, setup: first - begun, files: ended - first }
}

/** `stepTiming` as the summary prints it: `12.3s (startup 1.2s · setup 1.5s · files 9.6s)`. */
export function timingText({ total, startup, setup, files }) {
  const s = ms => `${(ms / 1000).toFixed(1)}s`
  const parts = [
    startup !== undefined && `startup ${s(startup)}`,
    setup !== undefined && `setup ${s(setup)}`,
    files !== undefined && `files ${s(files)}`,
  ].filter(Boolean)
  return parts.length ? `${s(total)} (${parts.join(' · ')})` : s(total)
}

/**
 * The record of one run.
 * @param {{
 *   plan: { target: string, suiteDriver: string, steps: { label: string, baseLabel?: string, selected?: string[], cwd: string, command: string[], env: Record<string, string>, projects?: string[] }[] },
 *   results: ({ status: 'passed' } | { status: 'failed', files: string[] } | { status: 'not-run' })[],
 *   root: string,
 *   testKitPackages?: string | null,
 *   at?: string,
 * }} input `results[i]` is the outcome of `plan.steps[i]`; `root` is the repository root
 */
export function buildRecord({
  plan,
  results,
  root,
  testKitPackages = null,
  at = new Date().toISOString(),
}) {
  const steps = []
  plan.steps.forEach((step, i) => {
    const result = results[i] ?? { status: 'not-run' }
    if (result.status === 'passed') return
    // A `--failed` run's narrowed step that failed outside a file, or never ran, keeps its
    // narrowing (`selected`): what is left to prove is those files, not the whole step.
    const failed = result.status === 'failed' && step.projects ? result.files : []
    const files = failed.length ? failed : (step.selected ?? [])
    steps.push({
      label: step.baseLabel ?? step.label,
      status: result.status,
      cwd: step.cwd,
      command: swapPrefix(step.command, `${root}/`, ROOT_MARK),
      env: step.env,
      projects: step.projects ?? null,
      files,
    })
  })
  return {
    version: RECORD_VERSION,
    recordedAt: at,
    target: plan.target,
    suiteDriver: plan.suiteDriver,
    testKitPackages: testKitPackages || null,
    steps,
  }
}

/** Whether `value` is a record this version reads. */
export function isRecord(value) {
  const r = /** @type {{ version?: unknown, steps?: unknown }} */ (value)
  return Boolean(r && r.version === RECORD_VERSION && Array.isArray(r.steps))
}

/**
 * What `pnpm test --failed` runs: each recorded step narrowed to its failed files, or whole.
 * @param {Record<string, string | undefined>} env
 * @param {unknown} record the parsed record file, or null when there is none
 * @param {{ root: string, exists?: (absolute: string) => boolean }} where the root makes the
 *   recorded files absolute for vitest; a recorded file that is gone is dropped, and said

 * @returns {import('./internal/test-plan.mjs').TestPlan | { nothing: string } | { error: string }}
 */
export function planFailed(env, record, { root, exists = existsSync }) {
  if (record == null) {
    return {
      error: `no recorded run in ${RECORD_FILE}: run \`pnpm test\` first (a full run records what fails)`,
    }
  }
  if (!isRecord(record)) {
    return { error: `${RECORD_FILE} is not a record this version reads: run \`pnpm test\`` }
  }
  const resolved = resolveTarget(env)
  if ('error' in resolved) return resolved
  if (resolved.target !== record.target) {
    return {
      error: `the recorded run was on a ${record.target} target, this one is ${resolved.target}: run \`pnpm test\``,
    }
  }
  const notes = []
  const recorded = record.steps.flatMap(s => {
    const kept = s.files.filter(f => exists(path.join(root, f)))
    for (const f of s.files.filter(f => !kept.includes(f))) notes.push(`${f}: gone, not re-run`)
    // Every file the step was narrowed to is gone: nothing of it is left to run.
    if (s.files.length > 0 && kept.length === 0) return []
    return [{ ...s, files: kept }]
  })
  if (recorded.length === 0) {
    return {
      nothing: `nothing failed in the last recorded run (${record.recordedAt})${notes.length ? ` that still exists (${notes.join('; ')})` : ''}`,
    }
  }
  // The recorded run's package tests: TEST_KIT_PACKAGES decides which files the projects collect.
  const kitPackages =
    record.testKitPackages && !env.TEST_KIT_PACKAGES
      ? { TEST_KIT_PACKAGES: record.testKitPackages }
      : {}
  const steps = recorded.map(s => {
    const narrowed = s.projects && s.files.length > 0
    const why =
      s.status === 'not-run'
        ? 'whole: the run stopped before it'
        : narrowed
          ? `${s.files.length} failed file(s)`
          : 'whole: it failed outside any test file'
    return {
      label: `${s.label} — ${why}`,
      baseLabel: s.label,
      ...(narrowed ? { selected: s.files } : {}),
      cwd: s.cwd,
      command: narrowed
        ? vitest(
            s.projects,
            s.files.map(f => path.join(root, f))
          )
        : swapPrefix(s.command, ROOT_MARK, `${root}/`),
      ...(s.projects ? { projects: s.projects } : {}),
      env: { ...s.env, ...kitPackages },
    }
  })
  const files = recorded.reduce((n, s) => n + s.files.length, 0)
  const whole = recorded.filter(s => !(s.projects && s.files.length > 0)).length
  return {
    target: resolved.target,
    suiteDriver: record.suiteDriver,
    compose: resolved.target === 'local' && steps.some(s => s.cwd === WEB_DIR),
    banner:
      `test target: ${resolved.target}, --failed: ${files} file(s) and ` +
      `${whole} whole step(s) from the run of ${record.recordedAt}` +
      (kitPackages.TEST_KIT_PACKAGES
        ? ` (TEST_KIT_PACKAGES=${kitPackages.TEST_KIT_PACKAGES}, as recorded)`
        : ''),
    steps,
    notes,
  }
}
