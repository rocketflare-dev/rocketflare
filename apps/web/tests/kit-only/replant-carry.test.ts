// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * `replant carry` end to end, on a fixture copy at a 0.51-like pin (the REAL 0.51.4 texts of the
 * files the carries read, renamed with that line's own rename) with a custom brand, theme, CLI
 * names, an extra toml var and binding, an extra hook, a `localEdits` entry, an own domain
 * registered in the assembly files and a migration; planted onto a 1.0 whose files are this
 * branch's committed ones. A plan writes nothing; applied, a commit per seam and the state's
 * items; again, nothing; killed part way, the next run finishes the same tree. The copy's checkout
 * and refs are never touched.
 *
 * Every text comes from git (`git show`), so a host with other plugins installed in its checkout
 * runs the same fixture.
 */
import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { statePathOf } from '../../../../scripts/replant/state.mjs'
import { APP_CHANGELOG_TEXT, carryWorld, HAS_OLD_RELEASE } from './fixtures/replant-carry'
import { fakePnpm, git, replant, snapshot } from './fixtures/replant-kit'

type World = Awaited<ReturnType<typeof carryWorld>>
let world: World
let pnpmBin = ''
let a: { copy: World['template']; wt: string; before: string; refs: string }
let b: { copy: World['template']; wt: string }

const SEAMS = [
  'migrations',
  'tomls',
  'dev-vars',
  'config',
  'release',
  'brand',
  'theme',
  'runtime-names',
  'hooks',
  'ci',
  'assembly',
  'provenance',
  'own',
]
const read = (wt: string, rel: string) => readFileSync(path.join(wt, rel), 'utf8')
const state = (wt: string) => JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))
/** The copy's refs, less the replant branch (the worktree's, which the carry moves). */
const refs = (dir: string) =>
  git(dir, 'for-each-ref', '--format=%(refname) %(objectname)')
    .split('\n')
    .filter(l => !l.startsWith('refs/heads/replant/'))
    .join('\n')

beforeAll(async () => {
  if (!HAS_OLD_RELEASE) return
  world = await carryWorld()
  pnpmBin = fakePnpm()
  const one = world.freshCopy()
  const two = world.freshCopy()
  const before = snapshot(one.copy.root)
  // Two copies, two worktrees, the kit only read: the plants are independent, so they run at once.
  for (const r of await Promise.all([one, two].map(c => world.planted(c.copy, c.wt, pnpmBin))))
    if (r.code !== 0) throw new Error(r.out)
  a = { ...one, before, refs: refs(one.copy.root) }
  b = two
})
afterAll(() => {
  world?.cleanup()
  if (pnpmBin) rmSync(pnpmBin, { recursive: true, force: true })
})

// The fixture reads 0.51.4's files from git: a shallow clone without that tag skips, saying so.
describe.skipIf(!HAS_OLD_RELEASE)('replant carry (needs the 0.51.4 tag in this checkout)', () => {
  it('as a plan lists every seam and writes nothing', () => {
    const head = git(a.wt, 'rev-parse', 'HEAD')
    const stateBefore = readFileSync(statePathOf(a.wt, '1.0.0'), 'utf8')
    const r = replant(['carry', a.wt])
    expect(r.code, r.out).toBe(0)
    for (const id of SEAMS) expect(r.out).toContain(`• ${id}: `)
    expect(r.out).toContain('Nothing was written. `--apply` carries it.')
    expect(git(a.wt, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(a.wt, 'status', '--porcelain')).toBe('')
    expect(readFileSync(statePathOf(a.wt, '1.0.0'), 'utf8')).toBe(stateBefore)
    expect(snapshot(a.copy.root)).toBe(a.before)
  })

  it('applied, commits each seam with its trailers and records the leftovers as items', () => {
    const planted = git(a.wt, 'rev-parse', 'HEAD')
    const r = replant(['carry', a.wt, '--apply'])
    expect(r.code, r.out).toBe(0)
    // The hint names the steps in the order `next` serves them: guidance first, not the rewrite.
    expect(r.out).toMatch(
      /Next: `next`, which runs the steps left in order \(guidance, tests, the import rewrite, the plugins\), then the items\./
    )
    const phases = git(
      a.wt,
      'log',
      '--format=%(trailers:key=Replant-Phase,valueonly)',
      `${planted}..HEAD`
    )
    expect(phases.split('\n').filter(Boolean).reverse()).toEqual(SEAMS.map(id => `carry/${id}`))
    expect(git(a.wt, 'status', '--porcelain')).toBe('')
    // A seam that wrote nothing makes no empty commit: it is recorded in the next one's trailers.
    const commits = git(a.wt, 'rev-list', `${planted}..HEAD`).split('\n').filter(Boolean)
    expect(commits.length).toBeLessThan(SEAMS.length)
    for (const c of commits)
      expect(git(a.wt, 'diff-tree', '--no-commit-id', '--name-only', '-r', c), c).not.toBe('')

    // What each seam carried.
    expect(JSON.parse(read(a.wt, 'package.json')).version).toBe('0.1.2')
    expect(read(a.wt, 'CHANGELOG.md')).toBe(APP_CHANGELOG_TEXT)
    expect(read(a.wt, 'apps/web/src/brand.ts')).toContain("name: 'Acme Helpdesk'")
    expect(read(a.wt, 'apps/web/src/ui/brand/index.ts')).toContain("loginPanelArt: 'type'")
    expect(read(a.wt, 'apps/web/src/ui/brand/BrandMark.tsx')).toContain('<circle cx="5"')
    expect(read(a.wt, 'apps/web/src/shared/theme-tokens.css')).toContain(
      '--color-primary: oklch(0.55 0.2 250)'
    )
    expect(read(a.wt, 'apps/web/src/ui/theme.css')).toContain('--surface-app: oklch(0.3 0.05 250)')
    expect(read(a.wt, 'apps/web/src/ui/theme.css')).not.toContain('acme-desk-light')
    expect(read(a.wt, 'apps/web/src/ui/index.css')).toContain('.acme-banner')
    for (const toml of ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']) {
      const t = read(a.wt, toml)
      expect(t).toContain('ACME_REGION = "eu"')
      expect(t).toContain('binding = "ARCHIVE"')
      expect(t).toMatch(/^NO_INDEX = /m)
    }
    expect(read(a.wt, 'apps/web/.dev.vars.example')).toContain('ACME_REGION=eu')
    expect(read(a.wt, 'apps/cli/src/cli.ts')).toMatch(
      /bin: 'acme',\n {2}envPrefix: 'ACME',\n {2}configDir: '\.acme',/
    )
    expect(JSON.parse(read(a.wt, 'apps/cli/package.json')).bin).toEqual({ acme: './dist/cli.js' })
    const settings = read(a.wt, '.claude/settings.json')
    expect(settings).toContain('scripts/acme-lint.mjs')
    expect(settings).toContain('packages/kit-tools/bin/guard.mjs')
    expect(settings).not.toContain('scripts/kit-guard.mjs')
    expect(read(a.wt, 'apps/web/src/app.ts')).toContain(
      "import { acmeOrders } from './acme-orders'"
    )
    expect(read(a.wt, 'apps/web/src/app-schema.ts')).toContain(
      "export * from './acme-orders/db/schema'"
    )
    expect(read(a.wt, 'apps/web/migrations/0001_orders.sql')).toContain('TO "rocketflare_app"')
    expect(read(a.wt, 'apps/web/src/acme-orders/index.ts')).toContain('acme-orders')
    expect(read(a.wt, '.github/workflows/nightly.yml')).toContain('acme-lint')
    const prov = JSON.parse(read(a.wt, '.rocketflare.json'))
    expect(prov.ownership).toBeUndefined()
    expect(prov.app.slug).toBe('acme-desk')

    // The state: every seam done at its commit, what was not carried an item to do.
    const s = state(a.wt)
    for (const id of SEAMS)
      expect(s.items.find((i: any) => i.id === `carry:${id}`)).toMatchObject({ state: 'done' })
    const todo = s.items.filter((i: any) => i.kind === 'carry-leftover').map((i: any) => i.id)
    expect(todo).toEqual([
      'carry:migrations:generate',
      'carry:tomls:types',
      'carry:dev-vars:local-dev-vars',
      'carry:brand:beyond:devAccounts',
      'carry:brand:name-sources',
      'carry:ci:.github/workflows/ci.yml',
      'carry:ci:.github/workflows/evals.yml',
      'carry:provenance:edit:apps/web/src/api/utils/core/mailbox.ts',
    ])
    // The copy: its checkout and its refs as they were.
    expect(snapshot(a.copy.root)).toBe(a.before)
    expect(refs(a.copy.root)).toBe(a.refs)
  })

  it('applied again, does nothing', () => {
    const head = git(a.wt, 'rev-parse', 'HEAD')
    const r = replant(['carry', a.wt, '--apply'])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('Every carry is done: nothing to write.')
    expect(git(a.wt, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('killed with a seam written but not committed, refuses a plan over the dirty tree', () => {
    // Killed with a seam's files written but not committed: the worktree is dirty.
    const killed = replant(['carry', b.wt, '--apply'], {
      REPLANT_KILL_AFTER: 'carry:brand:written',
    })
    expect(killed.signal).toBe('SIGKILL')
    expect(git(b.wt, 'status', '--porcelain')).not.toBe('')
    expect(replant(['carry', b.wt]).code).toBe(1)
  })

  it('killed after a commit, resumes without doing it again, to the same tree', () => {
    // Reset first (the seam stopped part way), then killed right after a commit and before the
    // state records it.
    const again = replant(['carry', b.wt, '--apply'], { REPLANT_KILL_AFTER: 'carry:hooks' })
    expect(again.signal, again.out).toBe('SIGKILL')
    expect(again.out).toContain('stopped part way')
    const done = replant(['carry', b.wt, '--apply'])
    expect(done.code, done.out).toBe(0)
    expect(done.out).toContain('✔ hooks: done')
    expect(done.out).toContain('✔ ci: ')
    expect(git(b.wt, 'rev-parse', 'HEAD^{tree}')).toBe(git(a.wt, 'rev-parse', 'HEAD^{tree}'))
    const phases = git(b.wt, 'log', '--format=%(trailers:key=Replant-Phase,valueonly)', '-12')
    expect(
      phases
        .split('\n')
        .filter(l => l.startsWith('carry/'))
        .reverse()
    ).toEqual(SEAMS.map(id => `carry/${id}`))
    const ids = (wt: string) =>
      state(wt)
        .items.map((i: any) => `${i.id} ${i.state}`)
        .sort()
    expect(ids(b.wt)).toEqual(ids(a.wt))
  })
})
