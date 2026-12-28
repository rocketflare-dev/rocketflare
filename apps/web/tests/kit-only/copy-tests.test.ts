/**
 * The tests kit.yml's copy jobs run (scripts/lib/copy-tests.mjs), held to the tree and to kit.yml.
 * ci.yml's gate is the one full suite; a copy job runs what can come out differently on its copy,
 * so its list must keep up with the tests that would: every glob still matches, every test a copy
 * job once caught stays selected, every copy job is declared, and a list never grows back into the
 * whole suite. Kit-only: the list, its script and kit.yml are deleted by the rename.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { globToRegExp } from '../../../../packages/kit-tools/src/gate/gate-changed.mjs'
import { parseYaml } from '../../../../packages/kit-tools/src/repository/yaml-lite.mjs'
import {
  CAUGHT,
  COPY_TESTS,
  copyTestSelection,
  PACKAGE_TEST_JOBS,
  WHOLE_GATE_JOBS,
  webTestFiles,
} from '../../../../scripts/lib/copy-tests.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const FILES = webTestFiles(REPO_ROOT)
const LISTED = Object.keys(COPY_TESTS) as (keyof typeof COPY_TESTS)[]
const kitYml = parseYaml(readFileSync(path.join(REPO_ROOT, '.github/workflows/kit.yml'), 'utf8'))
const jobs = kitYml.jobs as Record<string, { steps: { name?: string; run?: string }[] }>
const runs = (id: string) => (jobs[id]?.steps ?? []).flatMap(s => (s.run ? [s.run.trim()] : []))
const LIST = '"$RUNNER_TEMP/copy-tests.txt"'

describe('the copy jobs in kit.yml', () => {
  /** A job whose last step runs the gate on a tree it changed: every job but ci.yml's own. */
  const gateJobs = Object.keys(jobs).filter(id =>
    /\bpnpm gate(?: [a-z]+)*$/.test(runs(id).at(-1) ?? '')
  )

  it('each is declared: a whole-gate job, a package-test job, or a listed one', () => {
    expect(gateJobs.sort()).toEqual(
      [...Object.keys(WHOLE_GATE_JOBS), ...Object.keys(PACKAGE_TEST_JOBS), ...LISTED].sort()
    )
  })

  it('a package-test job runs its gate steps with every kit package asked for, and no list', () => {
    for (const [id, spec] of Object.entries(PACKAGE_TEST_JOBS)) {
      expect(runs(id).at(-1), id).toBe(`${spec.env} pnpm gate ${spec.steps}`)
      expect(runs(id).join('\n'), id).not.toContain('copy-tests')
    }
  })

  it('a whole-gate job runs the plain gate', () => {
    for (const id of Object.keys(WHOLE_GATE_JOBS)) expect(runs(id).at(-1), id).toBe('pnpm gate')
  })

  it('a listed job writes its list before it changes the tree, and its gate reads it', () => {
    for (const id of LISTED) {
      const steps = runs(id)
      const write = steps.indexOf(`node scripts/copy-tests.mjs ${id} > ${LIST}`)
      expect(write, `${id} writes no list`).toBeGreaterThanOrEqual(0)
      // Before any step that renames, removes or installs: the rename deletes scripts/.
      expect(write, `${id} writes its list after the tree changed`).toBe(
        steps.findIndex(r => !r.startsWith('pnpm install'))
      )
      const env = COPY_TESTS[id].env
      // The whole gate, or some of its steps with the test step among them.
      expect(steps.at(-1)).toMatch(
        new RegExp(
          `^${`${env ? `${env} ` : ''}TEST_FILES_FROM=${LIST} pnpm gate`.replace(/[$.*"/]/g, '\\$&')}(?:(?: [a-z]+)* test(?: [a-z]+)*)?$`
        )
      )
    }
  })
})

describe("the plugin repositories' CI and the plugin matrix run the plugins list", () => {
  /** A workflow's steps, by name. */
  const stepsOf = (file: string) => {
    const doc = parseYaml(readFileSync(path.join(REPO_ROOT, '.github/workflows', file), 'utf8'))
    const job = Object.values(doc.jobs as Record<string, { steps?: unknown[] }>).find(j =>
      (j.steps ?? []).some(s => (s as { name?: string }).name === 'The tests the gate runs')
    )
    return (job?.steps ?? []) as { name?: string; id?: string; run?: string }[]
  }
  const runList = (cwd: string, run: string) => {
    const temp = mkdtempSync(path.join(tmpdir(), 'rf-plugin-list-'))
    try {
      const r = spawnSync('bash', ['-c', run], {
        cwd,
        env: { ...process.env, RUNNER_TEMP: temp, KIT_REF: 'test' },
        encoding: 'utf8',
      })
      const file = path.join(temp, 'copy-tests.txt')
      return { status: r.status, list: existsSync(file) ? readFileSync(file, 'utf8') : null }
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }

  for (const file of ['plugin-ci.yml', 'plugin-matrix.yml']) {
    it(`${file}: the list is written before the install, and the gate reads it`, () => {
      const steps = stepsOf(file)
      const list = steps.findIndex(s => s.name === 'The tests the gate runs')
      const install = steps.findIndex(s => /plugin add/.test(s.run ?? ''))
      const gate = steps.findIndex(s => /pnpm gate/.test(s.run ?? ''))
      expect(list, file).toBeGreaterThan(-1)
      expect(list, `${file}: the list after the install`).toBeLessThan(install)
      expect(steps[list]?.run).toContain(
        "node scripts/copy-tests.mjs plugins --exclude 'apps/web/tests/kit-only/**'"
      )
      // The list when there is one, the whole gate when there is none (an old kit).
      const run = steps[gate]?.run ?? ''
      expect(run).toMatch(/if \[ -s "\$list" \]; then\s+TEST_FILES_FROM="\$list" pnpm gate/)
      expect(run).toMatch(/else\s+pnpm gate/)
      expect(run).toContain('git rm -r -q --ignore-unmatch apps/web/tests/kit-only')
    })

    it(`${file}: on this kit the list has the plugin's tests and no kit-only line; an old kit has none`, () => {
      const run = stepsOf(file).find(s => s.name === 'The tests the gate runs')?.run ?? ''
      const here = runList(REPO_ROOT, run)
      expect(here.status).toBe(0)
      expect(here.list).toContain('packages/plugin-*/tests/**')
      expect(here.list).not.toMatch(/^apps\/web\/tests\/kit-only\//m)
      // A kit with no scripts/copy-tests.mjs (0.52.x): no list, the step still passes.
      const old = mkdtempSync(path.join(tmpdir(), 'rf-old-kit-'))
      try {
        expect(runList(old, run)).toEqual({ status: 0, list: null })
      } finally {
        rmSync(old, { recursive: true, force: true })
      }
    })
  }
})

describe('the lists', () => {
  it('every glob matches a test in the kit, and every extra is one', () => {
    for (const id of LISTED) {
      for (const { glob } of COPY_TESTS[id].globs) {
        const re = globToRegExp(glob)
        expect(
          FILES.some(f => re.test(f)),
          `${id}: ${glob} matches no test`
        ).toBe(true)
      }
      for (const { file } of COPY_TESTS[id].extra) expect(FILES, id).toContain(file)
      const { files } = copyTestSelection(id, REPO_ROOT, FILES)
      for (const { glob } of COPY_TESTS[id].leftOut) {
        const re = globToRegExp(glob)
        expect(
          FILES.some(f => re.test(f)),
          `${id}: ${glob} leaves out no test`
        ).toBe(true)
        expect(files.filter(f => re.test(f))).toEqual([])
      }
    }
  })

  it('every test a copy job caught while the gate passed is still selected for that job', () => {
    for (const { job, file, run } of CAUGHT) {
      if (job in WHOLE_GATE_JOBS) {
        expect(existsSync(path.join(REPO_ROOT, file)), `${file} (run ${run})`).toBe(true)
        continue
      }
      const { files } = copyTestSelection(job as keyof typeof COPY_TESTS, REPO_ROOT, FILES)
      expect(files, `${job} no longer runs ${file}, which caught run ${run}`).toContain(file)
    }
  })

  it('plugins runs every tree guard that scans the real checkout with no world of its own', () => {
    const { files } = copyTestSelection('plugins', REPO_ROOT, FILES)
    expect(files).toContain('apps/web/tests/kit-only/doc-references.test.ts')
    expect(files.some(f => f.startsWith('packages/plugin-'))).toBe(true)
  })

  it("never grows back into the whole suite: the kit's tooling worlds stay ci.yml's", () => {
    // kit-tools' config tests and the kit-only tests that build a throwaway world of their own (a
    // temp folder, a `./fixtures/` kit or copy) drive the kit's commands end to end: most of the
    // suite's time, and the same on any copy. A list that takes many of them is the whole suite
    // again; the cheap tree guards beside them may all be listed.
    const worlds = FILES.filter(
      f =>
        /^(?:packages\/kit-tools\/tests\/config\/|apps\/web\/tests\/kit-only\/)/.test(f) &&
        /mkdtemp|from '\.\/fixtures\//.test(readFileSync(path.join(REPO_ROOT, f), 'utf8'))
    )
    expect(worlds.length).toBeGreaterThan(50)
    for (const id of LISTED) {
      const { files } = copyTestSelection(id, REPO_ROOT, FILES)
      const picked = worlds.filter(f => files.includes(f))
      expect(picked.length, `${id} selects ${picked.join(', ')}`).toBeLessThan(worlds.length / 4)
    }
  })
})
