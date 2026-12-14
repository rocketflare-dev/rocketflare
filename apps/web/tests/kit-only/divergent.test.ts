/**
 * `pnpm kit:divergent` (scripts/divergent.mjs) proves a legitimately divergent app's gate green:
 * a copy that takes every choice in `scripts/lib/divergent-recipe.mjs`. Pinned here: the recipe's
 * shape (each entry says why, where it was met, and either applies or names the missing seam), its
 * selection, the warnings it reads back, and the wiring — kit-only, run by `kit:release` before
 * the tag and by `ci:local --divergent`, never a CI job.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DIVERGENCES,
  expectedWarnings,
  missingWarnings,
  selectDivergences,
  unexpectedWarnings,
} from '../../../../scripts/lib/divergent-recipe.mjs'
import { DIVERGENT_SCRIPT, runDivergentGate } from '../../../../scripts/release.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8')

describe('the divergent recipe', () => {
  it('each divergence has an id, a reason and a field source, and applies or names its missing seam', () => {
    const ids = DIVERGENCES.map(d => d.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const d of DIVERGENCES) {
      expect(d.id, d.id).toMatch(/^[a-z][a-z0-9-]*$/)
      expect(d.reason.length, d.id).toBeGreaterThan(20)
      expect(d.source.trim(), d.id).not.toBe('')
      expect(typeof d.apply, d.id).toBe('function')
      if (d.blocked !== undefined) expect(d.blocked.trim(), d.id).not.toBe('')
      for (const need of d.needs ?? []) {
        expect(
          ids.indexOf(need),
          `${d.id} needs ${need}, applied before it`
        ).toBeGreaterThanOrEqual(0)
        expect(ids.indexOf(need), `${d.id} needs ${need}, applied before it`).toBeLessThan(
          ids.indexOf(d.id)
        )
      }
      for (const id of d.expect ?? []) expect(id, d.id).toMatch(/^[a-z][a-z0-9-]*$/)
    }
  })

  it('starts from the rename and the examples removed, which every selection keeps', () => {
    expect(DIVERGENCES[0]?.id).toBe('rename-hyphenated')
    const required = DIVERGENCES.filter(d => d.required).map(d => d.id)
    expect(required).toEqual(['rename-hyphenated', 'examples-removed'])
    const only = selectDivergences(['early-access-cohort'])
    expect(only).toEqual({
      ids: [
        'rename-hyphenated',
        'examples-removed',
        'own-domain',
        'own-roles',
        'early-access-cohort',
      ],
    })
  })

  it('runs every unblocked divergence by default, and refuses an unknown or blocked id', () => {
    const all = selectDivergences([])
    expect('ids' in all && all.ids).toEqual(DIVERGENCES.filter(d => !d.blocked).map(d => d.id))
    expect(selectDivergences(['no-such'])).toEqual({ error: 'unknown divergence(s): no-such' })
    const blocked = DIVERGENCES.find(d => d.blocked)
    if (blocked) expect(selectDivergences([blocked.id])).toHaveProperty('error')
  })

  it('reads the ⚠ [kit-check] lines the gate printed, and names the expected ones it did not', () => {
    const seen = expectedWarnings(
      'stderr | x\n⚠ [kit-check] units: dispatch: runs every 5 min\n⚠ [kit-check] driver-seam: skipped\n'
    )
    expect([...seen].sort()).toEqual(['driver-seam', 'units'])
    expect(missingWarnings(['units', 'wrangler-parity'], seen)).toEqual(['wrangler-parity'])
  })

  it('names a line that must not print (`absent`: a kit wiring the choice must not lose) and did', () => {
    const seen = expectedWarnings(
      '  ⚠ [kit-check] theme-list: the built index.html carries no theme list\n'
    )
    expect(unexpectedWarnings(['theme-list', 'always-tier'], seen)).toEqual(['theme-list'])
    for (const d of DIVERGENCES) {
      for (const id of d.absent ?? []) {
        expect(id, d.id).toMatch(/^[a-z][a-z0-9-]*$/)
        expect(d.expect ?? [], `${d.id} both expects and forbids ${id}`).not.toContain(id)
      }
    }
  })
})

describe('the wiring', () => {
  it('is kit-only: its files are kitOnly and the root script names it', () => {
    const manifest = JSON.parse(read('packages/kit-tools/kit.json'))
    for (const file of [
      'scripts/divergent.mjs',
      'scripts/lib/divergent-recipe.mjs',
      'scripts/lib/divergent-recipe.d.mts',
    ]) {
      expect(manifest.kitOnly, file).toContain(file)
    }
    expect(JSON.parse(read('package.json')).scripts['kit:divergent']).toBe(
      `node ${DIVERGENT_SCRIPT}`
    )
  })

  it('is no CI job: no workflow runs it', () => {
    for (const file of ['ci.yml', 'kit.yml']) {
      expect(read(`.github/workflows/${file}`)).not.toMatch(/divergent/)
    }
  })

  it('`ci:local --divergent` runs it', () => {
    const source = read('scripts/ci-local.mjs')
    expect(source).toMatch(/a === '--divergent'/)
    expect(source).toContain(`const DIVERGENT_SCRIPT = '${DIVERGENT_SCRIPT}'`)
  })

  it('a release runs it before writing anything and stops on a failure', () => {
    const calls: unknown[][] = []
    const passing = runDivergentGate({
      root: REPO_ROOT,
      say: () => {},
      run: (cmd, args, opts) => {
        calls.push([cmd, args, opts.cwd])
        return { status: 0 }
      },
    })
    expect(passing.ok).toBe(true)
    expect(calls).toEqual([[process.execPath, [path.join(REPO_ROOT, DIVERGENT_SCRIPT)], REPO_ROOT]])
    const failing = runDivergentGate({ root: REPO_ROOT, say: () => {}, run: () => ({ status: 1 }) })
    expect(failing.ok).toBe(false)
    expect(failing.lines[0]).toMatch(/the divergent copy failed .*nothing was written/)
    const source = read('scripts/release.mjs')
    expect(source.indexOf('runDivergentGate({ root: repoRoot')).toBeGreaterThan(
      source.indexOf('runPluginsGate({ root: repoRoot')
    )
  })

  it('skips only with a reason, said loudly; a dry run and a checkout without it run nothing', () => {
    const never = () => {
      throw new Error('not run')
    }
    const skipped = runDivergentGate({ root: REPO_ROOT, skip: 'Docker is down', run: never })
    expect(skipped.ok).toBe(true)
    expect(skipped.lines[0]).toMatch(/^⚠ --skip-divergent: .*\(Docker is down\)/)
    expect(runDivergentGate({ root: REPO_ROOT, dryRun: true, run: never }).ok).toBe(true)
    const dir = mkdtempSync(path.join(tmpdir(), 'rf-divergent-gate-'))
    try {
      expect(runDivergentGate({ root: dir, run: never }).lines[0]).toMatch(/divergent copy not run/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
