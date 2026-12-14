/**
 * `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` and `packages/kit-tools/bin/plugin.mjs`
 * over THIS checkout, split from the package test
 * `packages/kit-tools/tests/config/plugin-lib.test.ts` (every rule, over fixtures): the barrel
 * writer is checked against the six real barrel files (if it does not reproduce their bytes, every
 * install leaves a lint diff and the gate stops passing by construction), the installed plugins
 * claim no table twice, and the last block drives the script itself — `export` into a temp
 * directory, then `add` back with a fresh id, asserting that a plan run writes NOTHING. The
 * `kit-only` project: no database, no network.
 */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addBarrelLine,
  BARREL_KINDS,
  BARRELS,
  type BarrelKind,
  barrelLines,
  barrelTarget,
  hasBarrelLine,
  isVendored,
  normaliseBarrel,
  PLUGIN_MANIFEST_FILE,
  removeBarrelLine,
  tableClashes,
} from '../../../../../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import {
  packageBarrelKinds,
  packageBarrelView,
} from '../../../../../packages/kit-tools/src/plugins/package/plugin-package.mjs'
import {
  MANIFEST_FILE,
  pluginSurfaces,
  readManifest,
  SIDECAR_FILE,
} from '../../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import type { Surface } from '../../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.d.mts'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8')

/**
 * Everything below drives the script against THIS checkout, so its subject is whatever plugin is
 * installed here rather than the kit's reference one by name. An app is expected to delete
 * `example-feature` — that is what it is for — and these tests travel into every app with the rest
 * of the kit's suite, so naming it would turn "I uninstalled the example" into a red gate.
 */
const installedHere = pluginSurfaces(readManifest().manifest)
const subject = installedHere[0]?.id ?? null
/** True when the installed plugin is a package (`packages/plugin-<id>/`), not three trees. */
const isPackage = (s: Surface | undefined) =>
  typeof (s as { package?: unknown })?.package === 'string'
/**
 * What the barrel writer reads for an installed plugin: its manifest, and for a package the
 * `package.json` name and `exports` (`packageBarrelView`), so its lines name the package. The same
 * view `plugin add|remove|check` build, so these tests hold for either shape.
 */
function viewOf(s: Surface) {
  const anchor =
    s.anchor && existsSync(path.join(REPO_ROOT, s.anchor)) ? JSON.parse(read(s.anchor)) : null
  if (!isPackage(s)) return anchor
  return packageBarrelView(anchor, JSON.parse(read(`packages/plugin-${s.id}/package.json`)))
}
const kitRepo = readManifest().manifest?.kit.repo ?? ''
const vendoredHere = installedHere.find(s => isVendored(s.source, kitRepo))?.id ?? null

describe('the barrel writer', () => {
  it.skipIf(!subject)(
    'removes exactly what it added, for every barrel, against the REAL files',
    () => {
      // If a round trip is not byte-identical, `pnpm plugin add` produces a commit that fails lint.
      // Only the barrels whose HALF the subject ships: an install writes a line per half that
      // arrived, so a plugin with no Durable Object has no line in the worker barrel and a plugin
      // with no CLI command has none in the CLI one. Asserting otherwise tests the fixture, not
      // the writer.
      // The subject's manifest: a plugin put together by a scaffold assembly is wired through it.
      // A package's halves are its assembly files and the subpaths its package.json exports.
      const m = viewOf(installedHere[0] as Surface)
      const id = subject as string
      const kinds = isPackage(installedHere[0])
        ? (packageBarrelKinds(m) as BarrelKind[])
        : BARREL_KINDS.filter(k => existsSync(path.join(REPO_ROOT, barrelTarget(k, id, m).half)))
      expect(kinds.length).toBeGreaterThan(0)
      for (const kind of kinds) {
        const original = read(BARRELS[kind].file)
        expect(hasBarrelLine(original, kind, id, m)).toBe(true)
        const without = removeBarrelLine(original, kind, id, m)
        expect(hasBarrelLine(without, kind, id, m)).toBe(false)
        expect(addBarrelLine(without, kind, id, m)).toBe(original)
        expect(addBarrelLine(original, kind, id, m)).toBe(original)
      }
    }
  )

  it('leaves every REAL barrel as it is: each is already as the writer writes it', () => {
    for (const kind of BARREL_KINDS) {
      const real = read(BARRELS[kind].file)
      expect(normaliseBarrel(real, kind), BARRELS[kind].file).toBe(real)
    }
  })

  /**
   * A TypeScript file with no top-level import or export is a SCRIPT, not a module. The schema
   * barrel is the one of the five that declares no const, so removing the last plugin left it as a
   * comment and `db/schema/index.ts`'s `export * from '../plugins/schema'` became TS2306 — the
   * whole app stopped typechecking the moment somebody uninstalled the reference plugin, which is
   * the one thing that plugin exists for.
   */
  it('leaves the schema barrel a MODULE when the last plugin goes', () => {
    const real = read(BARRELS.schema.file)
    const bare = installedHere.reduce(
      (text, s) => removeBarrelLine(text, 'schema', s.id, viewOf(s)),
      real
    )
    expect(bare).not.toMatch(/^export \* from/m)
    expect(bare).toContain('export {}')
    // …and the marker gives way to the first plugin that arrives, byte for byte.
    expect(addBarrelLine(bare, 'schema', 'orders')).not.toContain('export {}')
    // Putting every installed plugin back has to reproduce the file exactly — all of them, not
    // just the first: the moment a second plugin was installed a one-id round trip
    // stopped being the same file, and a test that only ever saw one would not have noticed.
    // Only the plugins that HAVE a schema half own a line in this barrel.
    const withSchema = installedHere.filter(s => (s.registries ?? []).includes(BARRELS.schema.file))
    const rebuilt = withSchema.reduce(
      (text, s) => addBarrelLine(text, 'schema', s.id, viewOf(s)),
      bare
    )
    if (withSchema.length > 0) expect(rebuilt).toBe(real)
  })

  /**
   * The sixth barrel, and the reason it exists rather than a `coreEdits` entry or a printed line.
   *
   * Cloudflare resolves a binding's `class_name` against the named exports of the Worker's ENTRY
   * module, so a plugin shipping a Durable Object or a Workflow needs a line in `src/worker.ts`.
   * That used to be a numbered step in the install plan, which an unattended install (CI applies
   * nothing it reads) simply did not perform: the tree built, deployed, and every request that
   * reached the binding failed. `coreEdits` would work and is the wrong shape — it would have every
   * class-shipping plugin mutating `worker.ts`, which is what a barrel exists to prevent.
   */
  it('writes one `export *` into the worker barrel, and worker.ts re-exports it permanently', () => {
    expect(barrelLines('worker', 'orders')).toEqual(["export * from './orders/worker-exports'"])
    expect(BARRELS.worker.half('orders')).toBe('apps/web/src/plugins/orders/worker-exports.ts')
    // The one line in the entry module. It names no plugin, so no install ever edits this file.
    expect(read('apps/web/src/worker.ts')).toContain("export * from './plugins/worker-exports'")
  })

  /**
   * Driven with a FIXTURE id rather than what is installed, because no plugin here ships a class —
   * and that is the state this has to hold in: `worker.ts` does `export *` from this barrel, and a
   * TypeScript file with no top-level export is a SCRIPT rather than a module (TS2306 at the
   * importer), so a bare kit must still carry the marker. The schema barrel's equivalent test can
   * use the installed set because `example-feature` does ship tables.
   */
  it('keeps the worker barrel a MODULE with no plugin in it, and round-trips byte for byte', () => {
    const real = read(BARRELS.worker.file)
    expect(real).toContain('export {}')
    const added = addBarrelLine(real, 'worker', 'orders')
    expect(added).toContain("export * from './orders/worker-exports'")
    expect(added).not.toContain('export {}')
    expect(removeBarrelLine(added, 'worker', 'orders')).toBe(real)
  })
})

/**
 * The time limit for a test that runs the plugin CLI over the WHOLE checkout (`check`, a vendored
 * `upgrade`). The `config` project's limit (`PROCESS_TEST_TIMEOUT`, 20 s) fits the kit's own tree;
 * this walk grows with the app. In an app with several domains it took 72–85 s on a 2-vCPU CI
 * runner under the full suite (9 s alone on a laptop). `TEST_LATENCY_FACTOR` raises it as it
 * raises every other limit (never lower); it is read here because a kit-tools test cannot import
 * the testkit.
 */
const WHOLE_CHECKOUT_TIMEOUT =
  180_000 * Math.max(1, Number(process.env.TEST_LATENCY_FACTOR?.trim() || 1) || 1)

const plugin = (args: string[], cwd = REPO_ROOT) => {
  try {
    return {
      status: 0,
      out: execFileSync(
        'node',
        [path.join(REPO_ROOT, 'packages/kit-tools/bin/plugin.mjs'), ...args],
        {
          cwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      ),
    }
  } catch (err) {
    const e = err as { status: number; stdout?: string; stderr?: string }
    return { status: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

type CheckJson = {
  ok: boolean
  failures: unknown[]
  warnings: unknown[]
  plugins: { id: string; minKit?: string | null; vendored?: boolean; kit?: unknown }[]
}

/** One `plugin check --json` over the whole checkout, shared by the tests that read it: it is the
 *  slowest call in this file, and its result does not change between them. */
let checkRun: { status: number; json: CheckJson } | undefined
const checkJson = () => {
  if (!checkRun) {
    const r = plugin(['check', '--json'])
    checkRun = { status: r.status, json: JSON.parse(r.out) as CheckJson }
  }
  return checkRun
}

/**
 * The installed subject as a release in `dir`, the way its own shape publishes one: a tree plugin
 * through `plugin export <id> <dir>` (its three trees and its manifest), a plugin package as its
 * package folder with the `release.json` `plugin export <dir>` writes.
 */
function releaseOfSubject(dir: string) {
  const s = installedHere[0] as Surface
  if (!isPackage(s)) return plugin(['export', s.id, dir])
  cpSync(path.join(REPO_ROOT, `packages/plugin-${s.id}`), dir, {
    recursive: true,
    filter: src => path.basename(src) !== 'node_modules',
  })
  return plugin(['export', dir])
}

/**
 * Re-badge a release in `dir` as a plugin this checkout does not have: a new id in every name and
 * folder, its own repository (so it is not vendored) and a floor this kit is at or above. Without
 * that it is simply the installed plugin, and `add` correctly refuses with exit 7.
 */
function rebadge(dir: string, to: string) {
  const s = installedHere[0] as Surface
  const from = s.id
  const bases = isPackage(s)
    ? [
        'scaffold/apps/web/src/plugins',
        'scaffold/apps/web/tests/plugins',
        'scaffold/apps/cli/src/plugins',
        'skills',
      ]
    : ['apps/web/src/plugins', 'packages/shared/src/plugins', 'apps/cli/src/plugins', 'skills']
  for (const base of bases) {
    const at = path.join(dir, base, from)
    if (existsSync(at)) renameSync(at, path.join(dir, base, to))
  }
  // A skill's frontmatter names its directory, so a rebadge renames it too.
  const skillFile = path.join(dir, `skills/${to}/SKILL.md`)
  if (existsSync(skillFile)) {
    writeFileSync(skillFile, readFileSync(skillFile, 'utf8').replace(/^name: .*$/m, `name: ${to}`))
  }
  const manifestFile = path.join(dir, isPackage(s) ? 'plugin.json' : PLUGIN_MANIFEST_FILE)
  const rebadged = JSON.parse(
    readFileSync(manifestFile, 'utf8')
      .replaceAll(from, to)
      // Its tables too: `example_` is the kit's examples' namespace, which the example
      // domains hold, and a plugin from another repository may not define a table in it.
      .replaceAll('"example_', '"smoke_')
  )
  rebadged.repo = 'https://github.com/acme/rocketflare-plugin-smoke.git'
  rebadged.minKit = '0.1.0'
  writeFileSync(manifestFile, `${JSON.stringify(rebadged, null, 2)}\n`)
  if (isPackage(s)) {
    const pkgFile = path.join(dir, 'package.json')
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
    pkg.name = String(pkg.name).replace(`plugin-${from}`, `plugin-${to}`)
    writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`)
    // The release manifest hashes what changed.
    expect(plugin(['export', dir]).status).toBe(0)
  }
}

describe('packages/kit-tools/bin/plugin.mjs, end to end', () => {
  it.skipIf(!subject)(
    'exports a plugin, adds it back under a fresh id, and writes nothing without --apply',
    () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'rf-plugin-'))
      try {
        const exported = releaseOfSubject(dir)
        expect(exported.status, exported.out).toBe(0)
        if (isPackage(installedHere[0])) {
          expect(existsSync(path.join(dir, 'plugin.json'))).toBe(true)
          expect(existsSync(path.join(dir, 'release.json'))).toBe(true)
        } else {
          expect(existsSync(path.join(dir, PLUGIN_MANIFEST_FILE))).toBe(true)
          expect(existsSync(path.join(dir, `apps/web/src/plugins/${subject}/plugin.json`))).toBe(
            true
          )
        }
        rebadge(dir, 'smoke-plugin')

        const before = BARREL_KINDS.map(k => read(BARRELS[k].file))
        const sidecarBefore = existsSync(path.join(REPO_ROOT, SIDECAR_FILE))
        const manifestBefore = read(MANIFEST_FILE)

        const plan = isPackage(installedHere[0])
          ? plugin(['add', dir])
          : plugin(['add', dir, '--local'])
        expect(plan.status, plan.out).toBe(0)
        expect(plan.out).toMatch(/Plugin {6}smoke-plugin@|Add plugin smoke-plugin /)
        expect(plan.out).toContain('Barrel lines')
        expect(plan.out).toMatch(/Nothing written\.|nothing written\./)

        // Nothing written means nothing written.
        expect(BARREL_KINDS.map(k => read(BARRELS[k].file))).toEqual(before)
        expect(read(MANIFEST_FILE)).toBe(manifestBefore)
        expect(existsSync(path.join(REPO_ROOT, SIDECAR_FILE))).toBe(sidecarBefore)
        expect(existsSync(path.join(REPO_ROOT, 'apps/web/src/plugins/smoke-plugin'))).toBe(false)
        expect(existsSync(path.join(REPO_ROOT, 'packages/plugin-smoke-plugin'))).toBe(false)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  )

  it.skipIf(!subject)('refuses to add a plugin that is already installed, by id', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rf-plugin-'))
    try {
      expect(releaseOfSubject(dir).status).toBe(0)
      const again = isPackage(installedHere[0])
        ? plugin(['add', dir])
        : plugin(['add', dir, '--local'])
      expect(again.status).toBe(7)
      expect(again.out).toMatch(/already installed/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a source with no plugin manifest', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rf-plugin-'))
    try {
      const r = plugin(['add', dir])
      expect(r.status).toBe(5)
      expect(r.out).toContain(PLUGIN_MANIFEST_FILE)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.skipIf(!vendoredHere)(
    'checks this checkout, and skips the vendored plugin’s kit range while doing it',
    () => {
      const { status, json } = checkJson()
      expect(status).toBe(0)
      const vendored = json.plugins.find(p => p.id === vendoredHere)
      expect(vendored?.vendored).toBe(true)
      // Its kit range is skipped, not checked.
      expect(vendored?.kit ?? null).toBeNull()
    },
    WHOLE_CHECKOUT_TIMEOUT
  )

  it.skipIf(!vendoredHere)(
    'defers a vendored upgrade to `pnpm kit:upgrade`',
    () => {
      const r = plugin(['upgrade', vendoredHere as string])
      expect(r.status).toBe(0)
      expect(r.out).toContain('kit:upgrade')
    },
    WHOLE_CHECKOUT_TIMEOUT
  )

  it('exits 2 on usage and 1 on an unknown plugin', () => {
    expect(plugin([]).status).toBe(2)
    expect(plugin(['add']).status).toBe(2)
    expect(plugin(['remove', 'nope']).status).toBe(1)
  })
})

describe('the audit, over this checkout', () => {
  it('finds no table claimed twice among the installed plugins', () => {
    // The installed set is clean, which is the assertion that would fail the day somebody adds a
    // plugin whose tables collide with one already here.
    const installedManifests = installedHere.map(s => {
      const anchor = path.join(REPO_ROOT, s.anchor)
      return existsSync(anchor) ? JSON.parse(read(s.anchor)) : { id: s.id }
    })
    expect(tableClashes(installedManifests)).toEqual([])
  })

  it(
    'reports the audit as DATA, with warnings kept out of the exit code',
    () => {
      const { status, json } = checkJson()
      expect(status).toBe(0)
      expect(json.ok).toBe(true)
      expect(json.failures).toEqual([])
      // `warnings` is a second list rather than a flag on the first, because `ok` has to keep
      // meaning "this exits 0".
      expect(Array.isArray(json.warnings)).toBe(true)
      if (subject) expect(json.plugins.map(p => p.id)).toContain(subject)
    },
    WHOLE_CHECKOUT_TIMEOUT
  )
})
