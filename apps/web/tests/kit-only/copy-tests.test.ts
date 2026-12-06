/**
 * The tests kit.yml's copy jobs run (scripts/lib/copy-tests.mjs), held to the tree and to kit.yml.
 * ci.yml's gate is the one full suite; a copy job runs what can come out differently on its copy,
 * so its list must keep up with the tests that would: every glob still matches, every test a copy
 * job once caught stays selected, every copy job is declared, and a list never grows back into the
 * whole suite. Kit-only: the list, its script and kit.yml are deleted by the rename.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { globToRegExp } from '../../../../packages/kit-tools/src/gate/gate-changed.mjs'
import { parseYaml } from '../../../../packages/kit-tools/src/repository/yaml-lite.mjs'
import {
  CAUGHT,
  COPY_TESTS,
  copyTestSelection,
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
  const gateJobs = Object.keys(jobs).filter(id => /\bpnpm gate$/.test(runs(id).at(-1) ?? ''))

  it('each is declared: a whole-gate job, or a listed one', () => {
    expect(gateJobs.sort()).toEqual([...Object.keys(WHOLE_GATE_JOBS), ...LISTED].sort())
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
      expect(steps.at(-1)).toBe(`${env ? `${env} ` : ''}TEST_FILES_FROM=${LIST} pnpm gate`)
    }
  })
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

  it('exit runs every package test that reads the test ports or .env.test, which the job moves', () => {
    const { files } = copyTestSelection('exit', REPO_ROOT, FILES)
    const readers = FILES.filter(
      f =>
        f.startsWith('packages/') &&
        /docker-compose\.test|\.env\.test/.test(readFileSync(path.join(REPO_ROOT, f), 'utf8'))
    )
    expect(readers.length).toBeGreaterThan(0)
    expect(readers.filter(f => !files.includes(f))).toEqual([])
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
      // exit runs in a renamed copy, which has no kit-only tests.
      const picked = worlds.filter(
        f => files.includes(f) && !(id === 'exit' && f.startsWith('apps/web/tests/kit-only/'))
      )
      expect(picked.length, `${id} selects ${picked.join(', ')}`).toBeLessThan(worlds.length / 4)
    }
  })
})
