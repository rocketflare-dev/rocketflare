/**
 * Sealed plugin packages (`packages/plugin-<id>/`) through the 1.x machinery: the plugin's own
 * release manifest (`buildPluginRelease`, `readPluginReleaseManifest`), the lock's `plugins` key,
 * `kit:verify`, `kit:own plugin-<id> …`, and `kit:upgrade` across a kit release. One fixture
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
import { applyPlan, type OwnRequest, planOwn, renderPlan } from '../../src/upgrade/own-lib.mjs'
import type { InstalledPlugin } from '../../src/upgrade/plugin-compat.mjs'
import {
  buildLock,
  formatLock,
  formatReleaseManifest,
  hashBytes,
  LOCK_FILE,
  packageDigest,
  readLock,
  readPluginReleaseManifest,
} from '../../src/upgrade/release-manifest.mjs'
import { EXIT, renderReport, saveLock, verifyTree } from '../../src/upgrade/verify-lib.mjs'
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
const REASON = 'Changes the orders total the billing export reads'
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
const lockOf = (t: SealedTree) => JSON.parse(read(t, LOCK_FILE))

/** Plan, apply, and plan again: the second plan must have nothing to do. */
function own(t: SealedTree, request: OwnRequest) {
  const plan = planOwn(t.root, request)
  if (plan.status !== 'plan') throw new Error(renderPlan(plan, request))
  const result = applyPlan(t.root, plan)
  return { plan, result, again: planOwn(t.root, request) }
}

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
    expect(report.exitCode, renderReport(report)).toBe(EXIT.clean)
    expect(report.plugins).toEqual([
      { id: PLUGIN_ID, package: PLUGIN_PACKAGE, version: PLUGIN_VERSION, state: 'sealed' },
    ])
    expect(report.packages?.find(p => p.id === PLUGIN_PACKAGE)?.kind).toBe('plugin')
    expect(renderReport(report)).toContain(
      'every kit package is release 1.0.0 and every plugin package its own release (plugin-orders 1.2.0)'
    )
  })

  it('names a changed file of the plugin package, and the ways out for plugin-orders', () => {
    const t = app()
    t.write(SERVER, "export const orders = 'mine'\nexport const total = 1\n")
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.differences)
    const entry = report.packages?.find(p => p.id === PLUGIN_PACKAGE)
    expect(entry?.differences).toEqual([{ path: SERVER, kind: 'changed' }])
    const text = renderReport(report)
    expect(text).toContain(`plugin-orders (sealed, plugin orders ${PLUGIN_VERSION})`)
    expect(text).toContain(`changed   ${SERVER}`)
    expect(text).toContain('pnpm kit:own plugin-orders patch --reason')
    expect(text).toContain('a plugin upgrade replaces it whole')
  })

  it('catches a release manifest edited to match an edited file', () => {
    const t = app()
    const text = "export const orders = 'mine'\nexport const total = 1\n"
    t.write(SERVER, text)
    const m = JSON.parse(read(t, `${PLUGIN_DIR}/release.json`))
    m.packages[PLUGIN_PACKAGE].files['src/server.ts'] = hashBytes(Buffer.from(text))
    t.write(`${PLUGIN_DIR}/release.json`, `${JSON.stringify(m)}\n`)
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.differences)
    const d = report.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences[0]
    expect(d?.kind).toBe('manifest-unreadable') // its digest no longer matches its own files
    m.packages[PLUGIN_PACKAGE].digest = packageDigest(m.packages[PLUGIN_PACKAGE].files)
    t.write(`${PLUGIN_DIR}/release.json`, `${JSON.stringify(m)}\n`)
    const again = verifyTree(t.root)
    const kinds = again.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences.map(x => x.kind)
    expect(kinds).toEqual(['manifest-changed'])
    expect(renderReport(again)).toContain(`git checkout -- ${PLUGIN_DIR}/release.json`)
  })

  it('faults a lock row with no folder, and a folder with a manifest and no lock row', () => {
    const gone = app()
    rmSync(path.join(gone.root, PLUGIN_DIR), { recursive: true })
    const r1 = verifyTree(gone.root)
    expect(r1.exitCode).toBe(EXIT.differences)
    expect(r1.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences[0]?.kind).toBe(
      'package-missing'
    )
    const unrecorded = app()
    const lock = lockOf(unrecorded)
    delete lock.plugins
    unrecorded.write(LOCK_FILE, formatLock(lock))
    const r2 = verifyTree(unrecorded.root)
    expect(r2.exitCode).toBe(EXIT.differences)
    expect(r2.packages?.find(p => p.id === PLUGIN_PACKAGE)?.differences[0]?.kind).toBe(
      'unknown-plugin'
    )
    expect(renderReport(r2)).toContain(`git rm ${PLUGIN_DIR}/release.json`)
  })

  it("reports the app's own plugin (no manifest, no lock row) and checks nothing of it", () => {
    const t = app()
    t.write('packages/plugin-mine/package.json', '{ "name": "@my-app/plugin-mine" }\n')
    t.write('packages/plugin-mine/src/x.ts', 'export const x = 1\n')
    const report = verifyTree(t.root)
    expect(report.exitCode, renderReport(report)).toBe(EXIT.clean)
    expect(report.plugins?.find(p => p.package === 'plugin-mine')?.state).toBe('app-owned')
    expect(renderReport(report)).toContain(
      "plugin-mine: the app's own plugin (no release manifest, no lock row), unsealed (not checked)"
    )
    // kit:own has nothing to take: it is the app's already.
    const plan = planOwn(t.root, { piece: 'plugin-mine', mode: 'eject', reason: REASON })
    expect(plan.refusal?.reason).toContain("is the app's own plugin")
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
      expect(report.exitCode, name).toBe(EXIT.differences)
      // kit:own reads no path from it either.
      expect(planOwn(t.root, { piece: PLUGIN_PACKAGE, mode: 'patch', reason: REASON }).status).toBe(
        'refused'
      )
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

describe('kit:own plugin-orders', () => {
  it('patch, save, verify, release: one record, patches/plugin-orders.patch, the lock row', () => {
    const t = app()
    const opened = own(t, { piece: PLUGIN_PACKAGE, mode: 'patch', reason: REASON, kind: 'fix' })
    expect(opened.again.status).toBe('unchanged')
    expect(JSON.parse(read(t, '.rocketflare.json')).ownership[PLUGIN_PACKAGE]).toEqual({
      mode: 'patch',
      kind: 'fix',
      reason: REASON,
      since: '1.0.0',
    })
    t.write(SERVER, "export const orders = 'orders'\nexport const total = 2\n")
    expect(verifyTree(t.root).exitCode).toBe(EXIT.differences)
    const saved = own(t, { piece: PLUGIN_PACKAGE, mode: 'patch', save: true })
    expect(saved.result.verify.exitCode).toBe(EXIT.clean)
    expect(saved.again.status).toBe('unchanged')
    expect(read(t, 'patches/plugin-orders.patch')).toContain('+export const total = 2')
    const row = lockOf(t).plugins.orders
    expect(row.patched).toMatch(/^[0-9a-f]{64}$/)
    expect(lockOf(t).packages[PLUGIN_PACKAGE]).toBeUndefined()
    // --save keeps the row whole (its manifest hash, source and scaffold) and its patched digest.
    const before = lockOf(t).plugins
    expect(saveLock(t.root, verifyTree(t.root))).toEqual({ written: LOCK_FILE })
    expect(lockOf(t).plugins).toEqual(before)
    const released = own(t, { piece: PLUGIN_PACKAGE, mode: 'release' })
    expect(released.result.verify.exitCode).toBe(EXIT.clean)
    expect(read(t, SERVER)).toBe(PLUGIN_FILES['src/server.ts'])
    expect(lockOf(t).plugins.orders.patched).toBeUndefined()
    expect(JSON.parse(read(t, '.rocketflare.json')).ownership).toEqual({})
  })

  it('copies a public module out, leaves the package sealed, and refuses a private one', () => {
    const t = app()
    const { plan } = own(t, { piece: `${PLUGIN_PACKAGE}/src/server.ts`, mode: 'copy-out' })
    expect(plan.copy?.to).toBe('apps/web/src/own/plugin-orders/server.ts')
    expect(read(t, 'apps/web/src/own/plugin-orders/server.ts')).toBe(PLUGIN_FILES['src/server.ts'])
    // The scaffold's import of the module now names the copy.
    expect(read(t, SCAFFOLD_APP)).toContain("from '../../own/plugin-orders/server'")
    expect(verifyTree(t.root).exitCode).toBe(EXIT.clean)
    const priv = planOwn(t.root, { piece: `${PLUGIN_PACKAGE}/src/store.ts`, mode: 'copy-out' })
    expect(priv.refusal?.reason).toContain('private to the package')
  })

  it('ejects and seals again; --all ejects the kit and leaves the plugin sealed', () => {
    const t = app()
    own(t, { piece: PLUGIN_PACKAGE, mode: 'eject', reason: REASON })
    t.write(SERVER, 'export const orders = 1\n')
    const ejected = verifyTree(t.root)
    expect(ejected.exitCode).toBe(EXIT.clean)
    expect(ejected.plugins?.[0]?.state).toBe('ejected')
    const refused = planOwn(t.root, { piece: PLUGIN_PACKAGE, mode: 'release' })
    expect(refused.refusal?.reason).toContain(`differs from plugin orders ${PLUGIN_VERSION}`)
    own(t, { piece: PLUGIN_PACKAGE, mode: 'release', discard: true })
    expect(verifyTree(t.root).plugins?.[0]?.state).toBe('sealed')

    const all = own(t, { all: true, mode: 'eject', reason: REASON })
    expect(all.plan.ejected).toEqual(['kit-alpha', 'kit-tools'])
    expect(all.plan.notes.join('\n')).toContain('this app has left the kit')
    expect(all.plan.notes.join('\n')).toContain(
      'The installed plugin packages stay sealed (plugin-orders)'
    )
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.clean)
    expect(renderReport(report)).toContain(
      'every kit package is ejected, so this app has left the kit; its plugin packages are still sealed'
    )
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

describe('the lock', () => {
  it('records the plugin row, and keeps it through a rewrite that does not know it (format 1)', () => {
    const t = app()
    const lock = readLock(t.root)
    if ('error' in lock) throw new Error(lock.message)
    const row = lock.lock.plugins?.orders
    expect(Object.keys(row ?? {})).toEqual(['version', 'source', 'manifest', 'shipped', 'scaffold'])
    expect(row?.source).toEqual(PLUGIN_SOURCE)
    expect(row?.manifest).toBe(
      hashBytes(readFileSync(path.join(t.root, PLUGIN_DIR, 'release.json')))
    )
    expect(lock.lock.format).toBe(1)
    // A writer that knows only `packages` and `scaffold` (B2's) carries `plugins` in `extra`.
    const { plugins: _p, ...rest } = lock.lock
    const rewritten = buildLock({
      manifest: { kit: rest.kit } as never,
      manifestText: '',
      packages: rest.packages,
      scaffold: rest.scaffold,
      extra: lock.lock,
    })
    expect(rewritten.plugins).toEqual(lock.lock.plugins)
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

  it("takes a kit release, keeps the plugin's bytes and its lock row byte for byte", () => {
    const copy = scene()
    const lockBefore = copy.read(LOCK_FILE)
    const rowText = (text: string) => JSON.stringify(JSON.parse(text).plugins)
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
        reason: expect.stringContaining('ships no API table'),
      },
    ])
    expect(r.out).toContain('warning: orders: release 1.0.1: this kit ships no API table')
    expect(r.plan.writes.some((w: any) => w.path.startsWith(`${PLUGIN_DIR}/`))).toBe(false)
    expect(plugin(snapshot(copy.root))).toEqual(plugin(before))
    const lockAfter = copy.read(LOCK_FILE)
    expect(JSON.parse(lockAfter).kit.version).toBe('1.0.1')
    expect(rowText(lockAfter)).toBe(rowText(lockBefore))
    // The row's own bytes in the file are the same too.
    const rowBytes = (text: string) =>
      text.slice(text.indexOf('"plugins"'), text.indexOf('"scaffold": {\n    "'))
    expect(rowBytes(lockAfter)).toBe(rowBytes(lockBefore))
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
      hashesFrom: '1.0.0',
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

  it("does not compare an ejected plugin: it is the app's", () => {
    const copy = scene()
    copy.setManifest(m => {
      m.ownership = { [PLUGIN_PACKAGE]: { mode: 'eject', reason: REASON, since: '1.0.0' } }
    })
    copy.commit('eject orders')
    const r = upgrade(copy, ['--to', '1.0.1', '--no-fetch'], {
      comparePlugin: () => {
        throw new Error('not asked')
      },
    })
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.plugins[0].status).toBe('ejected')
  })
})
