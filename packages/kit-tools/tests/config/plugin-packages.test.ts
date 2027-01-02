// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * Installed plugin packages (`packages/plugin-<id>/`) through the 1.x machinery: the plugin's own
 * release manifest (`buildPluginRelease`, `readPluginReleaseManifest`), `kit:verify`, and
 * `kit:upgrade` across a kit release (no lock written or read). One fixture
 * (`fixtures/plugin-package.ts`): a copy with `packages/plugin-orders` installed. The `config`
 * project: local git only, no database, no network, no install.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { isExcluded, SEALED_PACKAGE_PATH } from '../../src/setup/internal/rename-lib.mjs'
import type { InstalledPlugin } from '../../src/upgrade/plugin-compat.mjs'
import {
  formatReleaseManifest,
  hashBytes,
  packageDigest,
  readPluginReleaseManifest,
} from '../../src/upgrade/release-manifest.mjs'
import { renderReport, verifyTree } from '../../src/upgrade/verify-lib.mjs'
import {
  installPlugin,
  PLUGIN_DIR,
  PLUGIN_FILES,
  PLUGIN_ID,
  PLUGIN_PACKAGE,
  PLUGIN_SOURCE,
  PLUGIN_VERSION,
} from './fixtures/plugin-package'
import { type SealedTree, sealedTree } from './fixtures/sealed-tree'
import { type Copy, cloneCopy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { snapshot, upgrade } from './fixtures/upgrade-run'

const SERVER = `${PLUGIN_DIR}/src/server.ts`
const SCAFFOLD_APP = 'apps/web/src/plugins/orders/server.ts'

let template: SealedTree
let made: string[] = []

beforeAll(() => {
  template = sealedTree({
    files: {
      'apps/web/package.json': `${JSON.stringify({ name: '@rocketflare/web', dependencies: { '@rocketflare/plugin-orders': 'workspace:*' } })}\n`,
    },
  })
  installPlugin(template.root)
  template.git('add', '-A')
  template.git('commit', '-q', '-m', 'plugin add orders')
})
afterAll(() => rmSync(template.root, { recursive: true, force: true }))
afterEach(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
  made = []
})

/** A clone of the installed copy, `.git` included: each test changes its own. */
function app(): SealedTree {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-plugin-app-'))
  cpSync(template.root, root, { recursive: true, verbatimSymlinks: true })
  made.push(root)
  return {
    root,
    write: (rel, text) => {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      writeFileSync(path.join(root, rel), text)
    },
    git: template.git,
  }
}
const read = (t: SealedTree, rel: string) => readFileSync(path.join(t.root, rel), 'utf8')

describe("the plugin's release manifest", () => {
  it('lists the package, not itself, keyed `plugin`, with the scaffold as the app paths it lands at', () => {
    const t = app()
    const own = readPluginReleaseManifest(t.root, PLUGIN_PACKAGE)
    if ('error' in own) throw new Error(own.message)
    const m = own.manifest
    expect(m.format).toBe(1)
    expect(m.plugin).toEqual({
      id: PLUGIN_ID,
      name: '@rocketflare/plugin-orders',
      version: PLUGIN_VERSION,
    })
    expect(Object.keys(m.packages)).toEqual([PLUGIN_PACKAGE])
    const files = Object.keys(m.packages[PLUGIN_PACKAGE].files)
    expect(files).toEqual(Object.keys(PLUGIN_FILES).sort())
    expect(files).not.toContain('release.json')
    // Each scaffold file is in the package too (sealed there), and born with the same hash.
    expect(m.scaffold).toEqual({
      [SCAFFOLD_APP]: m.packages[PLUGIN_PACKAGE].files[`scaffold/${SCAFFOLD_APP}`],
    })
    expect(hashBytes(readFileSync(path.join(t.root, SCAFFOLD_APP)))).toBe(m.scaffold[SCAFFOLD_APP])
    // Written by `buildPluginRelease`, it reads back byte for byte.
    expect(formatReleaseManifest(m)).toBe(own.text)
  })

  it('refuses a scaffold that lands in a package or a record, and two paths one disk cannot hold apart', () => {
    const t = app()
    const dir = path.join(t.root, PLUGIN_DIR)
    for (const [file, why] of [
      ['scaffold/packages/kit-alpha/src/x.ts', 'is inside packages/'],
      ['scaffold/.rocketflare.lock.json', 'a record the app keeps'],
    ]) {
      const bad = app()
      expect(() => installPlugin(bad.root, { files: { [file]: 'x\n' } })).toThrow(why)
    }
    writeFileSync(path.join(dir, 'src/Server.ts'), 'x\n')
    if (readFileSync(path.join(dir, 'src/server.ts'), 'utf8') === 'x\n') return // a case-folding disk
    expect(() => installPlugin(t.root)).toThrow('differ only by case')
  })
})

describe('kit:verify over a plugin package', () => {
  it('is clean, and names the plugin package and its own release', () => {
    const t = app()
    const report = verifyTree(t.root)
    expect(report.status, renderReport(report)).toBe('clean')
    expect(report.plugins).toEqual([
      { id: PLUGIN_ID, package: PLUGIN_PACKAGE, version: PLUGIN_VERSION, state: 'sealed' },
    ])
    expect(report.packages?.find(p => p.id === PLUGIN_PACKAGE)?.kind).toBe('plugin')
    expect(renderReport(report)).toContain(
      'every kit package is release 1.0.0 and every plugin package its own release (plugin-orders 1.2.0)'
    )
  })

  it('names an edited file of the plugin package, and how its tests run', () => {
    const t = app()
    t.write(SERVER, "export const orders = 'mine'\nexport const total = 1\n")
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    const entry = report.packages?.find(p => p.id === PLUGIN_PACKAGE)
    expect(entry?.differences).toEqual([{ path: SERVER, kind: 'edited' }])
    const text = renderReport(report)
    expect(text).toContain(`plugin-orders (plugin orders ${PLUGIN_VERSION})`)
    expect(text).toContain(`edited    ${SERVER}`)
    expect(text).toContain('`pnpm test --kit plugin-orders` runs those of each package it edits')
  })

  it('in the kit repository names the export for a plugin edited there, not the kit’s own manifest', () => {
    const t = app()
    const m = JSON.parse(read(t, '.rocketflare.json'))
    t.write('.rocketflare.json', `${JSON.stringify({ ...m, app: null }, null, 2)}\n`)
    t.write(SERVER, "export const orders = 'mine'\nexport const total = 1\n")
    const text = renderReport(verifyTree(t.root))
    expect(text).toContain(`pnpm plugin export ${PLUGIN_ID} --in-place`)
    expect(text).not.toContain('CONTRIBUTING.md')
  })

  it('faults a release manifest edited to match an edited file, or of another version than its package', () => {
    const t = app()
    const text = "export const orders = 'mine'\nexport const total = 1\n"
    t.write(SERVER, text)
    const m = JSON.parse(read(t, `${PLUGIN_DIR}/release.json`))
    m.packages[PLUGIN_PACKAGE].files['src/server.ts'] = hashBytes(Buffer.from(text))
    t.write(`${PLUGIN_DIR}/release.json`, `${JSON.stringify(m)}\n`)
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    const d = report.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences[0]
    expect(d?.kind).toBe('manifest-unreadable') // its digest no longer matches its own files
    // Another release's manifest: its version is not the package's `package.json` version.
    const other = app()
    const m2 = JSON.parse(read(other, `${PLUGIN_DIR}/release.json`))
    m2.plugin.version = '1.3.0'
    other.write(`${PLUGIN_DIR}/release.json`, `${JSON.stringify(m2)}\n`)
    const again = verifyTree(other.root)
    const found = again.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences
    expect(found?.map(x => x.kind)).toEqual(['manifest-changed'])
    expect(found?.[0]?.detail).toContain(`${PLUGIN_DIR}/package.json is ${PLUGIN_VERSION}`)
    expect(renderReport(again)).toContain(`git checkout -- ${PLUGIN_DIR}/release.json`)
  })

  it('faults a recorded plugin with no folder, and a recorded folder with no manifest', () => {
    const record = (t: SealedTree) => {
      const m = JSON.parse(read(t, '.rocketflare.json'))
      m.surfaces = [
        {
          id: PLUGIN_ID,
          kind: 'plugin',
          package: '@rocketflare/plugin-orders',
          source: { repo: PLUGIN_SOURCE.repo, version: PLUGIN_VERSION },
        },
      ]
      t.write('.rocketflare.json', `${JSON.stringify(m, null, 2)}\n`)
    }
    const gone = app()
    record(gone)
    rmSync(path.join(gone.root, PLUGIN_DIR), { recursive: true })
    const r1 = verifyTree(gone.root)
    expect(r1.status).toBe('differences')
    expect(r1.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences[0]).toMatchObject({
      kind: 'package-missing',
      detail: `.rocketflare.json records plugin ${PLUGIN_ID} as installed`,
    })
    const bare = app()
    record(bare)
    rmSync(path.join(bare.root, PLUGIN_DIR, 'release.json'))
    const r2 = verifyTree(bare.root)
    expect(r2.status).toBe('differences')
    expect(r2.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences[0]?.kind).toBe(
      'manifest-missing'
    )
    // With no record, a folder whose manifest is gone is the app's own plugin.
    const unrecorded = app()
    rmSync(path.join(unrecorded.root, PLUGIN_DIR, 'release.json'))
    expect(verifyTree(unrecorded.root).plugins?.[0]?.state).toBe('app-owned')
  })

  it("reports the app's own plugin (no manifest, no record) and checks nothing of it", () => {
    const t = app()
    t.write('packages/plugin-mine/package.json', '{ "name": "@my-app/plugin-mine" }\n')
    t.write('packages/plugin-mine/src/x.ts', 'export const x = 1\n')
    const report = verifyTree(t.root)
    expect(report.status, renderReport(report)).toBe('clean')
    expect(report.plugins?.find(p => p.package === 'plugin-mine')?.state).toBe('app-owned')
    expect(renderReport(report)).toContain(
      "plugin-mine: the app's own plugin (no release manifest, no installed-plugin record): not checked"
    )
  })

  it('refuses a hostile plugin manifest: `..`, an absolute path, a case twin, a path through a symlink', () => {
    const cases: [string, (m: any, t: SealedTree) => void, string][] = [
      [
        '..',
        m => (m.packages[PLUGIN_PACKAGE].files['../kit-alpha/src/alpha.ts'] = 'a'.repeat(64)),
        "'..'",
      ],
      [
        'absolute',
        m => (m.packages[PLUGIN_PACKAGE].files['/etc/passwd'] = 'a'.repeat(64)),
        'absolute',
      ],
      [
        'case twin',
        m => (m.packages[PLUGIN_PACKAGE].files['src/Server.ts'] = 'a'.repeat(64)),
        'only by case',
      ],
      ['scaffold ..', m => (m.scaffold['../outside.ts'] = 'a'.repeat(64)), "'..'"],
      [
        'symlink',
        (m, t) => {
          symlinkSync(os.tmpdir(), path.join(t.root, PLUGIN_DIR, 'src/out'))
          m.packages[PLUGIN_PACKAGE].files['src/out/x.ts'] = 'a'.repeat(64)
        },
        'passes through the symlink packages/plugin-orders/src/out',
      ],
    ]
    for (const [name, doctor, why] of cases) {
      const t = app()
      const m = JSON.parse(read(t, `${PLUGIN_DIR}/release.json`))
      doctor(m, t)
      // The digest made true again, so only the path itself is wrong.
      m.packages[PLUGIN_PACKAGE].digest = packageDigest(m.packages[PLUGIN_PACKAGE].files)
      t.write(`${PLUGIN_DIR}/release.json`, `${JSON.stringify(m)}\n`)
      const own = readPluginReleaseManifest(t.root, PLUGIN_PACKAGE)
      expect('error' in own && own.message, name).toContain(why)
      const report = verifyTree(t.root)
      expect(report.status, name).toBe('differences')
    }
    // The manifest itself reached through a symlink.
    const t = app()
    rmSync(path.join(t.root, PLUGIN_DIR, 'release.json'))
    writeFileSync(path.join(t.root, 'elsewhere.json'), template.root)
    symlinkSync(path.join(t.root, 'elsewhere.json'), path.join(t.root, PLUGIN_DIR, 'release.json'))
    const linked = readPluginReleaseManifest(t.root, PLUGIN_PACKAGE)
    expect('error' in linked && linked.message).toContain('passes through the symlink')
  })
})

describe('the rename', () => {
  it('never translates a plugin package, as it never translates a kit package', () => {
    for (const rel of ['packages/plugin-orders/src/server.ts', 'packages/kit-ui/src/a.ts']) {
      expect(SEALED_PACKAGE_PATH.test(rel), rel).toBe(true)
      expect(isExcluded(rel), rel).toBe(true)
    }
    for (const rel of [
      'packages/shared/src/a.ts',
      'packages/plugin-/x.ts',
      'apps/web/src/plugins/orders/server.ts',
    ]) {
      expect(SEALED_PACKAGE_PATH.test(rel), rel).toBe(false)
    }
  })
})

describe('kit:upgrade with an installed plugin', () => {
  let kit: Kit
  let base: Copy
  beforeAll(() => {
    kit = kitRepo()
    base = renamedCopy(kit)
    installPlugin(base.root)
    base.commit('plugin add orders')
    kit.release('1.0.1', { 'packages/kit-alpha/src/beta.ts': "export const beta = 'two'\n" })
    const first = upgrade(base, ['--to', '1.0.1'])
    if (first.exitCode !== 0) throw new Error(first.out)
  })
  afterAll(() => {
    base?.cleanup()
    kit?.cleanup()
  })
  const scene = () => {
    const c = cloneCopy(base)
    made.push(c.root)
    return c
  }

  it("takes a kit release and keeps the plugin's bytes, recording nothing", () => {
    const copy = scene()
    const before = snapshot(copy.root)
    const plugin = (s: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(s).filter(([k]) => k.startsWith(`${PLUGIN_DIR}/`) || k === SCAFFOLD_APP)
      )
    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch', '--no-gate'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.plugins).toEqual([
      {
        id: PLUGIN_ID,
        package: PLUGIN_PACKAGE,
        version: PLUGIN_VERSION,
        status: 'cannot-compare',
        members: [],
        reason: expect.stringContaining('ships no ledger'),
      },
    ])
    expect(r.out).toContain('warning: orders: release 1.0.1 ships no ledger')
    expect(r.plan.writes.some((w: any) => w.path.startsWith(`${PLUGIN_DIR}/`))).toBe(false)
    expect(plugin(snapshot(copy.root))).toEqual(plugin(before))
    expect(JSON.parse(copy.read('.rocketflare.json')).kit.version).toBe('1.0.1')
    expect(copy.exists('.rocketflare.lock.json')).toBe(false)
    expect(verifyTree(copy.root).plugins?.[0]?.state).toBe('sealed')
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('## Installed plugins')
  })

  it('a plugin the release breaks is an item, not a refusal: the members named, the plugin not written', () => {
    const copy = scene()
    const pluginBefore = snapshot(path.join(copy.root, 'packages', PLUGIN_PACKAGE))
    const asked: InstalledPlugin[] = []
    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch', '--no-gate'], {
      comparePlugin: (plugin, target) => {
        asked.push(plugin)
        return {
          status: 'incompatible',
          members: [{ member: '@rocketflare/kit-alpha/alpha#alpha1', change: 'removed' }],
          reason: `removed in ${target.version}`,
        }
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(asked[0]).toMatchObject({
      id: PLUGIN_ID,
      package: PLUGIN_PACKAGE,
      version: PLUGIN_VERSION,
      kit: '>=1.0.0 <2',
    })
    expect(r.plan.refusals).toEqual([])
    expect(r.out).toContain('plugin orders does not fit 1.0.1')
    expect(r.out).toContain('@rocketflare/kit-alpha/alpha#alpha1 (removed)')
    const item = r.plan.items.find((i: any) => i.kind === 'plugin')
    expect(item).toMatchObject({
      plugin: PLUGIN_ID,
      status: 'incompatible',
      files: [`packages/${PLUGIN_PACKAGE}`],
    })
    expect(item.ways.join('\n')).toContain(`pnpm plugin upgrade ${PLUGIN_ID}`)
    expect(snapshot(path.join(copy.root, 'packages', PLUGIN_PACKAGE))).toEqual(pluginBefore)
    expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain('does not fit 1.0.1')
  })
})
