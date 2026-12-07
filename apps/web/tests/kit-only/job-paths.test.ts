/**
 * When kit.yml's copy jobs run (scripts/lib/job-paths.mjs): one path rule per job, applied by
 * kit-checks in CI and by `pnpm ci:local` here. Pinned: every copy job in kit.yml has a rule and an
 * `if:` that reads it, every path a rule names exists, representative changes select the jobs they
 * can reach and no others, `exit` (which drops lint, typecheck and build) never runs without
 * `renamed`, and no base means every job runs. Kit-only: the rules, kit.yml and kitOnly go with
 * the rename.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseYaml } from '../../../../packages/kit-tools/src/repository/yaml-lite.mjs'
import { COPY_TESTS, WHOLE_GATE_JOBS } from '../../../../scripts/lib/copy-tests.mjs'
import {
  type CopyJob,
  changedFiles,
  JOB_PATHS,
  jobVerdict,
  jobVerdicts,
  kitOnlyGlobs,
} from '../../../../scripts/lib/job-paths.mjs'
import { pluginsJobVerdict } from '../../../../scripts/lib/plugins-job.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const KIT_ONLY = kitOnlyGlobs(REPO_ROOT)
const JOBS = Object.keys(JOB_PATHS) as CopyJob[]
const kitYml = parseYaml(readFileSync(path.join(REPO_ROOT, '.github/workflows/kit.yml'), 'utf8'))
const jobs = kitYml.jobs as Record<
  string,
  { if?: string; needs?: string | string[]; outputs?: Record<string, string> }
>

/** The jobs a change selects, sorted. */
const selected = (changed: string[]) =>
  Object.entries(jobVerdicts(changed, { kitOnly: KIT_ONLY }))
    .filter(([, v]) => v.run)
    .map(([job]) => job)
    .sort()

describe('every copy job in kit.yml has a path rule, and its if: reads it', () => {
  it('the rules name exactly the copy jobs (the ones copy-tests.mjs declares)', () => {
    expect([...JOBS].sort()).toEqual(
      [...Object.keys(WHOLE_GATE_JOBS), ...Object.keys(COPY_TESTS)].sort()
    )
  })

  it("each needs kit-checks and reads kit-checks' output for it, which the paths step writes", () => {
    const outputs = jobs['kit-checks']?.outputs ?? {}
    for (const job of JOBS) {
      expect(outputs[job], job).toBe(`\${{ steps.paths.outputs.${job} }}`)
      expect([jobs[job]?.needs].flat(), job).toContain('kit-checks')
      expect(jobs[job]?.if, job).toContain(`needs.kit-checks.outputs.${job} != 'false'`)
    }
    const checks = readFileSync(path.join(REPO_ROOT, '.github/workflows/kit.yml'), 'utf8')
    expect(checks).toContain('node scripts/job-paths.mjs --base "$BASE" --github-output')
  })

  it('each rule says what the job proves and why each path is there', () => {
    for (const job of JOBS) {
      const rule = JOB_PATHS[job]
      expect(rule.proves.length, job).toBeGreaterThan(40)
      for (const entry of [...rule.run, ...rule.skip]) expect(entry.why.length).toBeGreaterThan(5)
    }
  })

  it('every literal path a rule names exists, so none outlives the file it named', () => {
    for (const job of JOBS) {
      for (const entry of [...JOB_PATHS[job].run, ...JOB_PATHS[job].skip]) {
        if (!('glob' in entry)) continue
        const literal = entry.glob.replace(/\/\*\*$/, '')
        if (literal.includes('*')) continue
        expect(existsSync(path.join(REPO_ROOT, literal)), `${job}: ${entry.glob}`).toBe(true)
      }
    }
    // The kitOnly list the three rename jobs skip is the checkout's own, never empty.
    expect(KIT_ONLY).toContain('apps/web/tests/kit-only/**')
  })
})

describe('representative changes select the jobs they can reach', () => {
  const ALL = ['examples-removed', 'exit', 'plugins', 'renamed']
  const RENAME_JOBS = ['examples-removed', 'exit', 'renamed']
  const cases: [string, string[], string[]][] = [
    ['nothing changed', [], []],
    [
      'kit-only docs and tests (the rename deletes them)',
      [
        'docs/plans/hybrid-kit-1-0.md',
        'CONTRIBUTING.md',
        'docs/upgrades/unreleased/x.md',
        'apps/web/tests/kit-only/brand-values.test.ts',
        '.claude/rules/kit-maintainer.md',
      ],
      [],
    ],
    ["a kit-only script the jobs never run (ci:local's map)", ['scripts/lib/ci-local.mjs'], []],
    ['a shipped doc (a copy carries it, its guards read some)', ['docs/CONCEPTS.md'], RENAME_JOBS],
    ['a kit-core file', ['packages/kit-core/src/db/client.ts'], RENAME_JOBS],
    ['a kit-ai file', ['packages/kit-ai/src/models/internal/resolve.ts'], RENAME_JOBS],
    ['the rename', ['packages/kit-tools/bin/rename.mjs'], RENAME_JOBS],
    ['an example domain', ['apps/web/src/example-hr/server/routes.ts'], RENAME_JOBS],
    ['the examples recipe and the manifest', ['.rocketflare.json'], ALL],
    ['a kit-sdk file (a plugin imports it)', ['packages/kit-sdk/src/assembly.ts'], ALL],
    ['the published plugin API', ['docs/plugin-api.md'], ALL],
    ['a plugin barrel', ['apps/web/src/plugins/server.ts'], ALL],
    ['the plugin machinery', ['packages/kit-tools/src/plugins/internal/units.mjs'], ALL],
    ['the lockfile', ['pnpm-lock.yaml'], ALL],
    ['kit.yml itself', ['.github/workflows/kit.yml'], ALL],
    ['this rule', ['scripts/lib/job-paths.mjs'], ALL],
    ['the CI plugin list (kit-only)', ['.github/ci-plugins.json'], ['plugins']],
    ["the CI plugin list's reader (kit-only)", ['scripts/default-plugins.mjs'], ['plugins']],
    ['the copy test lists (kit-only)', ['scripts/lib/copy-tests.mjs'], ['exit', 'plugins']],
    ['ci.yml (shipped)', ['.github/workflows/ci.yml'], RENAME_JOBS],
    [
      'plugin-ci.yml (kit-only; plugin repositories run it)',
      ['.github/workflows/plugin-ci.yml'],
      [],
    ],
    ['the gate', ['packages/kit-tools/bin/gate.mjs'], RENAME_JOBS],
    ['a file no rule names', ['some-new-dir/x.ts'], RENAME_JOBS],
    [
      'a kit-only change beside a shipped one',
      ['docs/plans/hybrid-kit-1-0.md', 'apps/web/src/api/index.ts'],
      RENAME_JOBS,
    ],
  ]
  for (const [what, changed, expected] of cases) {
    it(what, () => {
      expect(selected(changed)).toEqual([...expected].sort())
    })
  }

  it('says why a job is skipped and what selected one', () => {
    const skipped = jobVerdict('renamed', ['CONTRIBUTING.md'], { kitOnly: KIT_ONLY })
    expect(skipped).toMatchObject({ run: false, matched: [] })
    expect(skipped.reason).toMatch(/kitOnly/)
    const ran = jobVerdict('plugins', ['README.md', 'packages/kit-sdk/src/a.ts'], {
      kitOnly: KIT_ONLY,
    })
    expect(ran).toMatchObject({ run: true, matched: ['packages/kit-sdk/src/a.ts'] })
    expect(jobVerdict('plugins', ['docs/CONCEPTS.md'], { kitOnly: KIT_ONLY }).reason).toMatch(
      /no changed file is on its paths/
    )
  })

  it("`ci:local`'s plugins verdict is the plugins rule", () => {
    for (const [, changed] of cases) {
      expect(pluginsJobVerdict(changed)).toEqual(
        jobVerdict('plugins', changed, { kitOnly: KIT_ONLY })
      )
    }
  })
})

describe('exit drops lint, typecheck and build because renamed runs them', () => {
  it("exit's gate runs verify and test only, and renamed's the whole gate", () => {
    const text = readFileSync(path.join(REPO_ROOT, '.github/workflows/kit.yml'), 'utf8')
    expect(text).toMatch(/TEST_FILES_FROM="\$RUNNER_TEMP\/copy-tests.txt" pnpm gate verify test\n/)
  })

  it('no change runs exit without renamed, but one confined to the test lists', () => {
    // Every path exit's rule names, and every kitOnly glob: renamed runs for each unless the
    // path is exit's test list, which changes no file lint, typecheck or build reads.
    const probes = [
      ...JOB_PATHS.exit.run.flatMap(e => ('glob' in e ? [e.glob.replace(/\*\*$/, 'x.ts')] : [])),
      ...KIT_ONLY.map(g => g.replace(/\*\*$/, 'x.md')),
      'packages/kit-core/src/config.ts',
      'apps/web/src/api/index.ts',
    ]
    for (const file of probes) {
      const v = jobVerdicts([file], { kitOnly: KIT_ONLY })
      if (v.exit.run && !v.renamed.run) {
        expect(file, `${file} runs exit without renamed`).toMatch(
          /^scripts\/(lib\/)?copy-tests\.mjs$/
        )
      }
    }
  })
})

describe('no base runs every job', () => {
  it('a missing, all-zero or unresolvable base fails open', () => {
    for (const job of JOBS) {
      expect(jobVerdict(job, null, { kitOnly: KIT_ONLY })).toMatchObject({ run: true })
    }
    expect(changedFiles(null, 'HEAD', { cwd: REPO_ROOT })).toBeNull()
    expect(
      changedFiles('0000000000000000000000000000000000000000', 'HEAD', { cwd: REPO_ROOT })
    ).toBeNull()
    expect(changedFiles('no-such-ref-for-job-paths', 'HEAD', { cwd: REPO_ROOT })).toBeNull()
    expect(changedFiles('HEAD', 'HEAD', { cwd: REPO_ROOT })).toEqual([])
  })

  it('the CLI writes one output per job, every one true with no base', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rf-job-paths-'))
    const out = path.join(dir, 'github-output')
    execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts/job-paths.mjs'), '--base', 'no-such-ref', '--github-output'],
      { cwd: REPO_ROOT, env: { ...process.env, GITHUB_OUTPUT: out }, stdio: 'pipe' }
    )
    try {
      expect(readFileSync(out, 'utf8').trim().split('\n').sort()).toEqual(
        JOBS.map(j => `${j}=true`).sort()
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
