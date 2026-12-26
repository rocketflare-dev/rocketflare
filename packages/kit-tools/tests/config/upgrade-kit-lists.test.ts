// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The kit's lists and its ledger move into kit-tools (1.6.0): `kitOnly`, `core`, `guidance`,
 * `retiredSurfaces` and the kit's own surfaces leave `.rocketflare.json` for
 * `packages/kit-tools/kit.json`, and `docs/ledger/` becomes `packages/kit-tools/ledger/`. An
 * upgrade to a release that has `kit.json` deletes the moved keys from the app's manifest, keeps
 * the app's own surfaces, lists a moved key the app had changed (`kit-list-edited`), deletes the
 * old ledger as untouched scaffold, and reads the base's ledger from the old place.
 * Local git only (`fixtures/upgrade-kit.ts`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readManifest } from '../../src/repository/internal/manifest.mjs'
import { EXIT } from '../../src/upgrade/verify-lib.mjs'
import { type Copy, cloneCopy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const OLD_LEDGER = 'docs/ledger/kit-alpha.json'
const LEDGER = 'packages/kit-tools/ledger/kit-alpha.json'
const KIT_LISTS = 'packages/kit-tools/kit.json'
const ledger = (hash: string) =>
  `${JSON.stringify({ rows: { 'kit-alpha/./alpha#alpha1': { kind: 'const', tier: 'public', hash, refs: [] } } }, null, 2)}\n`

/** The app's own plugin record: the app's, which no move touches. */
const ORDERS = {
  id: 'orders',
  kind: 'plugin',
  anchor: 'packages/plugin-orders/plugin.json',
  paths: ['packages/plugin-orders/**'],
}

let kit: Kit
let template: Copy
const made: Copy[] = []
beforeAll(() => {
  kit = kitRepo()
  // 1.0.1: the ledger ships in every app (it leaves `kitOnly`), and a `guidance` list and a note.
  const m = JSON.parse(kit.read('.rocketflare.json'))
  m.kitOnly = ['scripts/release.mjs']
  m.$kitOnly = 'the kit only'
  m.guidance = { kit: ['KIT.md'], app: ['CLAUDE.md'] }
  m.core = ['apps/web/src/**', 'packages/kit-*/**']
  kit.release('1.0.1', { '.rocketflare.json': `${JSON.stringify(m, null, 2)}\n` })
  template = renamedCopy(kit, '1.0.1')
  // 1.1.0 moves the lists into kit-tools and the ledger beside them.
  const lists = {
    $purpose: "the kit's lists",
    format: 1,
    retiredSurfaces: m.retiredSurfaces,
    guidance: m.guidance,
    surfaces: m.surfaces,
    $kitOnly: m.$kitOnly,
    kitOnly: m.kitOnly,
    core: m.core,
  }
  const app = { ...m }
  for (const key of ['retiredSurfaces', 'guidance', 'surfaces', 'kitOnly', '$kitOnly', 'core'])
    delete app[key]
  kit.release('1.1.0', {
    '.rocketflare.json': `${JSON.stringify(app, null, 2)}\n`,
    [KIT_LISTS]: `${JSON.stringify(lists, null, 2)}\n`,
    [OLD_LEDGER]: null,
    [LEDGER]: ledger('h2'),
  })
  // Fetch once into the template's mirror; each test then works offline on its own clone.
  const first = upgrade(template, ['--to', '1.1.0'])
  if (first.exitCode !== EXIT.clean) throw new Error(first.out)
})
afterAll(() => {
  for (const c of made) c.cleanup()
  template?.cleanup()
  kit?.cleanup()
})

function scene(edit?: (copy: Copy) => void): Copy {
  const copy = cloneCopy(template)
  made.push(copy)
  if (edit) {
    edit(copy)
    copy.commit('the app')
  }
  return copy
}

describe('an upgrade to the release that moves the kit’s lists', () => {
  it('deletes the moved keys and their notes, keeps the app’s own, and lists nothing for a copy that never changed them', () => {
    const copy = scene(c =>
      c.setManifest(m => {
        m.surfaces.push(ORDERS)
      })
    )
    expect(copy.exists(OLD_LEDGER)).toBe(true)
    const r = upgrade(copy, ['--to', '1.1.0', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(EXIT.clean)
    const p = r.plan
    expect(p.items.filter((i: any) => i.kind === 'kit-list-edited')).toEqual([])
    expect(p.manifestKeys.moved.sort()).toEqual(['core', 'guidance', 'kitOnly'])
    const after = copy.manifest()
    for (const key of ['kitOnly', '$kitOnly', 'core', 'guidance', 'retiredSurfaces'])
      expect(after, key).not.toHaveProperty(key)
    // The kit's example leaves the app's file (kit.json lists it); the app's plugin stays.
    expect(after.surfaces).toEqual([ORDERS])
    expect(after.app.slug).toBe('acme-desk')
    expect(after.kit.version).toBe('1.1.0')
    // Every reader sees the merged view: the kit's lists, then the app's own surfaces.
    const read = readManifest(copy.root).manifest as any
    expect(read.kitOnly).toEqual(['scripts/release.mjs'])
    expect(read.guidance).toEqual({ kit: ['KIT.md'], app: ['CLAUDE.md'] })
    expect(read.surfaces.map((s: any) => s.id)).toEqual(['example-widget', 'orders'])
    // The ledger moves: the old file was untouched scaffold, so it goes; the new one is the package's.
    expect(copy.exists(OLD_LEDGER)).toBe(false)
    expect(copy.exists(LEDGER)).toBe(true)
    expect(copy.exists(KIT_LISTS)).toBe(true)
    // The base's ledger is read from where 1.0.1 kept it.
    expect(p.exportChanges).toEqual([
      { package: 'kit-alpha', added: [], removed: [], changed: ['kit-alpha/./alpha#alpha1'] },
    ])
  })

  it('lists a moved key the app had changed, and the kit surface it had edited, as kit-list-edited', () => {
    const copy = scene(c =>
      c.setManifest(m => {
        m.kitOnly.push('apps/web/src/secret/**')
        m.surfaces[0].label = 'the widget, as this app calls it'
      })
    )
    const r = upgrade(copy, ['--to', '1.1.0', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(EXIT.clean)
    const edited = r.plan.items.filter((i: any) => i.kind === 'kit-list-edited')
    expect(edited.map((i: any) => i.key)).toEqual(['kitOnly', 'surfaces.example-widget'])
    expect(edited[0]).toMatchObject({
      files: ['.rocketflare.json', KIT_LISTS],
      app: ['scripts/release.mjs', 'apps/web/src/secret/**'],
      base: ['scripts/release.mjs'],
    })
    expect(edited[0].why).toMatch(/now in packages\/kit-tools\/kit\.json: re-make it there/)
    // The plan's manifest drops both all the same: kit.json is where they live now.
    const next = manifestWritten(r.plan)
    expect(next).not.toHaveProperty('kitOnly')
    expect(next.surfaces ?? []).toEqual([])
  })
})

/** The `.rocketflare.json` a plan writes, parsed. */
function manifestWritten(plan: any): any {
  const w = plan.writes.find((x: any) => x.path === '.rocketflare.json')
  return JSON.parse(Buffer.from(w.bytes).toString('utf8'))
}
