/**
 * `pnpm test --failed` (`src/gate/test-record.mjs`): a run records the failed files of
 * each step, and a re-run runs exactly those, in their step's projects and driver; what failed
 * outside any file, or never ran, re-runs whole.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TestPlan } from '../../src/gate/internal/test-plan.d.mts'
import { planTests, WEB_DIR } from '../../src/gate/internal/test-plan.mjs'
import {
  buildRecord,
  failedFilesOf,
  isRecord,
  planFailed,
  stepTiming,
  timingText,
  withResultsReporter,
} from '../../src/gate/test-record.mjs'

const ROOT = '/repo'
const everything = () => true

function fullPlan(fixture = false): TestPlan {
  const p = planTests({}, { kitOnly: false, fixture })
  if ('error' in p) throw new Error(p.error)
  return p
}

function rerun(record: unknown, env = {}, exists = everything): TestPlan {
  const p = planFailed(env, record, { root: ROOT, exists })
  if ('error' in p || 'nothing' in p) throw new Error(JSON.stringify(p))
  return p
}

const projectsOf = (command: string[]) =>
  command.flatMap((a, i) => (command[i - 1] === '--project' ? [a] : []))

describe('the record', () => {
  it("adds vitest's json reporter beside the default one (and GitHub's on Actions)", () => {
    expect(withResultsReporter(['vitest', 'run'], '/tmp/r.json')).toEqual([
      'vitest',
      'run',
      '--reporter=default',
      '--reporter=json',
      '--outputFile.json=/tmp/r.json',
    ])
    expect(withResultsReporter([], '/x', { githubActions: true })).toContain(
      '--reporter=github-actions'
    )
  })

  it('reads the failed files from the json report, repo-relative', () => {
    const report = {
      testResults: [
        { name: '/repo/apps/web/tests/api/a.test.ts', status: 'failed' },
        { name: '/repo/apps/web/tests/api/b.test.ts', status: 'passed' },
        { name: '/repo/packages/kit-core/tests/api/c.test.ts', status: 'failed' },
      ],
    }
    expect(failedFilesOf(report, ROOT)).toEqual([
      'apps/web/tests/api/a.test.ts',
      'packages/kit-core/tests/api/c.test.ts',
    ])
    expect(failedFilesOf(null, ROOT)).toEqual([])
  })

  it('keeps the failed and the unreached steps; a passed run records nothing', () => {
    const plan = fullPlan()
    const passed = buildRecord({
      plan,
      root: ROOT,
      results: plan.steps.map(() => ({ status: 'passed' })),
    })
    expect(isRecord(passed)).toBe(true)
    expect(passed.steps).toEqual([])

    const r = buildRecord({
      root: ROOT,
      plan,
      results: [
        { status: 'passed' },
        { status: 'failed', files: ['apps/web/tests/api/a.test.ts'] },
      ],
      testKitPackages: 'kit-mcp',
    })
    expect(r.testKitPackages).toBe('kit-mcp')
    expect(r.steps.map(s => [s.status, s.files.length])).toEqual([
      ['failed', 1],
      ['not-run', 0],
    ])
  })
})

describe('pnpm test --failed', () => {
  const plan = fullPlan(true)
  const record = buildRecord({
    root: ROOT,
    plan,
    results: [
      { status: 'failed', files: [] }, // the other packages: no file list
      { status: 'failed', files: ['apps/web/tests/api/a.test.ts'] },
      { status: 'failed', files: [] }, // crashed outside any file
      // the packages' two steps never ran
    ],
    testKitPackages: 'all',
  })

  it('runs each failed file in its own step, projects and driver; the rest whole', () => {
    const p = rerun(record)
    expect(p.steps).toHaveLength(5)
    const [others, api, isolated, unreached] = p.steps
    expect(others.command).toEqual(plan.steps[0].command)
    expect(api.command).toEqual([
      ...plan.steps[1].command,
      path.join(ROOT, 'apps/web/tests/api/a.test.ts'),
    ])
    expect(projectsOf(api.command)).toEqual(['api', 'api-isolated', 'api-fixtures', 'driver'])
    expect(api.env.DATABASE_DRIVER).toBe('postgres')
    expect(isolated.command).toEqual(plan.steps[2].command)
    expect(isolated.label).toMatch(/whole: it failed outside any test file/)
    expect(unreached.command).toEqual(plan.steps[3].command)
    expect(unreached.label).toMatch(/whole: the run stopped before it/)
    expect(p.compose).toBe(true)
  })

  it('carries the recorded TEST_KIT_PACKAGES unless this run names its own', () => {
    expect(rerun(record).steps[1].env.TEST_KIT_PACKAGES).toBe('all')
    expect(rerun(record, { TEST_KIT_PACKAGES: 'kit-mcp' }).steps[1].env.TEST_KIT_PACKAGES).toBe(
      undefined
    )
  })

  it('records a re-run under the original labels, keeping a narrowed step narrowed', () => {
    const p = rerun(record)
    const again = buildRecord({
      root: ROOT,
      plan: p,
      results: [
        { status: 'passed' },
        { status: 'failed', files: [] }, // the narrowed api step crashed: still those files
        { status: 'passed' },
        { status: 'passed' },
        { status: 'passed' },
      ],
    })
    expect(again.steps).toHaveLength(1)
    expect(again.steps[0].label).toBe(plan.steps[1].label)
    expect(again.steps[0].files).toEqual(['apps/web/tests/api/a.test.ts'])
  })

  it('runs nothing when nothing failed, and drops a recorded file that is gone', () => {
    expect(planFailed({}, { ...record, steps: [] }, { root: ROOT })).toMatchObject({
      nothing: expect.stringMatching(/nothing failed/),
    })
    const onlyApi = { ...record, steps: [record.steps[1]] }
    expect(planFailed({}, onlyApi, { root: ROOT, exists: () => false })).toMatchObject({
      nothing: expect.stringMatching(/a\.test\.ts: gone/),
    })
  })

  it('refuses with no record, an unreadable one, or another target', () => {
    expect(planFailed({}, null, { root: ROOT })).toMatchObject({
      error: expect.stringMatching(/run `pnpm test` first/),
    })
    expect(planFailed({}, { version: 0 }, { root: ROOT })).toMatchObject({
      error: expect.any(String),
    })
    const branch = {
      TEST_DATABASE_BRANCH: 'gate-ab12cd-1',
      DATABASE_URL: 'postgresql://o:p@ep-x.neon.tech/db',
    }
    expect(planFailed(branch, record, { root: ROOT })).toMatchObject({
      error: expect.stringMatching(/local target/),
    })
  })

  it('needs the database only for a web step', () => {
    const othersOnly = { ...record, steps: [record.steps[0]] }
    expect(rerun(othersOnly).compose).toBe(false)
    expect(rerun(othersOnly).steps[0].cwd).not.toBe(WEB_DIR)
  })
})

describe("a step's time", () => {
  const at = { started: 1_000, ended: 11_000 }

  it("splits at vitest's start and at the first test file's", () => {
    const report = {
      startTime: 2_000,
      testResults: [{ startTime: 4_000 }, { startTime: 3_500 }, { startTime: 9_000 }],
    }
    expect(stepTiming(report, at)).toEqual({
      total: 10_000,
      startup: 1_000,
      setup: 1_500,
      files: 7_500,
    })
    expect(timingText(stepTiming(report, at))).toBe(
      '10.0s (startup 1.0s · setup 1.5s · files 7.5s)'
    )
  })

  it('says what it can: the total with no report, the startup with no file in the step', () => {
    expect(stepTiming(null, at)).toEqual({ total: 10_000 })
    expect(stepTiming({ startTime: 500, testResults: [] }, at)).toEqual({ total: 10_000 })
    expect(stepTiming({ startTime: 2_000, testResults: [{ startTime: 500 }, {}] }, at)).toEqual({
      total: 10_000,
      startup: 1_000,
    })
    expect(timingText({ total: 2_340 })).toBe('2.3s')
    expect(timingText({ total: 2_340, startup: 1_000 })).toBe('2.3s (startup 1.0s)')
  })
})

describe('a record read in another worktree', () => {
  it('re-runs a step it never reached over that worktree’s files', () => {
    const plan = fullPlan(true)
    const [step, ...rest] = plan.steps
    if (!step) throw new Error('no step')
    const narrowed = { ...step, command: [...step.command, `${ROOT}/apps/web/tests/a.test.ts`] }
    const record = buildRecord({
      root: ROOT,
      plan: { ...plan, steps: [narrowed, ...rest] },
      results: [{ status: 'not-run' }, ...rest.map(() => ({ status: 'passed' as const }))],
    })
    expect(JSON.stringify(record)).not.toContain(`${ROOT}/`)
    const again = planFailed({}, record, { root: '/elsewhere', exists: everything })
    if (!('steps' in again)) throw new Error(JSON.stringify(again))
    expect(again.steps[0]?.command).toEqual([
      ...step.command,
      '/elsewhere/apps/web/tests/a.test.ts',
    ])
  })
})
