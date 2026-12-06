/**
 * `pnpm ci:local` (scripts/ci-local.mjs) runs every job a pull request runs in CI, read from the
 * workflow files. Pinned here: every such job is either one it runs or one it names with the
 * reason it does not, and every step it runs is mapped — so a new CI job or step cannot land
 * without the local runner knowing how to run it, and no table entry outlives the step it was for.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseYaml } from '../../../../packages/kit-tools/src/repository/yaml-lite.mjs'
import {
  failingLines,
  gateFailedSteps,
  type JobContext,
  jobCondition,
  jobSkipReason,
  materializeStep,
  mergeCiRecord,
  planRerun,
  planWorkflows,
  rerunSteps,
  rewrite,
  runsGate,
  selectJobs,
  triggersOnPullRequest,
  unusedEntries,
} from '../../../../scripts/lib/ci-local.mjs'
import {
  changedFiles,
  PLUGINS_JOB_PATHS,
  pluginsJobVerdict,
} from '../../../../scripts/lib/plugins-job.mjs'
import { PLUGINS_GATE_SCRIPT, runPluginsGate } from '../../../../scripts/release.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const DIR = path.join(REPO_ROOT, '.github/workflows')
const WORKFLOWS = readdirSync(DIR)
  .filter(f => /\.ya?ml$/.test(f))
  .map(file => ({ file, text: readFileSync(path.join(DIR, file), 'utf8') }))

const ctx = (over: Partial<JobContext> = {}): JobContext => ({
  base: 'abc123',
  ciPluginCount: 2,
  tempDir: '/tmp/job',
  outputFile: '/tmp/job/github-output',
  testPort: 5433,
  databaseName: db => `${db}_deadbeef`,
  databases: new Set(),
  ...over,
})

/** A one-job pull-request workflow around `steps` (YAML lines at step indent). */
const workflow = (steps: string, jobExtra = '') => ({
  file: 'x.yml',
  text: `name: X\non:\n  pull_request:\njobs:\n  j:\n    runs-on: ubuntu-latest\n${jobExtra}    steps:\n${steps}`,
})

describe('the committed workflows', () => {
  const plan = planWorkflows(WORKFLOWS)

  it('hold nothing the local runner cannot map', () => {
    expect(plan.problems).toEqual([])
  })

  it('every pull-request job is run locally or skipped with a reason', () => {
    const expected = WORKFLOWS.flatMap(({ file, text }) => {
      const doc = parseYaml(text)
      return triggersOnPullRequest(doc) ? Object.keys(doc.jobs).map(id => `${file}#${id}`) : []
    })
    const covered = [...plan.runnable, ...plan.skipped].map(j => j.key)
    expect(covered.sort()).toEqual(expected.sort())
    for (const s of plan.skipped) expect(s.reason.length).toBeGreaterThan(20)
    // The jobs a kit pull request is gated on are all among the runnable.
    expect(plan.runnable.map(j => j.key)).toEqual(
      expect.arrayContaining(['ci.yml#gate', 'kit.yml#kit-checks', 'kit.yml#plugins'])
    )
  })

  it('every table entry is still used by a step', () => {
    expect(unusedEntries(plan.used)).toEqual([])
  })

  it("points CI's test database at the worktree's own, and the plugins job runs when CI would", () => {
    const plugins = plan.runnable.find(j => j.id === 'plugins')
    expect(plugins).toBeDefined()
    if (!plugins) return
    expect(jobCondition(plugins, ctx())).toBe(true)
    expect(jobCondition(plugins, ctx({ ciPluginCount: 0 }))).toBe(false)
    expect(jobSkipReason(plugins, ctx({ ciPluginCount: 0 }))).toMatch(/no CI plugins/)
    // The path rule, as kit-checks' `plugins` output gives it in CI.
    const skipped = ctx({ pluginsJob: { run: false, reason: 'no plugin path changed' } })
    expect(jobCondition(plugins, skipped)).toBe(false)
    expect(jobSkipReason(plugins, skipped)).toMatch(/no plugin path changed.*--plugins/)
    expect(jobCondition(plugins, ctx({ pluginsJob: { run: true, reason: 'x' } }))).toBe(true)
    const scripts = plugins.steps.filter(s => s.kind === 'run').map(s => materializeStep(s, ctx()))
    const all = scripts.map(s => `${s.script}\n${JSON.stringify(s.env)}`).join('\n')
    expect(all).not.toMatch(/localhost:5433\/rocketflare_test\b(?!_)/)
    expect(all).toContain('localhost:5433/rocketflare_test_deadbeef')
    expect(all).not.toMatch(/docker compose .* up -d --wait/)
  })
})

describe('planWorkflows refuses what it cannot map', () => {
  it('an unknown action', () => {
    const { problems } = planWorkflows([workflow('      - uses: actions/upload-artifact@v4\n')])
    expect(problems.join('\n')).toMatch(/action `actions\/upload-artifact` is not mapped/)
  })

  it('an unknown expression', () => {
    const { problems } = planWorkflows([workflow(`      - run: echo $\{{ github.sha }}\n`)])
    expect(problems.join('\n')).toMatch(/expression `\$\{\{ github\.sha \}\}` is not mapped/)
  })

  it('an unknown runner variable', () => {
    const { problems } = planWorkflows([workflow('      - run: echo "$GITHUB_STEP_SUMMARY"\n')])
    expect(problems.join('\n')).toMatch(/`\$GITHUB_STEP_SUMMARY` is not mapped/)
  })

  it('an unknown workflow command', () => {
    const { problems } = planWorkflows([workflow('      - run: echo "::add-mask::x"\n')])
    expect(problems.join('\n')).toMatch(/`::add-mask::` is not mapped/)
  })

  it('a job key or step key it does not handle', () => {
    const { problems } = planWorkflows([
      workflow(
        '      - run: echo hi\n        working-directory: apps/web\n',
        '    services:\n      pg:\n        image: postgres\n'
      ),
    ])
    expect(problems.join('\n')).toMatch(/job key `services`/)
    expect(problems.join('\n')).toMatch(/step key `working-directory`/)
  })

  it('but ignores a workflow a pull request does not trigger', () => {
    const text =
      'name: T\non:\n  push:\n    tags: ["*"]\njobs:\n  j:\n    steps:\n      - uses: foo/bar@v1\n'
    expect(planWorkflows([{ file: 't.yml', text }])).toMatchObject({ runnable: [], problems: [] })
  })
})

describe('the local mapping', () => {
  it("rewrites every CI test database URL to the worktree's own and records it", () => {
    const c = ctx()
    const out = rewrite(
      "printf 'DATABASE_URL=postgresql://test:test@localhost:5433/my_app_test\\n' > .dev.vars",
      c
    )
    expect(out.text).toContain('postgresql://test:test@localhost:5433/my_app_test_deadbeef')
    expect(out.applied).toEqual(['test-database'])
    expect([...(c.databases ?? [])]).toEqual(['my_app_test_deadbeef'])
  })

  it('substitutes the base expression and sets the runner variables', () => {
    const step = {
      label: 'note',
      kind: 'run' as const,
      why: null,
      run: 'node release-check.mjs --base "$BASE" > "$RUNNER_TEMP/x"',
      env: {
        BASE: `$\{{ github.event.pull_request.base.sha || github.event.before || 'HEAD~1' }}`,
      },
    }
    const out = materializeStep(step, ctx())
    expect(out.env).toMatchObject({
      BASE: 'abc123',
      RUNNER_TEMP: '/tmp/job',
      GITHUB_OUTPUT: '/tmp/job/github-output',
    })
  })

  it('selects jobs by id and names an unknown one', () => {
    const { runnable } = planWorkflows(WORKFLOWS)
    expect(selectJobs(runnable, [])).toEqual({ jobs: runnable })
    expect(selectJobs(runnable, ['nope'])).toEqual({ error: 'unknown job(s): nope' })
  })

  it('shows the error lines of a failed step, else its tail', () => {
    expect(failingLines('ok\n\x1b[31m✖ pnpm test: api failed\x1b[0m\nmore')).toEqual([
      '✖ pnpm test: api failed',
    ])
    expect(failingLines('a\nb\nc', 2)).toEqual(['b', 'c'])
  })
})

describe('ci:local --failed', () => {
  const { runnable } = planWorkflows(WORKFLOWS)
  const job = (id: string) => {
    const j = runnable.find(r => r.id === id)
    if (!j) throw new Error(`no job ${id}`)
    return j
  }
  const testRecord = { steps: [{ files: ['apps/web/tests/api/a.test.ts'] }, { files: [] }] }

  it('finds the gate step in every job that has one, as the re-run rewrites it', () => {
    for (const id of ['gate', 'renamed', 'examples-removed', 'exit', 'plugins']) {
      const gate = job(id).steps.filter(runsGate)
      expect(gate, id).toHaveLength(1)
      const rewritten = rerunSteps(job(id)).filter(s => s.seedRecord)
      expect(rewritten.map(s => s.run)).toEqual([
        String(gate[0].run)
          .trim()
          .replace(/pnpm gate$/, 'pnpm gate --failed test build'),
      ])
      // Every other step, the setup included, runs as written.
      expect(rerunSteps(job(id)).filter(s => !s.seedRecord)).toEqual(
        job(id).steps.filter(s => !runsGate(s))
      )
    }
    expect(rerunSteps(job('exit')).find(s => s.seedRecord)?.run).toBe(
      'TEST_KIT_PACKAGES=all TEST_FILES_FROM="$RUNNER_TEMP/copy-tests.txt" pnpm gate --failed test build'
    )
  })

  it('never re-runs a job the plugins path rule skipped', () => {
    const skip = { status: 'skipped', failedStep: null, gateFailed: null, testRecord: null }
    const fail = { status: 'failed', failedStep: 'pnpm gate', gateFailed: ['lint'], testRecord }
    const skipped = planRerun({ jobs: { plugins: skip, gate: fail } }, runnable)
    if ('error' in skipped) throw new Error(skipped.error)
    expect(skipped.reruns.map(r => r.job.id)).toEqual(['gate'])
    expect(skipped.passed).toEqual(['plugins'])
  })

  it("reads which gate steps failed from the gate's own last line", () => {
    expect(gateFailedSteps('…\n✖ pnpm gate failed: test\n')).toEqual(['test'])
    expect(gateFailedSteps('✖ pnpm gate failed: lint, test')).toEqual(['lint', 'test'])
    expect(gateFailedSteps('Error: pnpm install failed')).toBeNull()
  })

  it('re-runs a job whose gate failed in its tests alone as setup + those tests; any other whole', () => {
    const record = {
      jobs: {
        gate: { status: 'failed', failedStep: 'pnpm gate', gateFailed: ['test'], testRecord },
        renamed: {
          status: 'failed',
          failedStep: 'pnpm gate',
          gateFailed: ['lint'],
          testRecord: null,
        },
        exit: {
          status: 'timed out',
          failedStep: 'pnpm install --frozen-lockfile',
          gateFailed: null,
          testRecord: null,
        },
        'examples-removed': {
          status: 'failed',
          failedStep: 'pnpm gate',
          gateFailed: ['test'],
          testRecord: null,
        },
        'kit-checks': { status: 'passed', failedStep: null, gateFailed: null, testRecord: null },
        plugins: { status: 'skipped', failedStep: null, gateFailed: null, testRecord: null },
      },
    }
    const plan = planRerun(record, runnable)
    if ('error' in plan) throw new Error(plan.error)
    expect(plan.passed.sort()).toEqual(['kit-checks', 'plugins'])
    const modes = Object.fromEntries(plan.reruns.map(r => [r.job.id, [r.mode, r.reason]]))
    expect(modes.gate).toEqual([
      'tests',
      'its tests: 1 failed file(s), 1 whole step(s), after its setup',
    ])
    expect(modes.renamed).toEqual(['whole', 'whole: failed at "pnpm gate" (gate: lint)'])
    expect(modes.exit[0]).toBe('whole')
    // The gate failed in its tests but `pnpm test` left no record (it failed before any step).
    expect(modes['examples-removed'][0]).toBe('whole')
    expect(planRerun(null, runnable)).toMatchObject({ error: expect.stringMatching(/first/) })
  })

  it('merges a run into the record: the jobs it ran replaced, the rest kept', () => {
    const before = mergeCiRecord(
      null,
      [
        {
          id: 'gate',
          status: 'failed',
          failedStep: 'pnpm gate',
          gateFailed: ['test'],
          testRecord,
          log: 'a',
        },
        {
          id: 'renamed',
          status: 'passed',
          failedStep: null,
          gateFailed: null,
          testRecord: null,
          log: 'b',
        },
      ],
      { head: 'h1', tree: 't1', at: 'then' }
    )
    const after = mergeCiRecord(
      before,
      [
        {
          id: 'gate',
          status: 'passed',
          failedStep: null,
          gateFailed: null,
          testRecord: null,
          log: 'c',
        },
      ],
      { head: 'h2', tree: 't2', at: 'now' }
    )
    expect(after).toMatchObject({ head: 'h2', tree: 't2', recordedAt: 'now' })
    expect(after.jobs.gate).toMatchObject({ status: 'passed', recordedAt: 'now' })
    expect(after.jobs.renamed).toMatchObject({ status: 'passed', recordedAt: 'then' })
    const rerun = planRerun(after, runnable)
    expect(rerun).toMatchObject({ reruns: [] })
  })
})

describe('the plugins job runs only when a change reaches a plugin', () => {
  it('a kit-sdk, kit-contracts or plugin-machinery change selects it', () => {
    for (const file of [
      'packages/kit-sdk/src/assembly.ts',
      'packages/kit-contracts/src/ai/agui.ts',
      'packages/kit-tools/src/plugins/internal/units.mjs',
      'packages/kit-tools/bin/plugin.mjs',
      'apps/web/src/plugins/server.ts',
      'docs/ledger/kit-core.json',
      'docs/plugin-api.md',
      '.github/ci-plugins.json',
      '.github/workflows/kit.yml',
      'scripts/default-plugins.mjs',
    ]) {
      expect(pluginsJobVerdict(['README.md', file]), file).toMatchObject({ run: true })
    }
    expect(pluginsJobVerdict(['packages/kit-sdk/src/a.ts']).matched).toEqual([
      'packages/kit-sdk/src/a.ts',
    ])
  })

  it('a docs-only or kit-ai change does not', () => {
    for (const changed of [
      ['docs/CONCEPTS.md', 'CONTRIBUTING.md'],
      ['packages/kit-ai/src/models/internal/resolve.ts'],
      ['packages/kit-tools/bin/gate.mjs', 'apps/web/src/api/index.ts'],
      [],
    ]) {
      const verdict = pluginsJobVerdict(changed)
      expect(verdict.run, changed.join(', ')).toBe(false)
      expect(verdict.reason).toMatch(/plugin path/)
    }
  })

  it('no base runs it: a missing, all-zero or unresolvable base fails open', () => {
    expect(pluginsJobVerdict(null)).toMatchObject({ run: true })
    expect(changedFiles(null, 'HEAD', { cwd: REPO_ROOT })).toBeNull()
    expect(
      changedFiles('0000000000000000000000000000000000000000', 'HEAD', { cwd: REPO_ROOT })
    ).toBeNull()
    expect(changedFiles('no-such-ref-for-ci-local', 'HEAD', { cwd: REPO_ROOT })).toBeNull()
    expect(changedFiles('HEAD', 'HEAD', { cwd: REPO_ROOT })).toEqual([])
  })

  it('every literal path in the list exists, so none outlives the file it named', () => {
    for (const p of PLUGINS_JOB_PATHS) {
      const literal = p.replace(/\/\*\*$/, '')
      if (literal.includes('*')) continue
      expect(existsSync(path.join(REPO_ROOT, literal)), p).toBe(true)
    }
  })
})

describe('a release runs the plugins job before the tag', () => {
  const kitDir = () => mkdtempSync(path.join(tmpdir(), 'rf-plugins-gate-'))

  it('runs `ci:local plugins` in the checkout and stops on a failure', () => {
    const calls: unknown[][] = []
    const passing = runPluginsGate({
      root: REPO_ROOT,
      say: () => {},
      run: (cmd, args, opts) => {
        calls.push([cmd, args, opts.cwd])
        return { status: 0 }
      },
    })
    expect(passing.ok).toBe(true)
    expect(calls).toEqual([
      [process.execPath, [path.join(REPO_ROOT, PLUGINS_GATE_SCRIPT), 'plugins'], REPO_ROOT],
    ])
    const failing = runPluginsGate({
      root: REPO_ROOT,
      say: () => {},
      run: () => ({ status: 1 }),
    })
    expect(failing.ok).toBe(false)
    expect(failing.lines[0]).toMatch(/the plugins gate failed .*nothing was written/)
  })

  it('a dry run says it would, and a checkout without the runner says it did not', () => {
    const never = () => {
      throw new Error('not run')
    }
    expect(runPluginsGate({ root: REPO_ROOT, dryRun: true, run: never })).toMatchObject({
      ok: true,
    })
    const dir = kitDir()
    try {
      const r = runPluginsGate({ root: dir, run: never })
      expect(r.ok).toBe(true)
      expect(r.lines[0]).toMatch(/plugins gate not run/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
