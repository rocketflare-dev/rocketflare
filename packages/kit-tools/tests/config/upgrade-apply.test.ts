/**
 * `pnpm kit:upgrade` over a renamed copy (`fixtures/upgrade-kit.ts`): the central case, an app with
 * one touched and one untouched scaffold file, a deleted one, one patch, one copy-out and one
 * eject, taking a release with no merge; then the plan writing nothing, the apply, the commands
 * after it, a failing command, and a death between two writes that git alone undoes. Local git
 * only: no network, no install (the runner records the commands it was given).
 */
import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readLock } from '../../src/upgrade/release-manifest.mjs'
import { overrideLines, withOverrides, withoutOverrides } from '../../src/upgrade/upgrade-plan.mjs'
import { EXIT, verifyTree } from '../../src/upgrade/verify-lib.mjs'
import {
  type Copy,
  cloneCopy,
  type Kit,
  kitRepo,
  patchInCopy,
  renamedCopy,
} from './fixtures/upgrade-kit'
import { gitStatus, snapshot, upgrade } from './fixtures/upgrade-run'

const NOTE = `---
version: 1.0.1
previous: 1.0.0
date: 2026-12-04
breaking: false
migrations: [0001_widget_size]
areas: [web]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Widgets gain a size column.

## How to apply

1. Run \`pnpm db:migrate\` after the upgrade.

## Conflicts to expect

None.

## Verify

- The gate passes.
`

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

/**
 * The §19 app: brand.ts touched, home.ts untouched, gone.ts deleted, the widget example removed,
 * and one of each ownership. Releases 1.0.1 and 1.0.2 are tagged; the template's mirror holds them.
 */
let kit: Kit
let template: Copy
/** The template upgraded to 1.0.1 and committed. */
let upgraded: Copy
beforeAll(() => {
  kit = kitRepo()
  const copy = renamedCopy(kit)
  copy.write(
    'apps/web/src/brand.ts',
    "export const brand = 'Acme Desk'\nexport const tone = 'cool'\n"
  )
  copy.write('apps/web/src/gone.ts', null)
  copy.write('apps/web/src/widget/index.ts', null)
  copy.write('apps/web/src/own/beta.ts', copy.read('packages/kit-alpha/src/beta.ts'))
  copy.setManifest(m => {
    m.ownership = {
      'kit-alpha/src/beta.ts': { mode: 'copy-out', to: 'apps/web/src/own/beta.ts', since: '1.0.0' },
      'kit-beta': {
        mode: 'eject',
        reason: 'the app reworks kit-beta for its own records',
        since: '1.0.0',
      },
    }
    // A replanted app's record: the app's own, which an upgrade keeps as it is.
    m.replanted = { from: '0.51.4', at: '2026-12-04', legacyRole: 'acme_desk_app' }
  })
  copy.write('packages/kit-beta/src/index.ts', "export const b = 'the app'\n")
  patchInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
  copy.commit('the app')
  const alpha = kit.read('packages/kit-alpha/src/alpha.ts')
  kit.release('1.0.1', {
    'packages/kit-alpha/src/alpha.ts': `// a new first line\n${alpha.replace('alpha15 = 15', 'alpha15 = 150')}`,
    'packages/kit-alpha/src/beta.ts': "export const beta = 'two'\n",
    'packages/kit-beta/src/index.ts': "export const b = 'two'\n",
    'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/start'\n",
    'apps/web/src/brand.ts': "export const brand = 'Rocketflare'\nexport const tone = 'bright'\n",
    'apps/web/src/gone.ts': "export const gone = 'Rocketflare, still'\n",
    'apps/web/src/fresh.ts': "export const fresh = 'Rocketflare'\n",
    'apps/web/src/widget/size.ts': 'export const size = 1\n',
    'docs/upgrades/1.0.1.md': NOTE,
    'docs/ledger/kit-alpha.json': `${JSON.stringify({ rows: { 'kit-alpha/./alpha#alpha1': { kind: 'const', tier: 'public', hash: 'h2', refs: [] }, 'kit-alpha/./alpha#alpha21': { kind: 'const', tier: 'public', hash: 'h3', refs: [] } } }, null, 2)}\n`,
  })
  // 1.0.2 also brings a new example, which an app never receives.
  const manifest = JSON.parse(kit.read('.rocketflare.json'))
  manifest.surfaces.push({
    id: 'example-gadget',
    kind: 'example',
    anchor: 'apps/web/src/gadget/index.ts',
    paths: ['apps/web/src/gadget/**'],
  })
  kit.release('1.0.2', {
    'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/'\n",
    'apps/web/src/gadget/index.ts': 'export const gadget = 1\n',
    '.rocketflare.json': `${JSON.stringify(manifest, null, 2)}\n`,
  })
  // Fetch once into the template's mirror; each test then works offline on its own clone.
  const first = upgrade(copy, ['--to', '1.0.1'])
  if (first.exitCode !== 0) throw new Error(first.out)
  rmSync(`${copy.root}/.upgrade/1.0.0`, { recursive: true, force: true })
  rmSync(`${copy.root}/.upgrade/1.0.1`, { recursive: true, force: true })
  template = copy
  upgraded = cloneCopy(copy)
  const applied = upgrade(upgraded, ['--to', '1.0.1', '--apply', '--no-fetch'])
  if (applied.exitCode !== 0) throw new Error(applied.out)
  upgraded.commit('upgrade to 1.0.1')
})
afterAll(() => {
  template?.cleanup()
  upgraded?.cleanup()
  kit?.cleanup()
})

function scene(from = template): { kit: Kit; copy: Copy } {
  const copy = cloneCopy(from)
  made.push(copy)
  return { kit, copy }
}

describe('the central case: a release taken with no merge', () => {
  it('plans exactly the touched items, and writes nothing to the app', () => {
    const { copy } = scene()
    const before = snapshot(copy.root)
    const r = upgrade(copy, ['--to', '1.0.1', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(EXIT.clean)
    expect(snapshot(copy.root)).toEqual(before)
    expect(gitStatus(copy.root)).toBe('')
    const p = r.plan
    const paths = (xs: { path: string }[]) => xs.map(x => x.path)
    expect(paths(p.scaffold.replaced)).toEqual(['apps/web/src/home.ts'])
    expect(paths(p.scaffold.changedByApp)).toEqual(['apps/web/src/brand.ts'])
    expect(paths(p.scaffold.deletedByApp)).toEqual(['apps/web/src/gone.ts'])
    expect(paths(p.scaffold.added)).toEqual(['apps/web/src/fresh.ts', 'docs/upgrades/1.0.1.md'])
    expect(p.scaffold.skippedSurface).toEqual([
      { path: 'apps/web/src/widget/size.ts', surface: 'example-widget' },
    ])
    expect(p.scaffold.ownSinceBirth).toEqual([])
    // A saved patch is not re-applied: the app's patched file is merged like any edit.
    expect(p.packages.patched.map((x: any) => [x.id, x.merged])).toEqual([['kit-alpha', true]])
    expect(p.packages.merged.map((x: any) => x.path)).toEqual(['packages/kit-alpha/src/alpha.ts'])
    expect(p.packages.ejected).toEqual([
      { id: 'kit-beta', changed: 1, diff: 'diffs/kit-beta.diff' },
    ])
    expect(p.copyOuts.map((c: any) => [c.key, c.change])).toEqual([
      ['kit-alpha/src/beta.ts', 'changed'],
    ])
    expect(p.notes.map((n: any) => [n.version, n.manual])).toEqual([['1.0.1', true]])
    expect(p.database.migrations).toEqual([{ version: '1.0.1', migration: '0001_widget_size' }])
    expect(p.exportChanges).toEqual([
      {
        package: 'kit-alpha',
        added: ['kit-alpha/./alpha#alpha21'],
        removed: [],
        changed: ['kit-alpha/./alpha#alpha1'],
      },
    ])
    // The written files: only the items above, the records, and the release manifest.
    expect(p.writes.map((w: any) => w.path).sort()).toEqual(
      [
        '.rocketflare.json',
        '.rocketflare.lock.json',
        'apps/web/src/fresh.ts',
        'apps/web/src/home.ts',
        'docs/upgrades/1.0.1.md',
        'packages/kit-alpha/src/alpha.ts',
        'packages/kit-alpha/src/beta.ts',
        'packages/kit-tools/release.json',
      ].sort()
    )
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    for (const s of [
      'apps/web/src/brand.ts',
      'apps/web/src/gone.ts',
      'Run `pnpm db:migrate` after the upgrade',
      'diffs/kit-beta.diff',
    ]) {
      expect(md).toContain(s)
    }
    const diff = readFileSync(
      path.join(copy.root, '.upgrade/1.0.1/diffs/scaffold/apps/web/src/brand.ts.diff'),
      'utf8'
    )
    // The kit's diff, in the app's names.
    expect(diff).toContain(" export const brand = 'Acme Desk'")
    expect(diff).toContain("+export const tone = 'bright'")
  })

  it('applies it: each file as planned, the patched file merged, the patch file left', () => {
    const { copy } = scene()
    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read('apps/web/src/home.ts')).toBe(
      "export const title = 'Acme Desk'\nexport const home = '/start'\n"
    )
    expect(copy.read('apps/web/src/fresh.ts')).toBe("export const fresh = 'Acme Desk'\n")
    expect(copy.read('apps/web/src/brand.ts')).toContain("'cool'")
    expect(copy.exists('apps/web/src/gone.ts')).toBe(false)
    expect(copy.exists('apps/web/src/widget/size.ts')).toBe(false)
    const alpha = copy.read('packages/kit-alpha/src/alpha.ts')
    expect(alpha).toContain('alpha5 = 50')
    expect(alpha).toContain('alpha15 = 150')
    expect(alpha.startsWith('// a new first line\n')).toBe(true)
    expect(copy.read('patches/kit-alpha.patch')).toBe(template.read('patches/kit-alpha.patch'))
    expect(copy.read('packages/kit-beta/src/index.ts')).toBe("export const b = 'the app'\n")
    expect(copy.read('apps/web/src/own/beta.ts')).toBe("export const beta = 'one'\n")
    const m = copy.manifest()
    expect(m.kit.version).toBe('1.0.1')
    expect(m.history.at(-1)).toMatchObject({ at: '2026-12-04', versions: '1.0.0 → 1.0.1' })
    expect(m.replanted).toEqual({ from: '0.51.4', at: '2026-12-04', legacyRole: 'acme_desk_app' })
    // verify only reports now: the patch file, left as it was, no longer describes the package,
    // so the tree has differences, never a refusal (exit 0) and never unverifiable.
    const after = verifyTree(copy.root)
    expect(after.status).not.toBe('cannot-verify')
    expect(after.exitCode).toBe(0)
    const lock = readLock(copy.root)
    expect('lock' in lock && lock.lock.kit.version).toBe('1.0.1')
    expect(r.commands).toEqual([
      'pnpm install --no-frozen-lockfile',
      'node packages/kit-tools/bin/plugin-api-doc.mjs',
      'node packages/kit-tools/bin/unit-doors.mjs',
      'pnpm types',
      'pnpm --filter ./apps/web exec drizzle-kit generate --name kit-1-0-1',
      'node packages/kit-tools/bin/test-tiers.mjs --write',
    ])
    // The tool never runs the gate: its last line says so, with the items left.
    expect(r.out.split('\n').at(-1)).toMatch(/^\d+ items? left .*; the gate has not run\.$/)
    // Committed, the next release goes the same way: the lock recorded what this one wrote.
    copy.commit('upgrade to 1.0.1')
    const again = upgrade(copy, ['--to', '1.0.1', '--no-fetch'])
    expect(again.exitCode).toBe(0)
    expect(again.out).toContain('Already on 1.0.1')
  })

  it('a second release after the first: the files it replaced are untouched again', () => {
    const { copy } = scene(upgraded)
    const r = upgrade(copy, ['--to', '1.0.2', '--apply', '--no-gate', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.replaced.map((x: any) => x.path)).toEqual(['apps/web/src/home.ts'])
    expect(r.plan.packages.patched[0].merged).toBe(true)
    expect(r.commands.at(-1)).toBe('node packages/kit-tools/bin/test-tiers.mjs --write')
    expect(copy.read('apps/web/src/home.ts')).toContain("home = '/'")
    expect(r.plan.scaffold.skippedSurface).toEqual([
      { path: 'apps/web/src/gadget/index.ts', surface: 'example-gadget' },
    ])
    expect(copy.exists('apps/web/src/gadget/index.ts')).toBe(false)
  })

  it('a failing command stops the run; the report names what is left and how to undo', () => {
    const { copy } = scene()
    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'], { fail: 'drizzle-kit' })
    expect(r.exitCode).toBe(1)
    expect(r.commands.at(-1)).toContain('drizzle-kit')
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain(
      'Stopped: pnpm --filter ./apps/web exec drizzle-kit generate --name kit-1-0-1 failed'
    )
    expect(md).toContain(
      'pnpm --filter ./apps/web exec drizzle-kit generate --name kit-1-0-1 && node packages/kit-tools/bin/test-tiers.mjs --write'
    )
    expect(md).toContain('git checkout -- . && git clean -fd')
    // The gate never runs, so no test database moved.
    expect(md).not.toContain("The gate's tests migrated this checkout's test database")
    const state = JSON.parse(
      readFileSync(path.join(copy.root, '.upgrade/1.0.1/state.json'), 'utf8')
    )
    expect(state.phase).toBe('failed')
    expect(state.commands.map((c: { id: string; status: string }) => [c.id, c.status])).toEqual([
      ['install', 'done'],
      ['format', 'done'],
      ['plugin-api-doc', 'done'],
      ['unit-doors', 'done'],
      ['types', 'done'],
      ['db-generate', 'failed (exit 1)'],
      ['test-tiers', 'not run'],
    ])
    copy.git('checkout', '--', '.')
    copy.git('clean', '-fd')
    expect(gitStatus(copy.root)).toBe('')
  })

  it('a death between two writes: git alone returns the tree to clean', () => {
    const { copy } = scene()
    const before = snapshot(copy.root)
    expect(() =>
      upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'], {
        afterWrite: i => {
          if (i === 3) throw new Error('killed')
        },
      })
    ).toThrow('killed')
    expect(gitStatus(copy.root)).not.toBe('')
    const state = JSON.parse(
      readFileSync(path.join(copy.root, '.upgrade/1.0.1/state.json'), 'utf8')
    )
    expect(state.phase).toBe('writing')
    copy.git('checkout', '--', '.')
    copy.git('clean', '-fd')
    expect(gitStatus(copy.root)).toBe('')
    expect(snapshot(copy.root)).toEqual(before)
  })
})

describe("the app's dependency overrides, carried through pnpm-workspace.yaml", () => {
  const WORKSPACE =
    "packages:\n  - apps/*\noverrides:\n  zod: 4.1.0\n  'vite>esbuild': 0.25.1\nonlyBuiltDependencies:\n  - esbuild\n"

  it('reads the entry lines that pin a name, a parent>child selector by its child', () => {
    expect(overrideLines(WORKSPACE, ['zod'])).toEqual(['  zod: 4.1.0\n'])
    expect(overrideLines(WORKSPACE, ['esbuild'])).toEqual(["  'vite>esbuild': 0.25.1\n"])
    expect(overrideLines(WORKSPACE, [])).toEqual([])
    expect(overrideLines('packages:\n  - apps/*\n', ['zod'])).toEqual([])
  })

  it('takes them out (dropping an emptied block) and puts them back in a release that has none', () => {
    const without = withoutOverrides(WORKSPACE, ['zod', 'esbuild'])
    expect(without).toBe('packages:\n  - apps/*\nonlyBuiltDependencies:\n  - esbuild\n')
    expect(withoutOverrides(WORKSPACE, ['zod'])).not.toContain('zod')
    const back = withOverrides(without, overrideLines(WORKSPACE, ['zod']))
    expect(back).toBe(`${without}overrides:\n  zod: 4.1.0\n`)
  })

  it("replaces the release's own entry for the same selector, keeping the others", () => {
    const release = 'overrides:\n  zod: 4.2.0\n  undici: 7.0.0\n'
    expect(withOverrides(release, ['  zod: 4.1.0\n'])).toBe(
      'overrides:\n  undici: 7.0.0\n  zod: 4.1.0\n'
    )
  })
})
