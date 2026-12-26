// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * `pnpm kit:upgrade` over a renamed copy (`fixtures/upgrade-kit.ts`): the central case, an app with
 * one touched and one untouched scaffold file, a deleted one, a package file it edited that merges
 * cleanly, one whose merge conflicts, and a retired ownership record, taking a release; then the plan writing nothing, the apply, the commands
 * after it, a failing command, and a death between two writes that git alone undoes. Local git
 * only: no network, no install (the runner records the commands it was given).
 */
import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EXIT, verifyTree } from '../../src/upgrade/verify-lib.mjs'
import {
  type Copy,
  cloneCopy,
  editInCopy,
  type Kit,
  kitRepo,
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
 * two package files edited directly, and a 1.0 pre-release ownership record. Releases 1.0.1 and 1.0.2 are tagged; the template's mirror holds them.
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
  copy.setManifest(m => {
    // A record a 1.0 pre-release kept, which no tool reads now: the upgrade drops it.
    m.$ownership = 'the pieces of the kit this app had taken as its own'
    m.ownership = {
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
  editInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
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
    // The app and the release changed the same line of brand.ts: the app's file is kept, never
    // with markers, and the kit's change is a suggestion.
    expect(paths(p.scaffold.suggestions)).toEqual(['apps/web/src/brand.ts'])
    expect(p.scaffold.merged).toEqual([])
    expect(p.scaffold.changedByApp).toEqual([])
    expect(p.items.find((i: any) => i.kind === 'scaffold-suggestion')).toMatchObject({
      files: ['apps/web/src/brand.ts'],
      diff: 'suggestions/apps/web/src/brand.ts.diff',
      conflict: 'suggestions/apps/web/src/brand.ts.conflict',
    })
    expect(paths(p.scaffold.deletedByApp)).toEqual(['apps/web/src/gone.ts'])
    expect(paths(p.scaffold.added)).toEqual(['apps/web/src/fresh.ts', 'docs/upgrades/1.0.1.md'])
    expect(p.scaffold.skippedSurface).toEqual([
      { path: 'apps/web/src/widget/size.ts', surface: 'example-widget' },
    ])
    expect(p.scaffold.ownSinceBirth).toEqual([])
    // The app's edit and the release's change to alpha.ts merge; the two to kit-beta conflict, so
    // the file is written with its markers, to resolve before the gate.
    expect(p.packages.merged.map((x: any) => x.path)).toEqual(['packages/kit-alpha/src/alpha.ts'])
    expect(p.packages.conflicts.map((x: any) => [x.path, x.kind])).toEqual([
      ['packages/kit-beta/src/index.ts', 'conflict'],
    ])
    expect(p.items[0]).toMatchObject({
      kind: 'conflict',
      files: ['packages/kit-beta/src/index.ts'],
    })
    // The retired record goes, its note with it.
    expect(p.manifestKeys.updated).toContain('ownership')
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
        'apps/web/src/fresh.ts',
        'apps/web/src/home.ts',
        'docs/upgrades/1.0.1.md',
        'packages/kit-alpha/src/alpha.ts',
        'packages/kit-alpha/src/beta.ts',
        'packages/kit-beta/src/index.ts',
        'packages/kit-tools/release.json',
      ].sort()
    )
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    for (const s of [
      'apps/web/src/brand.ts',
      'apps/web/src/gone.ts',
      'Run `pnpm db:migrate` after the upgrade',
      'packages/kit-beta/src/index.ts',
    ]) {
      expect(md).toContain(s)
    }
    const diff = readFileSync(
      path.join(copy.root, '.upgrade/1.0.1/suggestions/apps/web/src/brand.ts.diff'),
      'utf8'
    )
    // The kit's diff, in the app's names, and the merge with its markers beside it.
    expect(diff).toContain(" export const brand = 'Acme Desk'")
    expect(diff).toContain("+export const tone = 'bright'")
    const merge = readFileSync(
      path.join(copy.root, '.upgrade/1.0.1/suggestions/apps/web/src/brand.ts.conflict'),
      'utf8'
    )
    expect(merge).toContain('<<<<<<< this app')
    expect(merge).toContain('>>>>>>> release 1.0.1')
  })

  it('applies it: each file as planned, the edited file merged, the conflicted one marked', () => {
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
    expect(copy.read('packages/kit-beta/src/index.ts')).toBe(
      "<<<<<<< this app\nexport const b = 'the app'\n=======\nexport const b = 'two'\n>>>>>>> release 1.0.1\n"
    )
    expect(copy.read('packages/kit-alpha/src/beta.ts')).toBe("export const beta = 'two'\n")
    const m = copy.manifest()
    expect(m.ownership).toBeUndefined()
    expect(m.$ownership).toBeUndefined()
    expect(m.kit.version).toBe('1.0.1')
    expect(m.history.at(-1)).toMatchObject({ at: '2026-12-04', versions: '1.0.0 → 1.0.1' })
    expect(m.replanted).toEqual({ from: '0.51.4', at: '2026-12-04', legacyRole: 'acme_desk_app' })
    // verify fails on the conflict's markers until they are resolved; then it reports the app's
    // edits (the merged file, the resolved one) and exits 0.
    const marked = verifyTree(copy.root)
    expect(marked.exitCode).toBe(1)
    expect(marked.conflictMarkers).toEqual([{ path: 'packages/kit-beta/src/index.ts', line: 1 }])
    expect(JSON.parse(copy.read('.upgrade/1.0.1/state.json')).conflicted).toEqual([
      'packages/kit-beta/src/index.ts',
    ])
    copy.write('packages/kit-beta/src/index.ts', "export const b = 'the app'\n")
    const after = verifyTree(copy.root)
    expect(after.status).toBe('differences')
    expect(after.exitCode).toBe(0)
    expect(
      after.packages
        ?.flatMap(p => p.differences)
        .find(d => d.path === 'packages/kit-beta/src/index.ts')?.kind
    ).toBe('edited')
    expect(copy.exists('.rocketflare.lock.json')).toBe(false)
    // The conflict's markers would break the commands that parse the sources: deferred.
    expect(r.commands).toEqual([
      'pnpm install --no-frozen-lockfile',
      'pnpm types',
      'node packages/kit-tools/bin/test-tiers.mjs --write',
    ])
    // The tool never runs the gate: its last line says so, with the items left.
    expect(r.out.split('\n').at(-1)).toMatch(/^\d+ items? left .*; the gate has not run\.$/)
    // Committed, the next run finds the app on the release.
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
    expect(r.commands.at(-1)).toBe('node packages/kit-tools/bin/test-tiers.mjs --write')
    expect(copy.read('apps/web/src/home.ts')).toContain("home = '/'")
    expect(r.plan.scaffold.skippedSurface).toEqual([
      { path: 'apps/web/src/gadget/index.ts', surface: 'example-gadget' },
    ])
    expect(copy.exists('apps/web/src/gadget/index.ts')).toBe(false)
  })

  it('a failing command stops the run; the report names what is left and how to undo', () => {
    const { copy } = scene()
    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'], { fail: 'pnpm types' })
    expect(r.exitCode).toBe(1)
    expect(r.commands.at(-1)).toBe('pnpm types')
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('Stopped: pnpm types failed')
    // What is left: the commands deferred for the conflict, the failed one and the rest, in order.
    expect(md).toContain(
      'node packages/kit-tools/bin/plugin-api-doc.mjs && node packages/kit-tools/bin/unit-doors.mjs && pnpm types && pnpm db:generate --name kit-1-0-1 && node packages/kit-tools/bin/test-tiers.mjs --write'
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
      ['plugin-api-doc', 'deferred: conflict markers outstanding'],
      ['unit-doors', 'deferred: conflict markers outstanding'],
      ['types', 'failed (exit 1)'],
      ['db-generate', 'not run'],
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
