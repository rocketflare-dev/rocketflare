/**
 * `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` and the `packages/kit-tools/bin/plugin.mjs` round trip.
 *
 * Almost everything here is a rule about a plugin THIS checkout does not have installed, so almost
 * everything is exercised against a fixture. The two that are not: the barrel writer is checked
 * against the six real barrel files (if it does not reproduce their bytes, every install leaves a
 * lint diff and the gate stops passing by construction), and the last block drives the script
 * itself — `export` into a temp directory, then `add` back with a fresh id, asserting that a plan
 * run writes NOTHING. The `config` project: no database, no network.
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
  applyCoreEdits,
  appOwnedTreeReason,
  archiveSql,
  BARREL_KINDS,
  BARRELS,
  type BarrelKind,
  barrelExportName,
  barrelLines,
  barrelTarget,
  camelId,
  declaresProperty,
  hasBarrelLine,
  isolationEvidence,
  isolationEvidenceFollowing,
  isVendored,
  jsonKeyLine,
  nextPluginMigrationTag,
  normaliseBarrel,
  PLUGIN_MANIFEST_FILE,
  parsePluginRequirement,
  pluginIdProblem,
  pluginMigrationTag,
  pruneWorkerFirst,
  rangeWithin,
  removeBarrelLine,
  renderDiagnostic,
  revertCoreEdits,
  SUPPORTED_PLUGIN_BINDING_TYPES,
  skillDirProblem,
  splitRef,
  surfaceDirectories,
  tableClashes,
  toolEgressOutcome,
  tupleEntries,
  workerExportNames,
} from '../../src/plugins/internal/plugin-lib.mjs'
import { packageBarrelKinds, packageBarrelView } from '../../src/plugins/package/plugin-package.mjs'
import { SUPPORTED_PLUGIN_BINDING_TYPES as PROVISION_TYPES } from '../../src/provision/internal/plugin-resources'
import {
  MANIFEST_FILE,
  pluginSurfaces,
  readManifest,
  SIDECAR_FILE,
} from '../../src/repository/internal/manifest.mjs'
import { applyReplacements, deriveNames, KIT } from '../../src/setup/internal/rename-lib.mjs'
import type { Surface } from '../../src/upgrade/internal/upgrade-lib.d.mts'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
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

describe('plugin ids', () => {
  it('accepts a namespace and rejects everything that is not one', () => {
    expect(pluginIdProblem('approvals')).toBeNull()
    expect(pluginIdProblem('example-feature')).toBeNull()
    expect(pluginIdProblem('Approvals')).toMatch(/must match/)
    expect(pluginIdProblem('9lives')).toMatch(/must match/)
    expect(pluginIdProblem('my_plugin')).toMatch(/must match/)
    expect(pluginIdProblem('')).toMatch(/required/)
  })

  it("refuses the kit's own name, because the rename would rewrite it", () => {
    expect(pluginIdProblem(`${KIT.slug}-extras`)).toMatch(/kit's name/)
  })

  it('refuses a barrel filename', () => {
    for (const reserved of ['index', 'server', 'ui', 'schema', 'types', 'worker-exports']) {
      expect(pluginIdProblem(reserved)).toMatch(/barrel filename/)
    }
  })

  it("refuses rf and rf-*, the kit's skill namespace, as an id and as a skill", () => {
    expect(pluginIdProblem('rf')).toMatch(/reserved/)
    expect(pluginIdProblem('rf-tools')).toMatch(/reserved/)
    expect(pluginIdProblem('rfq')).toBeNull()
    expect(skillDirProblem('rf', 'rf-provision')).toMatch(/kit's namespace/)
    expect(skillDirProblem('rf', 'rf')).toMatch(/kit's namespace/)
    expect(skillDirProblem('orders', 'rf-orders')).toMatch(/kit's namespace/)
    expect(skillDirProblem('orders', 'orders-rf')).toBeNull()
  })

  it("refuses 'api', the host's plugin API directory", () => {
    expect(pluginIdProblem('api')).toMatch(/plugin API directory/)
  })

  it('camelises an id into the stem of every export name', () => {
    expect(camelId('example-feature')).toBe('exampleFeature')
    expect(camelId('a-b-c')).toBe('aBC')
    expect(camelId('orders')).toBe('orders')
    expect(barrelExportName('server', 'example-feature')).toBe('exampleFeatureServer')
    expect(barrelExportName('schema', 'example-feature')).toBeNull()
  })
})

// The shape of a real barrel, reduced to what the writer touches — a doc comment that SHOWS the
// very line the writer matches (every real barrel does), the value imports, the type import and
// the tuple.
const fixtureBarrel = `/**
 *     import { approvalsServer } from './approvals'
 *     export const SERVER_PLUGINS = [approvalsServer] as const satisfies readonly AnyServerPlugin[]
 */
import type { AnyServerPlugin } from './types'

export const SERVER_PLUGINS = [] as const satisfies readonly AnyServerPlugin[]

export const serverPlugins: readonly AnyServerPlugin[] = SERVER_PLUGINS
`

describe('a barrel line for a plugin put together by a scaffold assembly', () => {
  const P = 'apps/web/src/plugins/orders'
  const m = {
    scaffold: {
      assembly: {
        server: `${P}/server.ts`,
        ui: `${P}/ui.ts`,
        cli: 'apps/cli/src/plugins/orders/index.ts',
      },
    },
  }

  it('imports the assembly file, and takes it as the half that must exist', () => {
    expect(barrelTarget('server', 'orders', m)).toEqual({
      specifier: './orders/server',
      half: `${P}/server.ts`,
    })
    expect(barrelTarget('ui', 'orders', m)).toEqual({
      specifier: './orders/ui',
      half: `${P}/ui.ts`,
    })
    expect(barrelTarget('cli', 'orders', m).specifier).toBe('./orders')
    expect(barrelLines('server', 'orders', m)).toEqual([
      "import { ordersServer } from './orders/server'",
      'SERVER_PLUGINS entry: ordersServer',
    ])
  })

  it('keeps the fixed layout for every other barrel, and for a plugin with no assembly', () => {
    expect(barrelTarget('schema', 'orders', m)).toEqual({
      specifier: './orders/db/schema',
      half: `${P}/db/schema/index.ts`,
    })
    expect(barrelTarget('server', 'orders')).toEqual({
      specifier: './orders',
      half: `${P}/index.ts`,
    })
    expect(barrelTarget('server', 'orders', { scaffold: { mounts: {} } }).specifier).toBe(
      './orders'
    )
  })

  it('writes, finds and removes the assembly line, a round trip', () => {
    const added = addBarrelLine(fixtureBarrel, 'server', 'orders', m)
    expect(added).toContain("import { ordersServer } from './orders/server'")
    expect(hasBarrelLine(added, 'server', 'orders', m)).toBe(true)
    expect(hasBarrelLine(added, 'server', 'orders')).toBe(false)
    expect(removeBarrelLine(added, 'server', 'orders', m)).toBe(fixtureBarrel)
  })
})

describe('the barrel writer', () => {
  it('reads the code and not the doc comment that shows the same line', () => {
    // An unanchored regex finds `approvalsServer` in the header and reports a plugin nobody
    // installed — the bug this assertion exists for.
    expect(tupleEntries(fixtureBarrel, 'SERVER_PLUGINS')).toEqual([])
    expect(hasBarrelLine(fixtureBarrel, 'server', 'approvals')).toBe(false)
  })

  it('writes the import above the type import and the entry into the tuple', () => {
    const next = addBarrelLine(fixtureBarrel, 'server', 'orders')
    expect(next).toContain(
      "import { ordersServer } from './orders'\nimport type { AnyServerPlugin }"
    )
    expect(tupleEntries(next, 'SERVER_PLUGINS')).toEqual(['ordersServer'])
    expect(hasBarrelLine(next, 'server', 'orders')).toBe(true)
  })

  it('is idempotent, and sorts both the imports and the tuple', () => {
    const one = addBarrelLine(fixtureBarrel, 'server', 'orders')
    expect(addBarrelLine(one, 'server', 'orders')).toBe(one)
    const two = addBarrelLine(addBarrelLine(one, 'server', 'zebras'), 'server', 'approvals')
    const imports = two.split('\n').filter(l => l.startsWith('import { '))
    expect(imports).toEqual([
      "import { approvalsServer } from './approvals'",
      "import { ordersServer } from './orders'",
      "import { zebrasServer } from './zebras'",
    ])
    expect(tupleEntries(two, 'SERVER_PLUGINS')).toEqual([
      'approvalsServer',
      'ordersServer',
      'zebrasServer',
    ])
  })

  it('sorts a plugin whose id follows `types` below the type import, as Biome does', () => {
    const alone = addBarrelLine(fixtureBarrel, 'server', 'zebras')
    expect(alone).toContain(
      "import type { AnyServerPlugin } from './types'\nimport { zebrasServer }"
    )
    const both = addBarrelLine(alone, 'server', 'orders')
    const imports = both.split('\n').filter(l => l.startsWith('import '))
    expect(imports).toEqual([
      "import { ordersServer } from './orders'",
      "import type { AnyServerPlugin } from './types'",
      "import { zebrasServer } from './zebras'",
    ])
    expect(removeBarrelLine(both, 'server', 'orders')).toBe(alone)
  })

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

  it('re-writes an `export *` barrel as the writer would: no blank line it never writes, sorted', () => {
    const header = '/**\n * The schema barrel.\n */\n'
    const written = addBarrelLine(
      addBarrelLine(`${header}export {}\n`, 'schema', 'zebras'),
      'schema',
      'orders'
    )
    expect(written).toBe(
      `${header}export * from './orders/db/schema'\nexport * from './zebras/db/schema'\n`
    )
    // A blank line after the header, the lines out of order and a blank line at the end: what a
    // line re-pointed in place and then sorted by a formatter leaves.
    const stray = `${header}\nexport * from './zebras/db/schema'\nexport * from './orders/db/schema'\n\n`
    expect(normaliseBarrel(stray, 'schema')).toBe(written)
    expect(normaliseBarrel(written, 'schema')).toBe(written)
    // With no plugin left, the module marker is what stays.
    expect(normaliseBarrel(`${header}\n\n`, 'schema')).toBe(`${header}export {}\n`)
    // A barrel with no header comment is its lines alone.
    expect(normaliseBarrel('export {}\n', 'worker')).toBe('export {}\n')
    expect(
      normaliseBarrel(
        "\nexport * from './zebras/db/schema'\nexport * from './orders/db/schema'\n",
        'schema'
      )
    ).toBe("export * from './orders/db/schema'\nexport * from './zebras/db/schema'\n")
  })

  it('re-writes a tuple barrel as the writer would: imports and tuple sorted, one blank line', () => {
    const written = addBarrelLine(
      addBarrelLine(fixtureBarrel, 'server', 'zebras'),
      'server',
      'orders'
    )
    const stray = written
      .replace("import { ordersServer } from './orders'\n", '')
      .replace(
        "import { zebrasServer } from './zebras'",
        "import { zebrasServer } from './zebras'\nimport { ordersServer } from './orders'"
      )
      .replace('[ordersServer, zebrasServer]', '[zebrasServer, ordersServer]')
      .replace('\n\n', '\n\n\n')
    expect(stray).not.toBe(written)
    expect(normaliseBarrel(stray, 'server')).toBe(written)
  })

  it('writes one `export *` into the schema barrel and no tuple entry', () => {
    expect(barrelLines('schema', 'orders')).toEqual(["export * from './orders/db/schema'"])
    expect(barrelLines('server', 'orders')).toEqual([
      "import { ordersServer } from './orders'",
      'SERVER_PLUGINS entry: ordersServer',
    ])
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

  it('points each barrel at the file whose presence means the plugin ships that half', () => {
    expect(BARRELS.shared.half('orders')).toBe('packages/shared/src/plugins/orders/index.ts')
    expect(BARRELS.ui.half('orders')).toBe('apps/web/src/plugins/orders/ui/index.ts')
    // The shared entry is imported as `.../orders/index` — the package's `./*` export maps to a
    // FILE, so dropping the `/index` does not resolve.
    expect(BARRELS.shared.specifier('orders')).toBe('./orders/index')
  })
})

describe('core edits a plugin declares', () => {
  const VITE = `export default defineConfig({
  server: {
    proxy: {
      '/api': proxyTo(),
      '/ws': proxyTo('ws://localhost:3001', { ws: true }),
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
    dedupe: ['react', 'react-dom'],
  },
})
`
  const edits = [
    {
      file: 'apps/web/vite.config.ts',
      after: "'/ws': proxyTo(",
      lines: ["'/cubejs-api': proxyTo(),", "'/mcp': proxyTo(),"],
    },
    {
      file: 'apps/web/vite.config.ts',
      after: "'@': path.resolve(",
      lines: [
        "'@nivo/heatmap': path.resolve(__dirname, './src/plugins/analytics/ui/lib/nivo-heatmap.tsx'),",
      ],
    },
  ]

  it('inserts each line after its anchor, at the anchor indentation', () => {
    const out = applyCoreEdits(VITE, edits)
    expect(out).toContain("      '/cubejs-api': proxyTo(),")
    expect(out).toContain("      '/mcp': proxyTo(),")
    expect(out).toContain("      '@nivo/heatmap': path.resolve(")
    // the anchor line itself is untouched and still precedes what was inserted
    expect(out.indexOf("'/ws': proxyTo(")).toBeLessThan(out.indexOf("'/cubejs-api'"))
  })

  it('is idempotent — applying twice changes nothing', () => {
    const once = applyCoreEdits(VITE, edits)
    expect(applyCoreEdits(once, edits)).toBe(once)
  })

  it('reverts to the original bytes — add then remove is a round trip', () => {
    expect(revertCoreEdits(applyCoreEdits(VITE, edits), edits)).toBe(VITE)
  })

  it('throws, naming the file and the anchor, when the anchor has moved', () => {
    // Silently skipping a missing anchor is the whole failure this replaces: the build breaks
    // somewhere else entirely, with nothing pointing back at the plugin.
    expect(() =>
      applyCoreEdits(VITE, [
        { file: 'apps/web/vite.config.ts', after: 'noSuchAnchor', lines: ['x'] },
      ])
    ).toThrow(/apps\/web\/vite\.config\.ts.*noSuchAnchor/s)
  })
})

describe('run_worker_first after a release drops an API prefix (#178)', () => {
  const TOML = `[assets]
run_worker_first = [
  "/api",
  "/api/*",
  "/mcp",
  "/mcp/*",
  # analytics
  "/cubejs-api",
  "/cubejs-api/*",
  "/mcp",
  "/mcp/*",
  "/old-hook",
  "/old-hook/*",
]
`

  it("drops a duplicate of a kit-owned path and the single entry of anything else, keeping the kit's", () => {
    const r = pruneWorkerFirst(TOML, ['/mcp', '/old-hook'])
    expect(r.removed).toEqual(['/mcp', '/mcp/*', '/old-hook', '/old-hook/*'])
    expect(r.text.match(/"\/mcp"/g)).toHaveLength(1)
    expect(r.text).not.toContain('/old-hook')
    expect(r.text).toContain('"/cubejs-api/*",')
    expect(r.text.indexOf('"/mcp"')).toBeLessThan(r.text.indexOf('# analytics'))
  })

  it("never removes the kit's single entry for a path it owns, and is a no-op with nothing dropped", () => {
    const kitOnly = TOML.replace('  "/mcp",\n  "/mcp/*",\n  "/old-hook"', '  "/old-hook"')
    expect(pruneWorkerFirst(kitOnly, ['/mcp']).text).toBe(kitOnly)
    expect(pruneWorkerFirst(TOML, [])).toEqual({ text: TOML, removed: [] })
    expect(pruneWorkerFirst('name = "x"\n', ['/mcp']).text).toBe('name = "x"\n')
  })
})

describe('translation and import order', () => {
  it('moves a scope past its neighbours in the sort', () => {
    const kitOrder = [`@heroicons/react/24/outline`, `@${KIT.slug}/cli/plugins/x/index`]
    expect([...kitOrder].sort()).toEqual(kitOrder)
    const appOrder = kitOrder.map(s => applyReplacements(s, deriveNames('acme', 'Acme')).text)
    // The same two imports, in the same file, now in the WRONG order for this app.
    expect([...appOrder].sort()).not.toEqual(appOrder)
  })
})

/**
 * A ledger-shaped object, so a fixture can drive the observed half without a temp repository.
 * `missingFrom` reads `members.values()` and `has(entry, name)` and nothing else.
 */
const _fakeLedger = (rows: Array<[string, string]>) => {
  const members = new Map(
    rows.map(([entry, name]) => [`${entry} :: ${name}`, { entry, kind: 'function', name }])
  )
  return {
    members,
    size: members.size,
    has: (entry: string, name: string) => members.has(`${entry} :: ${name}`),
    get: (entry: string, name: string) => members.get(`${entry} :: ${name}`),
  }
}

describe('requirements', () => {
  const _base = { kitVersion: '0.5.0', presentSurfaces: ['feature-agents'], installedPlugins: [] }

  it('splits a requirement into an id and a floor', () => {
    expect(parsePluginRequirement('approvals')).toEqual({ id: 'approvals', minVersion: null })
    expect(parsePluginRequirement({ id: 'approvals', minVersion: '1.0.0' })).toEqual({
      id: 'approvals',
      minVersion: '1.0.0',
    })
  })

  it("calls a plugin vendored only when it is the kit's own repo with no subdirectory", () => {
    const kit = 'https://github.com/rocketflare-dev/rocketflare.git'
    expect(isVendored({ repo: kit, subdir: '' }, kit)).toBe(true)
    expect(isVendored({ repo: kit }, kit)).toBe(true)
    expect(isVendored({ repo: kit, subdir: 'plugins/x' }, kit)).toBe(false)
    expect(isVendored({ repo: 'https://github.com/acme/p.git' }, kit)).toBe(false)
    expect(isVendored(null, kit)).toBe(false)
  })
})

describe('platform declarations', () => {
  it('knows the same binding types provisioning does', () => {
    // The list lives twice — `plugin-resources.ts` for `pnpm provision`, `plugin-lib.mjs` for the
    // plain-Node install script, which cannot import a `.ts` module. This assertion is what makes
    // the duplication safe: narrow or widen one and the suite fails.
    expect([...SUPPORTED_PLUGIN_BINDING_TYPES]).toEqual([...PROVISION_TYPES])
  })

  /**
   * A DO migration tag is an identity Cloudflare has already acted on — the same thing a SQL
   * migration's name is — so the numbering is append-only and the helper never reuses one.
   */
  it('numbers a plugin migration tag append-only, per plugin', () => {
    expect(pluginMigrationTag('orders')).toBe('plugin-orders-v1')
    expect(nextPluginMigrationTag([], 'orders')).toBe('plugin-orders-v1')
    expect(nextPluginMigrationTag(['v1', 'plugin-orders-v1'], 'orders')).toBe('plugin-orders-v2')
    // Gaps are never filled: the highest wins, so a tag can only ever move forward.
    expect(nextPluginMigrationTag(['plugin-orders-v1', 'plugin-orders-v7'], 'orders')).toBe(
      'plugin-orders-v8'
    )
    // Another plugin's tags are not this plugin's sequence.
    expect(nextPluginMigrationTag(['plugin-billing-v9'], 'orders')).toBe('plugin-orders-v1')
  })
})

describe('the surface an install records', () => {
  it('turns the path globs back into the directories a remove deletes', () => {
    const surface = {
      paths: ['apps/web/src/plugins/orders/**', 'docs/plugins/orders/**'],
    } as Surface
    expect(surfaceDirectories(surface)).toEqual([
      'apps/web/src/plugins/orders',
      'docs/plugins/orders',
    ])
  })

  it('archives into another SCHEMA so the next db:generate sees nothing it knows', () => {
    const sql = archiveSql('orders', ['orders_orders'])
    expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS archive;')
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS archive."orders_orders" AS TABLE public."orders_orders";'
    )
    // The rls-coverage kit check scopes every catalog query to `public`, so the copies are invisible
    // to it — which is the whole reason for a second schema rather than a rename in place.
    expect(read('packages/kit-testkit/src/conformance/rls-coverage.ts')).toContain(
      "table_schema = 'public'"
    )
  })
})

describe("the app's own tree plugin", () => {
  const KIT_REPO = 'https://github.com/rocketflare-dev/rocketflare.git'
  const at = (source: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) =>
    ({ id: 'notes', kind: 'plugin', anchor: 'a', paths: [], source, ...extra }) as never

  it('is one by its record, by an absent or local repo, or by one of the checkout’s own remotes', () => {
    const remotes = ['git@github.com:acme/ops.git']
    const reason = (s: never) => appOwnedTreeReason(s, { kitRepo: KIT_REPO, remotes })
    expect(reason(at({ repo: 'x' }, { appOwned: true }))).toBe('its surface is recorded appOwned')
    expect(reason(at(undefined))).toBe('its surface records no source repository')
    expect(reason(at({ repo: '.' }))).toBe('its recorded repo is `.`, this app')
    expect(reason(at({ repo: 'local' }))).toBe('its recorded repo is `local`, this app')
    expect(reason(at({ repo: 'git@github.com:Acme/ops' }))).toBe(
      "its recorded repo, git@github.com:Acme/ops, is this app's own remote"
    )
  })

  it('is not one from a published repository, nor from the kit’s even when it is a remote', () => {
    const remotes = [KIT_REPO]
    const reason = (s: never) => appOwnedTreeReason(s, { kitRepo: KIT_REPO, remotes })
    expect(reason(at({ repo: 'https://github.com/rocketflare-dev/rocketflare-plugins.git' }))).toBe(
      null
    )
    expect(reason(at({ repo: `${KIT_REPO}/` }))).toBe(null)
  })
})

// ---------------------------------------------------------------- the script itself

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

/**
 * `pnpm plugin check` as the AGENT's oracle.
 *
 * It was a six-point check that said what was wrong and not how to fix it — right for a person
 * with `reference.md` open, useless to an agent, who has only the line. The two properties under
 * test are that it is EXHAUSTIVE (it verifies rules that existed only as prose) and that every
 * finding carries the edit.
 */
describe('the audit', () => {
  it('renders a finding as file, place, problem and the exact edit', () => {
    expect(
      renderDiagnostic({
        file: 'a/b.json',
        line: 7,
        problem: 'declares no version',
        fix: 'add "version": "0.1.0"',
      })
    ).toBe('a/b.json:7 declares no version — add "version": "0.1.0"')
    // No line rather than a fabricated one: the complaint is that the file is not there at all,
    // and a number that sends a reader somewhere real and wrong is worse than none.
    expect(renderDiagnostic({ file: 'a/b.ts', problem: 'is missing', fix: 'create it' })).toBe(
      'a/b.ts is missing — create it'
    )
  })

  it('finds a nested JSON key by walking the path FORWARDS', () => {
    const nested = ['{', '  "tables": "decoy",', '  "schema": {', '    "tables": []', '  }', '}']
    // The decoy is what a naive search for `"tables"` would answer, and it is the wrong line.
    expect(jsonKeyLine(nested.join('\n'), 'schema.tables')).toBe(4)
    const manifest = '{\n  "id": "orders",\n  "version": "0.1.0"\n}'
    expect(jsonKeyLine(manifest, 'id')).toBe(2)
    expect(jsonKeyLine(manifest, 'nope')).toBeNull()
  })

  it('reads the names a worker-exports half exports, and knows when it cannot', () => {
    expect(workerExportNames("export { OrdersHub } from './do'")).toEqual({
      names: ['OrdersHub'],
      opaque: false,
    })
    expect(workerExportNames("export { A as B } from './x'").names).toEqual(['B'])
    expect(workerExportNames('export class OrdersSyncWorkflow {}').names).toEqual([
      'OrdersSyncWorkflow',
    ])
    // A type is not a class Cloudflare can bind.
    expect(workerExportNames("export type { T } from './t'").names).toEqual([])
    expect(workerExportNames("export { type T } from './t'").names).toEqual([])
    // A star re-export needs the module resolved to enumerate, so BOTH directions of the check are
    // skipped rather than guessed — reporting "declares OrdersHub and does not export it" against
    // a file that plainly does teaches an author to distrust the whole audit.
    expect(workerExportNames("export * from './do'").opaque).toBe(true)
  })

  /**
   * **The mandatory tenant-isolation test, which nothing verified until now.**
   *
   * `docs/CONCEPTS.md` §16 and `.claude/rules/kit/testing-plugins.md` both say a plugin declaring tenant-scoped
   * tables MUST own a test proving another organisation cannot read its rows — *because the kit
   * cannot*. Neither `plugins.test.ts` nor `helpers/plugins.ts` mentioned isolation at all, so the
   * one area the kit treats as non-negotiable had no enforcement whatsoever.
   */
  it('refuses a stub isolation test', () => {
    // The reference plugin's own test passes it (`tests/kit-only/reference-plugin-manifest.test.ts`).
    // Two signals, because either alone is noise. Naming the property proves nothing on its own…
    expect(isolationEvidence("describe('tenant isolation', () => {})").ok).toBe(false)
    // …and creating two organisations proves nothing without a case that contrasts them.
    expect(isolationEvidence('createTestTenant(db); createTestTenant(db)').ok).toBe(false)
    expect(
      isolationEvidence("describe('tenant isolation')\ncreateTestTenant(db)\ncreateTestTenant(db)")
        .ok
    ).toBe(true)
    expect(
      isolationEvidence('const otherTenantId = x\ncreateTestTenant()\ncreateTestTenant()').ok
    ).toBe(true)
  })

  it('counts organisations made through a helper, inline or in a test-support file', () => {
    const T = 'apps/web/src/plugins/orders/tests'
    const test = [
      "import { tenantWithOwner as make } from '../fixtures'",
      "describe('tenant isolation', () => {",
      "  it('x', async () => { const a = await make(db); const b = await make(db) })",
      '})',
    ].join('\n')
    const files: Record<string, string> = {
      [`${T}/api/isolation.test.ts`]: test,
      [`${T}/fixtures.ts`]:
        "import { orgOf } from './base'\nexport async function tenantWithOwner(db) { return orgOf(db) }\n",
      [`${T}/base.ts`]: 'export const orgOf = async db => createTestTenant(db)\n',
    }
    const read = (f: string) => files[f] ?? null
    const within = (f: string) => f.startsWith(`${T}/`)
    const follow = (file = `${T}/api/isolation.test.ts`) =>
      isolationEvidenceFollowing(file, read, { within })

    // Inline: a helper called twice makes two; its body's creation counts only through the calls.
    const inline =
      "describe('tenant isolation')\nconst mk = () => createTestTenant(db)\nmk()\nmk()\n"
    expect(isolationEvidence(inline).tenantsCreated).toBe(2)
    expect(isolationEvidence(inline).ok).toBe(true)
    expect(
      isolationEvidence(
        "describe('tenant isolation')\nconst mk = () => createTestTenant(db)\nmk()\n"
      ).ok
    ).toBe(false)

    // In a fixtures file, two hops deep (fixtures → base), under an alias.
    expect(follow()).toMatchObject({ tenantsCreated: 2, ok: true })
    // Read alone, the test file shows no organisation at all: what failed `plugin check` before.
    expect(isolationEvidence(test).ok).toBe(false)
    // One hop is not enough to reach `base.ts`.
    expect(
      isolationEvidenceFollowing(`${T}/api/isolation.test.ts`, read, { within, hops: 1 }).ok
    ).toBe(false)
    // Only files `within` accepts are followed (the plugin's tests tree, in `plugin check`).
    expect(isolationEvidenceFollowing(`${T}/api/isolation.test.ts`, read).ok).toBe(true)
    expect(
      isolationEvidenceFollowing(`${T}/api/isolation.test.ts`, read, { within: () => false }).ok
    ).toBe(false)
    // No second organisation anywhere still fails.
    files[`${T}/base.ts`] = 'export const orgOf = async db => db\n'
    expect(follow()).toMatchObject({ tenantsCreated: 0, ok: false })
  })
  /**
   * The same failure mode as `declaresProperty`, in the check that matters most: a file whose
   * HEADER talks about tenant isolation, or whose two tenant creations are commented out, is talk
   * about the test rather than the test. Every source-scanning check strips comments first.
   */
  it('does not accept a commented-out isolation test', () => {
    const talk = [
      '/** Covers tenant isolation: createTestTenant twice, as a second organisation. */',
      '// createTestTenant(db)',
      '// createTestTenant(db)',
      "describe('notes', () => {})",
    ].join('\n')
    expect(isolationEvidence(talk).ok).toBe(false)
    expect(isolationEvidence(talk).tenantsCreated).toBe(0)
  })

  /**
   * **A check a COMMENT can talk its way past is worse than no check**, because it reports success.
   *
   * The fixture written to prove the `onTenantDeleted` rule works carried the sentence "declares no
   * `hooks.onTenantDeleted`" in its own doc comment, and the substring search this replaces was
   * satisfied by it — the rule passed on a plugin that plainly broke it.
   */
  it('tells a declaration from a mention of one', () => {
    expect(declaresProperty('hooks: { onTenantDeleted: async () => {} }', 'onTenantDeleted')).toBe(
      true
    )
    expect(declaresProperty('async onTenantDeleted(db) {}', 'onTenantDeleted')).toBe(true)
    expect(declaresProperty('// declares no onTenantDeleted', 'onTenantDeleted')).toBe(false)
    expect(declaresProperty('/** no onTenantDeleted here */', 'onTenantDeleted')).toBe(false)
    // A bare mention in code is not a declaration either.
    expect(declaresProperty('const x = onTenantDeleted', 'onTenantDeleted')).toBe(false)
    // A URL is not a line comment, so code after one is still read.
    expect(
      declaresProperty("const u = 'https://x.test'\nonTenantDeleted: 1", 'onTenantDeleted')
    ).toBe(true)
  })

  it('requires worker-export names to be genuine AST code exports, refusing comments and strings', () => {
    // Valid code fixtures
    expect(workerExportNames("export { OrdersHub } from './do'").names).toEqual(['OrdersHub'])
    expect(workerExportNames('export class OrdersSyncWorkflow {}').names).toEqual([
      'OrdersSyncWorkflow',
    ])
    expect(workerExportNames('export const OrdersHub = new OrdersDO()').names).toEqual([
      'OrdersHub',
    ])

    // Identifier in comment must fail
    expect(workerExportNames("// export { OrdersHub } from './do'").names).toEqual([])
    expect(workerExportNames('/* export class OrdersHub {} */').names).toEqual([])

    // Identifier in string literal must fail
    expect(workerExportNames('const s = "export { OrdersHub } from \'./do\'"').names).toEqual([])
    expect(workerExportNames("const s = 'export class OrdersHub {}'").names).toEqual([])
    expect(workerExportNames('const s = \'export * from "./do"\'').opaque).toBe(false)
  })

  it('requires declared properties to be genuine AST members, refusing comments and strings', () => {
    // Valid code fixtures
    expect(declaresProperty('hooks: { onTenantDeleted: async () => {} }', 'onTenantDeleted')).toBe(
      true
    )
    expect(declaresProperty('async onTenantDeleted(db) {}', 'onTenantDeleted')).toBe(true)
    expect(
      declaresProperty(
        'export class Service { async onTenantDeleted(db: Database) {} }',
        'onTenantDeleted'
      )
    ).toBe(true)

    // Comment must fail
    expect(declaresProperty('// onTenantDeleted: async () => {}', 'onTenantDeleted')).toBe(false)
    expect(declaresProperty('/* hooks: { onTenantDeleted: 1 } */', 'onTenantDeleted')).toBe(false)
    expect(declaresProperty('// declares no onTenantDeleted', 'onTenantDeleted')).toBe(false)

    // String literal must fail
    expect(declaresProperty('const s = "onTenantDeleted: async () => {}"', 'onTenantDeleted')).toBe(
      false
    )
    expect(declaresProperty('const config = { label: "onTenantDeleted" }', 'onTenantDeleted')).toBe(
      false
    )
    expect(declaresProperty('const s = "async onTenantDeleted(db) {}"', 'onTenantDeleted')).toBe(
      false
    )
  })

  it('requires isolation evidence to be genuine AST calls and identifiers, refusing comments and strings', () => {
    // Valid code fixture
    const valid = [
      "describe('tenant isolation', () => {",
      '  it("cannot access other organisation\'s data", async () => {',
      '    const otherTenantId = "t2"',
      '    createTestTenant(db)',
      '    createTestTenant(db)',
      '  })',
      '})',
    ].join('\n')
    expect(isolationEvidence(valid).ok).toBe(true)

    // Identifiers appearing only in comments must fail
    const commentOnly = [
      '// describe("tenant isolation", () => {})',
      '// const otherTenantId = "t2"',
      '// createTestTenant(db)',
      '// createTestTenant(db)',
    ].join('\n')
    expect(isolationEvidence(commentOnly).ok).toBe(false)
    expect(isolationEvidence(commentOnly).tenantsCreated).toBe(0)
    expect(isolationEvidence(commentOnly).named).toBe(false)
    expect(isolationEvidence(commentOnly).secondTenant).toBe(false)

    // Identifiers appearing only in string literals must fail
    const stringOnly = [
      'const d = "describe(\'tenant isolation\', () => {})"',
      'const id = "otherTenantId"',
      'const fn1 = "createTestTenant(db)"',
      'const fn2 = "createTestTenant(db)"',
    ].join('\n')
    expect(isolationEvidence(stringOnly).ok).toBe(false)
    expect(isolationEvidence(stringOnly).tenantsCreated).toBe(0)
    expect(isolationEvidence(stringOnly).named).toBe(false)
    expect(isolationEvidence(stringOnly).secondTenant).toBe(false)
  })

  it('models npm ranges conservatively for the subset test', () => {
    const yes: Array<[string, string]> = [
      ['^2.3.0', '^2.2.4'],
      ['2.2.4', '^2.2.4'],
      ['~2.5.1', '^2.2.4'],
      ['>=2.3.0 <2.4.0', '^2.2.4'],
      ['^0.2.5', '^0.2.3'],
      ['0.0.3', '^0.0.3'],
      ['2.x', '^2.0.0'],
      ['^1.2.0 || ^2.1.0', '^1.0.0 || ^2.0.0'],
      ['1.2.3', '1.2.3'],
      ['^7.9.0', '>=7'],
      ['workspace:*', 'workspace:*'],
    ]
    const no: Array<[string, string]> = [
      ['^0.3.0', '^0.2.3'],
      ['^0.0.4', '^0.0.3'],
      ['^2.0.0', '~2.2.0'],
      ['>=2.2.4', '^2.2.4'],
      ['^1.0.0 || ^3.0.0', '^1.0.0 || ^2.0.0'],
      ['^2.3.0-beta.1', '^2.2.4'],
      ['latest', '^2.2.4'],
      ['2.2.4 - 2.3.0', '^2.2.4'],
      ['npm:other@^2.3.0', '^2.2.4'],
    ]
    for (const [have, range] of yes)
      expect(rangeWithin(have, range), `${have} in ${range}`).toBe(true)
    for (const [have, range] of no)
      expect(rangeWithin(have, range), `${have} in ${range}`).toBe(false)
  })

  /**
   * **The one part of the table-naming rule that is mechanical.** The prefix itself is a convention
   * a human picks — nothing derives a table name from an id, so there is nothing to check a shape
   * against — and the collision is what actually breaks a host. Nothing else sees it: TS2308
   * catches a duplicated EXPORT name, and two plugins spelling `pgTable('orders')` under different
   * symbols compile cleanly, after which one `DROP TABLE` takes the other plugin's data.
   */
  it('catches two plugins claiming one table name, and files it against both', () => {
    const orders = { id: 'orders', schema: { tables: ['orders_items', 'orders_lines'] } }
    const billing = { id: 'billing', schema: { tables: ['billing_items', 'orders_items'] } }
    expect(tableClashes([orders, billing])).toEqual([
      { table: 'orders_items', id: 'billing', others: ['orders'] },
      { table: 'orders_items', id: 'orders', others: ['billing'] },
    ])
    // A plugin never clashes with itself on a re-read, and a manifest with no tables — or no
    // manifest at all, which is what an unreadable anchor leaves behind — contributes nothing.
    expect(tableClashes([orders, orders])).toEqual([])
    expect(tableClashes([{ id: 'orders' }, null, undefined])).toEqual([])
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

describe('splitRef', () => {
  const repo = 'https://github.com/org/plugins.git'
  it('reads a tag, a sha and a branch with a slash as the ref', () => {
    expect(splitRef(`${repo}@analytics-v4.0.0`)).toEqual({ target: repo, ref: 'analytics-v4.0.0' })
    expect(splitRef(`${repo}@34dadbf9a3d2`)).toEqual({ target: repo, ref: '34dadbf9a3d2' })
    expect(splitRef(`${repo}@kit/c1-followups`)).toEqual({ target: repo, ref: 'kit/c1-followups' })
  })
  it('never takes the git@ of an scp address or the userinfo of a URL for a ref', () => {
    const scp = 'git@github.com:org/plugins.git'
    expect(splitRef(scp)).toEqual({ target: scp, ref: null })
    expect(splitRef(`${scp}@kit/x`)).toEqual({ target: scp, ref: 'kit/x' })
    const token = 'https://token@github.com/org/plugins.git'
    expect(splitRef(token)).toEqual({ target: token, ref: null })
    expect(splitRef(`${token}@main`)).toEqual({ target: token, ref: 'main' })
    expect(splitRef(repo)).toEqual({ target: repo, ref: null })
    expect(splitRef(`${repo}@`)).toEqual({ target: `${repo}@`, ref: null })
  })
})

describe('the egress value check’s outcome', () => {
  const run = (over: Record<string, unknown>) => ({
    status: 0,
    signal: null,
    stdout: '',
    stderr: '',
    ...over,
  })

  it('says why it could not run: no script, a spawn error, a crash with its stderr, bad output', () => {
    expect(toolEgressOutcome(null).reason).toContain('tool-egress.ts does not exist')
    expect(toolEgressOutcome(run({ error: new Error('spawn pnpm ENOENT') })).reason).toBe(
      'spawn pnpm ENOENT'
    )
    const crash = toolEgressOutcome(
      run({
        status: 1,
        stderr: 'at x\n\nError: Cannot find module "@/plugins/gamma"\n  at load\n',
      })
    )
    expect(crash.report).toBeNull()
    expect(crash.reason).toBe(
      'exit 1: at x | Error: Cannot find module "@/plugins/gamma" | at load'
    )
    expect(toolEgressOutcome(run({ status: 2 })).reason).toBe('exit 2, no output')
    expect(toolEgressOutcome(run({ stdout: 'not json' })).reason).toMatch(/^its output is not JSON/)
    expect(toolEgressOutcome(run({ stdout: '{}' })).reason).toContain('no `tools`')
  })

  it('returns the report when the run printed one', () => {
    const report = { tools: [], unreadable: [] }
    expect(toolEgressOutcome(run({ stdout: JSON.stringify(report) }))).toEqual({
      report,
      reason: null,
    })
  })
})
