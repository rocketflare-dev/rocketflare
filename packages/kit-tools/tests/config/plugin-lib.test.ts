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
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { EVENT_NAME_RE, eventNameProblem } from '@rocketflare/shared/plugins'
import { describe, expect, it } from 'vitest'
import {
  addBarrelLine,
  addedByPlugins,
  addPlanJson,
  applyCoreEdits,
  appOwnedTreeReason,
  archiveSql,
  BARREL_KINDS,
  BARRELS,
  type BarrelKind,
  barrelExportName,
  barrelLines,
  barrelTarget,
  buildPluginSurface,
  camelId,
  checkRequirements,
  classifyPluginFile,
  coreEditsByFile,
  coreLineOwner,
  declaresProperty,
  dependenciesToInstall,
  dependencyClashes,
  dependencyDelta,
  deprecatedServerMembers,
  describeClash,
  eventClashes,
  findEditLine,
  findProjectTsconfig,
  hasBarrelLine,
  isolationEvidence,
  isolationEvidenceFollowing,
  isVendored,
  jsonKeyLine,
  kitOwnsCoreLine,
  EVENT_NAME_RE as LIB_EVENT_NAME_RE,
  eventNameProblem as libEventNameProblem,
  loadProjectCompilerOptions,
  missingDependencies,
  newlyAddedDependencies,
  nextAddedDependencies,
  nextPluginMigrationTag,
  PLUGIN_MANIFEST_FILE,
  parsePluginRequirement,
  partialCoreEdits,
  pinDeclaredRanges,
  planSteps,
  pluginCodeDirectories,
  pluginIdProblem,
  pluginManifestProblems,
  pluginMigrationTag,
  pluginPlatformProblems,
  pluginRoots,
  pruneWorkerFirst,
  rangeWithin,
  removeBarrelLine,
  removeSteps,
  renderAddPlan,
  renderDependencyDelta,
  renderDiagnostic,
  renderList,
  renderSteps,
  resolveSubdir,
  revertCoreEdits,
  revertCoreEditsKeeping,
  STEP_KINDS,
  SUPPORTED_PLUGIN_BINDING_TYPES,
  skillDirProblem,
  surfaceDirectories,
  tableClashes,
  tupleEntries,
  undeclaredManifestEvents,
  unresolvedPluginImports,
  unsupportedForKit,
  withoutDependencies,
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

/**
 * Why `packages/kit-tools/bin/plugin.mjs` runs biome over the files it just wrote.
 *
 * A plugin is authored in the KIT's vocabulary and translated on the way in, and translation moves
 * a package scope in the alphabet: `@heroicons/react` sorts AFTER `@acme/shared` and BEFORE
 * `@rocketflare/shared`. So a file that is correctly sorted in the kit arrives unsorted in an app
 * whose scope sorts the other way, and `pnpm lint` — the first line of the gate the install plan
 * tells you to run next — fails on a file the tool wrote. `rename.mjs` has the same problem and
 * solves it the same way.
 */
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

  it('says when an edit is partly there already, and is silent when it is all or nothing', () => {
    // The shape that bit a copy: an earlier hand-written block shared the comment lines, so only
    // the new entry went in and the file ended with two blocks and no word about it.
    const partly = applyCoreEdits(VITE, [{ ...edits[0], lines: ["'/mcp': proxyTo(),"] }] as never)
    const warnings = partialCoreEdits(partly, [edits[0]])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/vite\.config\.ts: 1 of its 2 lines were already in the file/)
    expect(partialCoreEdits(VITE, edits)).toEqual([])
    expect(partialCoreEdits(applyCoreEdits(VITE, edits), edits)).toEqual([])
  })

  it('recognises a line the host formatter wrapped: not added twice, and reverted whole (#178)', () => {
    // What Biome makes of the 105-column nivo alias after `plugin upgrade` formats vite.config.ts.
    const wrapped = applyCoreEdits(VITE, edits).replace(
      "      '@nivo/heatmap': path.resolve(__dirname, './src/plugins/analytics/ui/lib/nivo-heatmap.tsx'),",
      [
        "      '@nivo/heatmap': path.resolve(",
        '        __dirname,',
        "        './src/plugins/analytics/ui/lib/nivo-heatmap.tsx'",
        '      ),',
      ].join('\n')
    )
    expect(wrapped).toContain('        __dirname,')
    expect(applyCoreEdits(wrapped, edits)).toBe(wrapped)
    expect(partialCoreEdits(wrapped, edits)).toEqual([])
    expect(revertCoreEdits(wrapped, edits)).toBe(VITE)
    expect(findEditLine(wrapped.split('\n'), edits[1]?.lines[0] ?? '')).toMatchObject({
      start: expect.any(Number),
    })
    expect(findEditLine(VITE.split('\n'), edits[1]?.lines[0] ?? '')).toBeNull()
  })

  it('keeps a line the kit owns when a release stops declaring it', () => {
    // An old plugin release declared the `/mcp` proxy; the kit later shipped that same line, so
    // reverting the plugin's edit must leave the kit's copy where it is.
    const kitVite = VITE.replace(
      "      '/ws': proxyTo('ws://localhost:3001', { ws: true }),",
      "      '/ws': proxyTo('ws://localhost:3001', { ws: true }),\n      '/mcp': proxyTo(),"
    )
    const installed = applyCoreEdits(kitVite, edits)
    expect(installed.match(/'\/mcp'/g)).toHaveLength(1)
    const dropped = [{ ...edits[0], lines: ["'/mcp': proxyTo(),"] }] as never
    const owner = coreLineOwner('apps/web/vite.config.ts')
    const r = revertCoreEditsKeeping(installed, dropped, owner)
    expect(r.text).toBe(installed)
    expect(r.kept).toEqual(["'/mcp': proxyTo(),"])
    // Without an owner it is the plain inverse — the behaviour that lost the line.
    expect(revertCoreEdits(installed, dropped)).not.toContain("'/mcp'")
  })

  it('keeps only one copy of an owned line that ended up in the file twice', () => {
    const twice = VITE.replace(
      "      '/api': proxyTo(),",
      "      '/api': proxyTo(),\n      '/mcp': proxyTo(),\n      '/mcp': proxyTo(),"
    )
    const r = revertCoreEditsKeeping(
      twice,
      [{ ...edits[0], lines: ["'/mcp': proxyTo(),"] }] as never,
      coreLineOwner('apps/web/vite.config.ts')
    )
    expect(r.text.match(/'\/mcp'/g)).toHaveLength(1)
  })

  it("keeps a line the kit's own copy of the file carries, or another plugin declares", () => {
    const line = "'/reports': proxyTo(),"
    const withLine = applyCoreEdits(VITE, [{ ...edits[0], lines: [line] }] as never)
    const dropped = [{ ...edits[0], lines: [line] }] as never
    // The kit's release has the line: it stays.
    const fromKit = coreLineOwner('apps/web/vite.config.ts', { kitText: withLine })
    expect(revertCoreEditsKeeping(withLine, dropped, fromKit).text).toBe(withLine)
    // Another installed plugin still declares it: it stays.
    const fromPeer = coreLineOwner('apps/web/vite.config.ts', {
      otherEdits: [{ file: 'apps/web/vite.config.ts', after: "'/ws'", lines: [line] }],
    })
    expect(revertCoreEditsKeeping(withLine, dropped, fromPeer).text).toBe(withLine)
    // Nobody owns it: it goes.
    const nobody = coreLineOwner('apps/web/vite.config.ts', { kitText: VITE })
    expect(revertCoreEditsKeeping(withLine, dropped, nobody).text).toBe(VITE)
  })

  it('knows the proxy entries for paths the kit reserves', () => {
    const vite = 'apps/web/vite.config.ts'
    expect(kitOwnsCoreLine(vite, "'/mcp': proxyTo(),")).toBe(true)
    expect(kitOwnsCoreLine(vite, "'/oauth': proxyTo(),")).toBe(true)
    expect(
      kitOwnsCoreLine(vite, "'^/\\.well-known/(oauth-|openid-configuration)': proxyTo(),")
    ).toBe(true)
    expect(kitOwnsCoreLine(vite, "'/cubejs-api': proxyTo(),")).toBe(false)
    expect(kitOwnsCoreLine('apps/web/src/other.ts', "'/mcp': proxyTo(),")).toBe(false)
  })

  it("groups a manifest's edits by the file they touch", () => {
    const byFile = coreEditsByFile({ coreEdits: edits })
    expect([...byFile.keys()]).toEqual(['apps/web/vite.config.ts'])
    expect(byFile.get('apps/web/vite.config.ts')).toHaveLength(2)
  })

  it('is empty for a manifest that declares none', () => {
    expect(coreEditsByFile({}).size).toBe(0)
    expect(applyCoreEdits(VITE, [])).toBe(VITE)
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

describe('what a plugin may bring', () => {
  const roles = (p: string) => classifyPluginFile(p, 'orders').role

  it('copies the three trees and its docs at the identical path', () => {
    expect(classifyPluginFile('apps/web/src/plugins/orders/index.ts', 'orders')).toMatchObject({
      role: 'copy',
      target: 'apps/web/src/plugins/orders/index.ts',
    })
    expect(roles('packages/shared/src/plugins/orders/index.ts')).toBe('copy')
    expect(roles('apps/cli/src/plugins/orders/index.ts')).toBe('copy')
    expect(roles('docs/plugins/orders/README.md')).toBe('copy')
  })

  it("files its notes under the host's own corner for that plugin", () => {
    expect(classifyPluginFile('docs/upgrades/1.2.0.md', 'orders')).toMatchObject({
      role: 'note',
      target: 'docs/plugins/orders/upgrades/1.2.0.md',
    })
  })

  it('never copies a migration', () => {
    expect(roles('migrations/install/0001_backfill.sql')).toBe('fragment')
  })

  it("leaves the plugin repository's own tooling behind", () => {
    for (const p of [
      '.github/workflows/ci.yml',
      'package.json',
      '.gitignore',
      'pnpm-lock.yaml',
      // A plugin repo carries the kit's release script and the libs it imports — there is no
      // `pnpm plugin:release`, so cutting a release means having them. They belong to that
      // repository and never to a host, where `scripts/` is the kit's own.
      'scripts/release.mjs',
      'scripts/lib/upgrade-lib.mjs',
      // A pending porting-note fragment: the plugin's next release folds it into a released note,
      // which is all a host ever reads.
      'docs/upgrades/unreleased/new-cube.md',
      'docs/upgrades/unreleased/README.md',
    ]) {
      expect(roles(p)).toBe('repo-only')
    }
    expect(roles(PLUGIN_MANIFEST_FILE)).toBe('meta')
    expect(roles('README.md')).toBe('meta')
  })

  it('REFUSES anything that would write outside the plugin roots', () => {
    for (const p of [
      'apps/web/src/api/index.ts',
      'apps/web/wrangler.toml',
      'apps/web/src/plugins/other/index.ts',
      'packages/shared/src/jobs.ts',
      'apps/web/migrations/0001_x.sql',
    ]) {
      expect(roles(p)).toBe('refused')
    }
  })

  it('names the four roots it owns', () => {
    expect(pluginRoots('orders')).toEqual([
      'apps/web/src/plugins/orders/',
      'packages/shared/src/plugins/orders/',
      'apps/cli/src/plugins/orders/',
      'docs/plugins/orders/',
    ])
  })
})

/**
 * A ledger-shaped object, so a fixture can drive the observed half without a temp repository.
 * `missingFrom` reads `members.values()` and `has(entry, name)` and nothing else.
 */
const fakeLedger = (rows: Array<[string, string]>) => {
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
  const base = { kitVersion: '0.5.0', presentSurfaces: ['feature-agents'], installedPlugins: [] }

  it('passes when everything asked for is there', () => {
    expect(
      checkRequirements({
        ...base,
        minKit: '0.5.0',
        requires: { surfaces: ['feature-agents'], plugins: [] },
      })
    ).toEqual([])
  })

  it('reports EVERY unmet requirement, not the first', () => {
    const problems = checkRequirements({
      ...base,
      minKit: '0.6.0',
      requires: { surfaces: ['feature-analytics'], plugins: ['approvals'] },
    })
    expect(problems).toHaveLength(3)
    expect(problems[0]).toMatch(/kit 0\.5\.0 is older than this plugin's minKit 0\.6\.0/)
    expect(problems[1]).toMatch(/surface 'feature-analytics'/)
    expect(problems[2]).toMatch(/plugin 'approvals' is required and not installed/)
  })

  /**
   * A FLOOR, and the comparison is three integers. There is no range language left to be malformed,
   * which is the whole reason this replaced a matcher that threw out of the caller.
   */
  it('reads minKit as a floor with no ceiling', () => {
    expect(checkRequirements({ ...base, kitVersion: '9.9.9', minKit: '0.5.0' })).toEqual([])
    expect(checkRequirements({ ...base, kitVersion: '0.5.0', minKit: '0.5.0' })).toEqual([])
    expect(checkRequirements({ ...base, kitVersion: '0.4.9', minKit: '0.5.0' })[0]).toMatch(
      /older than this plugin's minKit/
    )
    // A range where a floor belongs is named as such rather than approximated.
    expect(checkRequirements({ ...base, minKit: '>=0.5.0' })[0]).toMatch(
      /is not a bare X\.Y\.Z version — minKit is a floor, not a range/
    )
  })

  it('checks a required plugin VERSION as a floor, not just its presence', () => {
    const installedPlugins = [{ id: 'approvals', version: '1.2.0' }]
    expect(
      checkRequirements({
        ...base,
        installedPlugins,
        requires: { plugins: [{ id: 'approvals', minVersion: '1.0.0' }] },
      })
    ).toEqual([])
    expect(
      checkRequirements({
        ...base,
        installedPlugins,
        requires: { plugins: [{ id: 'approvals', minVersion: '2.0.0' }] },
      })
    ).toEqual(["plugin 'approvals' is 1.2.0, older than the minVersion 2.0.0 this plugin needs"])
    // A bare id asks only for presence.
    expect(
      checkRequirements({ ...base, installedPlugins, requires: { plugins: ['approvals'] } })
    ).toEqual([])
  })

  /**
   * **The observed half.** Compatibility is `uses \ ledger` — a set difference over strings that
   * cannot throw — and every finding names the symbol and, where it merely moved entry, the exact
   * replacement import.
   */
  it('reports every symbol the kit no longer provides, with its replacement', () => {
    const ledger = fakeLedger([
      ['@/plugins/api', 'requestCtx'],
      ['@/plugins/api/ui', 'api'],
    ])
    expect(
      checkRequirements({ ...base, uses: { '@/plugins/api': ['requestCtx'] }, ledger })
    ).toEqual([])
    // Gone entirely: named, with no replacement invented for it.
    expect(
      checkRequirements({ ...base, uses: { '@/plugins/api': ['withAuthAndDb'] }, ledger })[0]
    ).toBe(
      "@/plugins/api :: withAuthAndDb is not in this kit's public API — no replacement: it is gone (see docs/plugin-api.md)"
    )
    // Moved entry: the replacement is a FACT the ledger already carries.
    expect(checkRequirements({ ...base, uses: { '@/plugins/api': ['api'] }, ledger })[0]).toBe(
      "@/plugins/api :: api is not in this kit's public API — import { api } from '@/plugins/api/ui'"
    )
    // No ledger handed in, nothing about the surface is checked — the CALLER owns that.
    expect(checkRequirements({ ...base, uses: { '@/plugins/api': ['gone'] } })).toEqual([])
  })

  /**
   * `plugin check` and `kit:upgrade` have to answer this identically, and once did not: check
   * printed "vendored — the floor is not checked" and exited 0 while `kit:upgrade`, in the same
   * checkout and over the same plugin, refused with exit 6. Every copy of the kit would have been
   * stopped from upgrading by the plugin the kit itself ships.
   */
  it('exempts a vendored plugin from the kit range for `kit:upgrade` too', () => {
    const kitRepo = 'https://github.com/rocketflare-dev/rocketflare.git'
    const vendored = { id: 'example', source: { repo: kitRepo, subdir: '' }, minKit: '9.0.0' }
    const third = {
      id: 'orders',
      source: { repo: 'https://github.com/acme/p.git' },
      minKit: '9.0.0',
    }
    expect(
      unsupportedForKit([vendored, third], { kitRepo, version: '0.4.0' }).map(p => p.id)
    ).toEqual(['orders'])
    // In range, nobody is unsupported; with no target version there is nothing to judge against.
    expect(unsupportedForKit([third], { kitRepo, version: '9.1.0' })).toEqual([])
    expect(unsupportedForKit([third], { kitRepo, version: null })).toEqual([])
  })

  it('splits a requirement into an id and a floor', () => {
    expect(parsePluginRequirement('approvals')).toEqual({ id: 'approvals', minVersion: null })
    expect(parsePluginRequirement({ id: 'approvals', minVersion: '1.0.0' })).toEqual({
      id: 'approvals',
      minVersion: '1.0.0',
    })
  })

  it('does not hold a VENDORED plugin to a kit floor', () => {
    // It ships inside the kit, so the same release cut both: the floor describes the kit it came
    // with, and checking it makes the kit fail against itself for the whole of the release that
    // raises it.
    expect(checkRequirements({ ...base, kitVersion: '0.4.0', minKit: '0.5.0' })).toHaveLength(1)
    expect(
      checkRequirements({ ...base, kitVersion: '0.4.0', minKit: '0.5.0', vendored: true })
    ).toEqual([])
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

const fixtureManifest = {
  id: 'orders',
  label: 'Orders',
  version: '1.1.0',
  repo: 'https://github.com/acme/rocketflare-plugin-orders.git',
  subdir: '',
  minKit: '0.5.0',
  uses: { '@/plugins/api': ['requestCtx'] },
  requires: { surfaces: [], plugins: [] },
  dependencies: { 'apps/web': { 'date-fns': '^3.0.0' } },
  bindings: [{ type: 'kv', binding: 'ORDERS_KV', name: 'orders' }],
  crons: ['0 3 * * *'],
  apiPrefixes: ['/orders-webhook'],
  vars: [
    { key: 'ORDERS_MODE', example: '50' },
    { key: 'ORDERS_TOKEN', secret: true },
  ],
  workerExports: ['OrdersWorkflow'],
  schema: { tables: ['orders_orders', 'orders_lines'], rlsExcluded: [] },
}

describe('platform declarations', () => {
  it('knows the same binding types provisioning does', () => {
    // The list lives twice — `plugin-resources.ts` for `pnpm provision`, `plugin-lib.mjs` for the
    // plain-Node install script, which cannot import a `.ts` module. This assertion is what makes
    // the duplication safe: narrow or widen one and the suite fails.
    expect([...SUPPORTED_PLUGIN_BINDING_TYPES]).toEqual([...PROVISION_TYPES])
  })

  it('refuses a binding type provisioning cannot write, at INSTALL time', () => {
    // Otherwise it installs cleanly, deploys, and 503s on the first request that reads it off
    // `Cloudflare.Env` — days later, for somebody else.
    expect(pluginPlatformProblems(fixtureManifest)).toEqual([])
    const problems = pluginPlatformProblems({
      ...fixtureManifest,
      bindings: [
        { type: 'kv', binding: 'A', name: 'a' },
        { type: 'd1', binding: 'B', name: 'b' },
        { type: 'hyperdrive', binding: 'C', name: 'c' },
      ],
    })
    expect(problems).toHaveLength(2)
    expect(problems[0]).toMatch(/binding B declares type 'd1'/)
    expect(problems[1]).toMatch(/supported: kv, queue, r2, workflow, durable_object, images/)
  })

  /**
   * `workflow` and `durable_object` graduated when the sixth barrel landed, and only then: a
   * `class_name` resolves against the named exports of `src/worker.ts`, so before
   * `plugins/worker-exports.ts` made a plugin's class reachable there, either block would have
   * named a class nothing exported — and `wrangler deploy` refuses the whole SCRIPT for that,
   * which is worse than refusing the install. `d1` and `vectorize` still have no such mechanism.
   */
  it('accepts a workflow and a durable object, and demands what each block cannot be written without', () => {
    expect(
      pluginPlatformProblems({
        ...fixtureManifest,
        bindings: [
          {
            type: 'workflow',
            binding: 'ORDERS_SYNC',
            name: 'sync',
            className: 'OrdersSyncWorkflow',
          },
          {
            type: 'durable_object',
            binding: 'ORDERS_HUB',
            className: 'OrdersHub',
            storage: 'sqlite',
          },
        ],
      })
    ).toEqual([])

    // No class → a block pointing at nothing.
    expect(
      pluginPlatformProblems({
        ...fixtureManifest,
        bindings: [{ type: 'workflow', binding: 'W', name: 'w' }],
      })
    ).toContainEqual(expect.stringContaining('declares no className'))
    // A workflow name is ACCOUNT-scoped, so it is the half that must differ between environments.
    expect(
      pluginPlatformProblems({
        ...fixtureManifest,
        bindings: [{ type: 'workflow', binding: 'W', className: 'W' }],
      })
    ).toContainEqual(expect.stringContaining('declares no name'))
    // Storage is REQUIRED rather than defaulted: a namespace cannot be migrated between the two,
    // so guessing it is not something anybody can undo.
    expect(
      pluginPlatformProblems({
        ...fixtureManifest,
        bindings: [{ type: 'durable_object', binding: 'H', className: 'H' }],
      })
    ).toContainEqual(expect.stringContaining('storage'))
    // …and it is meaningless anywhere else.
    expect(
      pluginPlatformProblems({
        ...fixtureManifest,
        bindings: [{ type: 'kv', binding: 'K', name: 'k', storage: 'sqlite' }],
      })
    ).toContainEqual(expect.stringContaining('only a durable_object has'))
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
  it('is built from the plugin manifest plus the three facts only the host knows', () => {
    const surface = buildPluginSurface(fixtureManifest, {
      repo: fixtureManifest.repo,
      subdir: '',
      commit: 'abc123',
      at: '2026-09-17',
    })
    expect(surface).toMatchObject({
      id: 'orders',
      kind: 'plugin',
      label: 'Orders',
      anchor: 'apps/web/src/plugins/orders/plugin.json',
      source: { repo: fixtureManifest.repo, subdir: '', version: '1.1.0', commit: 'abc123' },
      installedAt: '2026-09-17',
      history: [],
    })
    expect(surface.paths).toContain('apps/web/src/plugins/orders/**')
    // Always, whether the plugin declared it or not: `add` copies the plugin's release notes to
    // `docs/plugins/<id>/upgrades/`, so a surface that did not name them would leave the host with
    // files no surface classifies (`kit-manifest.test.ts`) and a `remove` that leaves them behind.
    expect(surface.paths).toContain('docs/plugins/orders/**')
    expect(surface.registries).toContain('apps/web/src/plugins/server.ts')
    expect(surface.minKit).toBe('0.5.0')
    // No record unless the install says what it brought in.
    expect(surface).not.toHaveProperty('addedDependencies')
    const recorded = buildPluginSurface(fixtureManifest, {
      repo: fixtureManifest.repo,
      at: '2026-09-17',
      addedDependencies: { 'apps/web': ['zod'] },
    })
    expect(recorded.addedDependencies).toEqual({ 'apps/web': ['zod'] })
  })

  it('records an UNDECLARED floor as null, never as a wildcard', () => {
    // A wildcard reads as "checked, and anything is allowed", and it put such a plugin beyond every
    // gate there is: `checkRequirements`, `unsupportedForKit` and `kit:upgrade` all skip a falsy
    // floor, so a plugin that declared nothing was carried across a major kit version without a
    // word. Null is the same silence — but `plugin check` and the install plan both say it aloud.
    const silent = { id: 'orders', label: 'Orders', version: '1.1.0', repo: 'https://x.test/o.git' }
    const surface = buildPluginSurface(silent, { repo: silent.repo, at: '2026-09-17' })
    expect(surface.minKit).toBeNull()
    expect(surface.requires?.surfaces).toEqual([])
    expect(surface.requires?.plugins).toEqual([])
  })

  it('turns the path globs back into the directories a remove deletes', () => {
    const surface = {
      paths: ['apps/web/src/plugins/orders/**', 'docs/plugins/orders/**'],
    } as Surface
    expect(surfaceDirectories(surface)).toEqual([
      'apps/web/src/plugins/orders',
      'docs/plugins/orders',
    ])
  })

  it('checks the imports of the trees the host compiles, never an example under docs/', () => {
    const surface = {
      id: 'orders',
      paths: [
        'apps/web/src/plugins/orders/**',
        'packages/shared/src/plugins/orders/**',
        'apps/cli/src/plugins/orders/**',
        'docs/plugins/orders/**',
        '.claude/skills/orders-admin/**',
        // A longer id sharing the prefix is another plugin's tree.
        'apps/web/src/plugins/orders-extra/**',
      ],
    } as Surface
    expect(pluginCodeDirectories(surface)).toEqual([
      'apps/web/src/plugins/orders',
      'packages/shared/src/plugins/orders',
      'apps/cli/src/plugins/orders',
    ])
  })

  it('archives into another SCHEMA so the next db:generate sees nothing it knows', () => {
    const sql = archiveSql('orders', ['orders_orders'])
    expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS archive;')
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS archive."orders_orders" AS TABLE public."orders_orders";'
    )
    // `rls-coverage.test.ts` scopes every catalog query to `public`, so the copies are invisible
    // to it — which is the whole reason for a second schema rather than a rename in place.
    expect(read('apps/web/tests/api/rls-coverage.test.ts')).toContain("table_schema = 'public'")
  })

  it('lists installed plugins, marking the ones that live in the sidecar', () => {
    const surface = buildPluginSurface(fixtureManifest, {
      repo: fixtureManifest.repo,
      commit: 'abc123',
      at: '2026-09-17',
    })
    expect(renderList([surface], { sidecarIds: ['orders'] })[0]).toMatch(
      /orders.*1\.1\.0.*\(local\)/
    )
    expect(renderList([])).toEqual(['No plugins installed.'])
    expect(renderList([surface], { appOwned: new Set(['orders']) })[0]).toMatch(
      /^orders\s+1\.1\.0\s+this app's own\s/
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

describe('the install plan', () => {
  const plan = {
    manifest: fixtureManifest,
    source: { repo: fixtureManifest.repo, subdir: '', ref: '1.1.0', commit: 'abc123def4567' },
    host: {
      label: 'Acme Logistics (acme)',
      kitVersion: '0.5.0',
      recordsIn: MANIFEST_FILE,
      translated: true,
    },
    vendored: false,
    problems: [] as string[],
    files: [
      {
        path: 'apps/web/src/plugins/orders/index.ts',
        role: 'copy' as const,
        root: 'apps/web/src/plugins/orders/',
      },
      { path: 'docs/upgrades/1.1.0.md', role: 'note' as const },
      { path: 'migrations/install/0001_seed.sql', role: 'fragment' as const },
    ],
    byRoot: { 'apps/web/src/plugins/orders/': 1 },
    barrels: ['shared', 'server', 'ui', 'schema', 'worker', 'cli'] as const,
    verify: 'The Orders page lists one order.',
  }

  it('names every thing the script will NOT do for you', () => {
    const text = renderAddPlan({ ...plan, barrels: [...plan.barrels] }).join('\n')
    // The schema migration is the host's, always.
    expect(text).toContain('pnpm db:generate --name plugin-orders-1.1.0')
    expect(text).toContain('CREATE TABLE orders_orders, orders_lines')
    // The platform half is one command per environment, not a hand edit of two
    // tomls — `pnpm provision cloudflare <env>` reads the same declarations off the surface.
    expect(text).toContain('pnpm provision cloudflare staging')
    expect(text).toContain('kv binding ORDERS_KV')
    expect(text).toContain('cron "0 3 * * *"')
    expect(text).toContain('route prefix /orders-webhook')
    expect(text).toContain('[vars] ORDERS_MODE')
    // A secret is TWO steps, because the key and the value are different kinds of work.
    expect(text).toContain('add `ORDERS_TOKEN=` to apps/web/.dev.vars.example')
    expect(text).toContain('pnpm provision secrets <env>')
    expect(text).not.toMatch(/\[vars\] ORDERS_TOKEN/)
    // NOT a step any more: `workerExports` became the sixth barrel, so the class reaches
    // `src/worker.ts` through a line `plugin add` writes rather than one a person is told to write.
    expect(text).not.toContain('apps/web/src/worker.ts')
    expect(text).toContain('apps/web/src/plugins/worker-exports.ts')
    expect(text).toContain('paste migrations/install/0001_seed.sql')
    expect(text).toContain('pnpm gate')
    // "by hand" is retired: every step says which KIND it is, and carries its own assertion.
    expect(text).not.toContain('by hand')
    expect(text).toContain('Human steps')
    expect(text).toContain('Agent steps')
    expect(text).toContain('assert')
  })

  it('shows where it came from, where it is recorded, and whether it was translated', () => {
    const text = renderAddPlan({ ...plan, barrels: [...plan.barrels] }).join('\n')
    expect(text).toContain('orders@1.1.0 — Orders')
    expect(text).toContain('@ 1.1.0 (abc123def456)')
    expect(text).toContain(`records into ${MANIFEST_FILE}`)
    expect(text).toContain("translated into Acme Logistics (acme)'s vocabulary")
    expect(text).toContain("Verify (from the plugin's own note)")
    expect(text).toContain('The Orders page lists one order.')
    for (const kind of BARREL_KINDS) expect(text).toContain(BARRELS[kind].file)
  })

  it('shows an unmet requirement as a ✖ beside the others', () => {
    const text = renderAddPlan({
      ...plan,
      barrels: [...plan.barrels],
      problems: ["kit 0.4.0 is older than this plugin's minKit 0.5.0"],
    }).join('\n')
    expect(text).toContain('✖ kit 0.4.0 is older than')
    expect(text).not.toContain('✔ kit')
  })

  it('says a vendored plugin is not held to the floor', () => {
    const text = renderAddPlan({ ...plan, barrels: [...plan.barrels], vendored: true }).join('\n')
    expect(text).toContain('vendored — shipped with the kit')
  })

  it('WARNS rather than ticking when the plugin declares no floor', () => {
    // The plan is what a person reads before saying yes, and "no version will ever be checked
    // against this" is not the same sentence as a tick.
    const silent = { id: 'orders', label: 'Orders', version: '1.1.0', repo: 'https://x.test/o.git' }
    const text = renderAddPlan({
      ...plan,
      manifest: silent,
      barrels: [...plan.barrels],
    }).join('\n')
    expect(text).toContain('declares no minKit')
    expect(text).not.toContain('✔ kit')
  })
})

// ---------------------------------------------------------------- the script itself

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
      const r = plugin(['check'])
      expect(r.status).toBe(0)
      expect(r.out).toContain(vendoredHere)
      expect(r.out).toContain('vendored')
    }
  )

  it.skipIf(!vendoredHere)('defers a vendored upgrade to `pnpm kit:upgrade`', () => {
    const r = plugin(['upgrade', vendoredHere as string])
    expect(r.status).toBe(0)
    expect(r.out).toContain('kit:upgrade')
  })

  it('exits 2 on usage and 1 on an unknown plugin', () => {
    expect(plugin([]).status).toBe(2)
    expect(plugin(['add']).status).toBe(2)
    expect(plugin(['remove', 'nope']).status).toBe(1)
  })
})

/**
 * The step taxonomy. "By hand" is retired as a phrase because it answers neither question
 * that matters to whatever performs the step — and installs are performed by AGENTS as often as by
 * people, for whom prose is not a control.
 *
 * The two assertions that carry weight here are what is ABSENT and what is HUMAN. Absent, because a
 * step becomes declarative by being MECHANISED (Parts 1 and 2) rather than by being reworded; and
 * human, because that list must only ever hold things that are not automatable in principle.
 */
describe('the step taxonomy', () => {
  const classy = {
    ...fixtureManifest,
    bindings: [
      { type: 'kv', binding: 'ORDERS_KV', name: 'orders' },
      { type: 'durable_object', binding: 'ORDERS_HUB', className: 'OrdersHub', storage: 'sqlite' },
    ],
  }

  it('has exactly three kinds, and only two of them ever reach a plan', () => {
    expect([...STEP_KINDS]).toEqual(['declarative', 'agent', 'human'])
    const kinds = new Set(planSteps(classy).map(s => s.kind))
    expect(kinds.has('declarative')).toBe(false)
  })

  it('drops every step Parts 1 and 2 mechanised', () => {
    const steps = planSteps(classy)
    const text = JSON.stringify(steps)
    // The barrel lines, the sixth included: `plugin add` writes them.
    expect(text).not.toContain('worker.ts')
    expect(text).not.toContain('barrel')
    // The toml blocks, the cron, the prefixes and the DO migration tag: `provision cloudflare`
    // writes them. What survives is the one INVOCATION, which somebody still has to run.
    expect(text).not.toContain('[[durable_objects')
    expect(text).not.toContain('[[migrations]]')
    expect(steps.filter(s => s.id === 'provision')).toHaveLength(1)
  })

  it('gives every step a command, an observable result and the assertion that proves it', () => {
    const every = [
      ...planSteps(classy, { fragments: ['migrations/0001.sql'] }),
      ...removeSteps(classy),
    ]
    for (const s of every) {
      expect(s.kind, s.id).toMatch(/^(agent|human)$/)
      for (const field of ['id', 'title', 'command', 'expect', 'assert'] as const)
        expect(String(s[field]).length, `${s.id}.${field}`).toBeGreaterThan(0)
    }
  })

  it('splits a secret into an agent step (the key) and a human step (the value)', () => {
    const steps = planSteps(fixtureManifest)
    const key = steps.find(s => s.id === 'secret-key:ORDERS_TOKEN')
    const value = steps.find(s => s.id === 'secret-value:ORDERS_TOKEN')
    expect(key?.kind).toBe('agent')
    expect(key?.assert).toContain('grep')
    // A credential is the one thing nothing can derive, which is the whole test for `human`.
    expect(value?.kind).toBe('human')
  })

  it('makes every destructive part of a REMOVE human, and nothing else', () => {
    const steps = removeSteps(classy, { archive: true, migrationTag: 'plugin-orders-v2' })
    const human = steps.filter(s => s.kind === 'human').map(s => s.id)
    // A `DROP TABLE`, the archive copy taken or knowingly skipped, a `deleted_classes` migration
    // that deletes a namespace and its contents, and live resources that may hold somebody's data.
    expect(human).toEqual(['archive', 'drop-migration', 'do-migration', 'deprovision'])
    expect(steps.filter(s => s.kind === 'agent').map(s => s.id)).toEqual([
      'dependencies:apps/web',
      'gate',
    ])
    // The DO tag is the NEXT free one, never a reused identity.
    expect(steps.find(s => s.id === 'do-migration')?.command).toContain('plugin-orders-v2')
    expect(steps.find(s => s.id === 'do-migration')?.command).toContain('deleted_classes')
  })

  it('renders human steps FIRST and under their own heading', () => {
    // A human step printed among the commands reads as one more command. The grouping is the
    // difference between a plan somebody acts on and a plan somebody skims.
    const text = renderSteps(planSteps(fixtureManifest)).join('\n')
    expect(text.indexOf('Human steps')).toBeLessThan(text.indexOf('Agent steps'))
    expect(text).toContain('       assert  ')
  })
})

describe('the plan as JSON', () => {
  it('carries every step with its kind, so a human step is a field and not a paragraph', () => {
    const json = addPlanJson({
      manifest: fixtureManifest,
      source: { repo: fixtureManifest.repo, subdir: '', ref: '1.1.0', commit: 'abc123' },
      host: { label: 'Acme', kitVersion: '0.6.1', recordsIn: MANIFEST_FILE, translated: true },
      vendored: false,
      problems: [],
      files: [
        { path: 'apps/web/src/plugins/orders/index.ts', role: 'copy' },
        { path: 'migrations/0001_seed.sql', role: 'fragment' },
      ],
      byRoot: { 'apps/web/src/plugins/orders/': 1 },
      barrels: ['server', 'worker'],
      verify: null,
    }) as Record<string, any>

    expect(json.plugin).toEqual({ id: 'orders', version: '1.1.0', label: 'Orders' })
    expect(json.installable).toBe(true)
    expect(json.files.fragments).toEqual(['migrations/0001_seed.sql'])
    expect(json.barrels).toContainEqual({
      kind: 'worker',
      file: 'apps/web/src/plugins/worker-exports.ts',
      lines: ["export * from './orders/worker-exports'"],
    })
    for (const step of json.steps) expect(['agent', 'human']).toContain(step.kind)
    expect(json.steps.some((s: { kind: string }) => s.kind === 'human')).toBe(true)
    // The fragment reached the steps, which is what makes `files` and `steps` one answer rather
    // than two that can disagree.
    expect(json.steps.some((s: { id: string }) => s.id === 'data-fragment')).toBe(true)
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

  it('names the FIELD and its legal values, never "invalid manifest"', () => {
    const problems = pluginManifestProblems({
      id: 'Orders',
      version: 'one',
      repo: 42,
      minKit: '>=0.6.0',
      uses: 'everything',
      requires: { kit: '>=0.6.0', surfaces: 'feature-agents', plugins: [{}], pluginApi: 3 },
      dependencies: { 'apps/web': { 'date-fns': 3 } },
      bindings: [{ type: 'd1', binding: 'B', name: 'b' }],
      crons: ['* * *'],
      apiPrefixes: '/orders',
      vars: [{ key: 'ORDERS_TOKEN', secret: 'yes' }],
      schema: { tables: 'orders_orders' },
      coreEdits: [{ file: 'apps/web/vite.config.ts' }],
    })
    expect(problems.map(p => p.field)).toEqual(
      expect.arrayContaining([
        'id',
        'version',
        'repo',
        'apiPrefixes',
        'minKit',
        'uses',
        // Both replaced fields are refused BY NAME rather than ignored: a manifest still carrying
        // one was written against a contract this kit no longer honours, and silence would install
        // it and let the staleness surface later as something else entirely.
        'requires.kit',
        'requires.surfaces',
        'requires.plugins',
        'requires.pluginApi',
        'dependencies',
        'bindings',
        'crons',
        'vars',
        'schema.tables',
        'coreEdits',
      ])
    )
    // The whole point: a problem with no fix is the thing being replaced.
    for (const p of problems) expect(p.fix.length, p.field).toBeGreaterThan(0)
  })

  it('reads a manifest that is not an object at all', () => {
    expect(pluginManifestProblems(null)[0].problem).toMatch(/not a JSON object/)
    expect(pluginManifestProblems('{}')[0].problem).toMatch(/not a JSON object/)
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

  it('fails closed when TypeScript cannot resolve dependencies', () => {
    // Unresolved dependency must produce unresolved import results and fail closed
    const bad = unresolvedPluginImports({
      'apps/web/src/plugins/broken-plugin/index.ts': [
        'import { something } from "completely-nonexistent-package"',
        'export const a = 1',
      ].join('\n'),
    })
    expect(bad.length).toBeGreaterThan(0)
    expect(bad[0].specifier).toBe('completely-nonexistent-package')
    expect(bad[0].line).toBe(1)
    expect(bad[0].file).toBe('apps/web/src/plugins/broken-plugin/index.ts')
    expect(bad[0].message).toContain('completely-nonexistent-package')
    // Must not be labelled as a genuine TS2307 diagnostic
    expect((bad[0] as unknown as Record<string, unknown>).code).toBeUndefined()

    // Valid dependency resolves cleanly
    const good = unresolvedPluginImports({
      'apps/web/src/plugins/valid-plugin/index.ts': [
        'import { z } from "zod"',
        'import fs from "node:fs"',
        'import type { WorkflowStep } from "cloudflare:workers"',
        'import "./style.css"',
        'export const schema = z.object({ id: z.string() })',
      ].join('\n'),
      'apps/web/src/plugins/valid-plugin/style.css': 'body { color: red; }',
    })
    expect(good).toEqual([])

    // Non-existent asset import fails
    const missingAsset = unresolvedPluginImports({
      'apps/web/src/plugins/valid-plugin/index.ts': 'import "./missing-style.css"',
    })
    expect(
      missingAsset.some(
        d => d.specifier === './missing-style.css' && d.message.includes('missing-style.css')
      )
    ).toBe(true)
  })

  it('supports Vite query imports like ?raw and ?url when target files exist, and fails when missing', () => {
    const validWithQueries = unresolvedPluginImports({
      'apps/web/src/plugins/query-plugin/index.ts': [
        'import text from "./prompt.txt?raw"',
        'import url from "./icon.svg?url"',
        'import worker from "./task.ts?worker"',
        'export const prompt = text',
      ].join('\n'),
      'apps/web/src/plugins/query-plugin/prompt.txt': 'You are a helpful assistant.',
      'apps/web/src/plugins/query-plugin/icon.svg': '<svg></svg>',
      'apps/web/src/plugins/query-plugin/task.ts': 'export const run = () => {};',
    })
    expect(validWithQueries).toEqual([])

    // Truly missing Vite query imports must still fail
    const missingRaw = unresolvedPluginImports({
      'apps/web/src/plugins/query-plugin/index.ts': 'import text from "./missing-prompt.txt?raw"',
    })
    expect(missingRaw.some(d => d.specifier === './missing-prompt.txt?raw')).toBe(true)

    const missingUrl = unresolvedPluginImports({
      'apps/web/src/plugins/query-plugin/index.ts': 'import url from "./missing-icon.svg?url"',
    })
    expect(missingUrl.some(d => d.specifier === './missing-icon.svg?url')).toBe(true)

    const missingPkgRaw = unresolvedPluginImports({
      'apps/web/src/plugins/query-plugin/index.ts':
        'import text from "completely-nonexistent-package?raw"',
    })
    expect(missingPkgRaw.some(d => d.specifier === 'completely-nonexistent-package?raw')).toBe(true)
  })

  it('determines project configuration and resolves imports per project (web, cli, shared)', () => {
    // findProjectTsconfig maps files to their containing project's tsconfig
    expect(findProjectTsconfig('apps/web/src/plugins/foo/index.ts')).toMatch(
      /apps[/\\]web[/\\]tsconfig\.json$/
    )
    expect(findProjectTsconfig('apps/cli/src/plugins/foo/index.ts')).toMatch(
      /apps[/\\]cli[/\\]tsconfig\.json$/
    )
    expect(findProjectTsconfig('packages/shared/src/plugins/foo/index.ts')).toMatch(
      /packages[/\\]shared[/\\]tsconfig\.json$/
    )

    // loadProjectCompilerOptions loads resolved tsconfig options with baseUrl and path aliases
    const webOpts = loadProjectCompilerOptions('apps/web/tsconfig.json')
    expect(webOpts.paths).toBeDefined()
    expect(webOpts.paths?.['@/*']).toEqual(['./src/*'])
    expect(String(webOpts.pathsBasePath)).toMatch(/apps[/\\]web$/)

    // Relative imports resolve in their respective project contexts
    const validCliAndShared = unresolvedPluginImports({
      'apps/cli/src/plugins/my-cli/index.ts': [
        'import { helper } from "./helper"',
        'export const run = helper()',
      ].join('\n'),
      'apps/cli/src/plugins/my-cli/helper.ts': 'export const helper = () => "ok";',
      'packages/shared/src/plugins/my-shared/index.ts': [
        'import { sharedUtil } from "./util"',
        'export const val = sharedUtil',
      ].join('\n'),
      'packages/shared/src/plugins/my-shared/util.ts': 'export const sharedUtil = 42;',
    })
    expect(validCliAndShared).toEqual([])

    // apps/cli does not have @/* alias configured; web alias must not leak to cli
    const invalidCliAlias = unresolvedPluginImports({
      'apps/cli/src/plugins/my-cli/index.ts': 'import { something } from "@/some-web-module"',
    })
    expect(invalidCliAlias.some(d => d.specifier === '@/some-web-module')).toBe(true)

    // packages/shared does not have @/* alias configured
    const invalidSharedAlias = unresolvedPluginImports({
      'packages/shared/src/plugins/my-shared/index.ts':
        'import { something } from "@/some-web-module"',
    })
    expect(invalidSharedAlias.some(d => d.specifier === '@/some-web-module')).toBe(true)
  })

  it("resolves a plugin with its own tsconfig.json against its package's, keeping the host's aliases", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'plugin-tsconfig-'))
    try {
      mkdirSync(path.join(root, 'apps/web/src/plugins/foo'), { recursive: true })
      writeFileSync(path.join(root, 'apps/web/package.json'), '{}')
      writeFileSync(path.join(root, 'apps/web/tsconfig.json'), '{}')
      // A tsconfig the plugin ships for its own editor, with no package.json beside it.
      writeFileSync(path.join(root, 'apps/web/src/plugins/foo/tsconfig.json'), '{}')
      expect(findProjectTsconfig('apps/web/src/plugins/foo/index.ts', root)).toBe(
        path.join(root, 'apps/web/tsconfig.json').replace(/\\/g, '/')
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('handles configuration-reading and parsing errors clearly', () => {
    // Non-existent tsconfig throws clear error
    expect(() => loadProjectCompilerOptions('nonexistent-path/tsconfig.json')).toThrow(
      /TypeScript configuration not found/
    )

    // Malformed JSON tsconfig throws clear error
    const tmpBad = path.resolve('bad-syntax-tsconfig.json').replace(/\\/g, '/')
    writeFileSync(tmpBad, '{ invalid json')
    try {
      expect(() => loadProjectCompilerOptions(tmpBad)).toThrow(
        /Failed to read TypeScript configuration/
      )
    } finally {
      rmSync(tmpBad, { force: true })
    }

    // Invalid compiler options throw clear error
    const tmpBadOptions = path.resolve('bad-options-tsconfig.json').replace(/\\/g, '/')
    writeFileSync(
      tmpBadOptions,
      JSON.stringify({ compilerOptions: { target: 'invalid-target-value' } })
    )
    try {
      expect(() => loadProjectCompilerOptions(tmpBadOptions)).toThrow(
        /Failed to parse TypeScript configuration/
      )
    } finally {
      rmSync(tmpBadOptions, { force: true })
    }
  })

  it('names a deprecated ServerPlugin member a plugin declares, with its replacement', () => {
    const names = (src: string) => deprecatedServerMembers(src).map(m => m.replacement)
    expect(names('export const server = { agentTools: ctx => [] }')).toEqual(['tools'])
    expect(names('const p = { agentTools(ctx) { return [] } }')).toEqual(['tools'])
    // The new name, a comment, and a CALL through the old name are none of them declarations.
    expect(names('export const server = { tools: ctx => [] }')).toEqual([])
    expect(names('// agentTools: was the old name')).toEqual([])
    expect(names('await plugin.agentTools(ctx)')).toEqual([])
  })

  /**
   * The `??` bug, which was hit for real installing from a monorepo.
   *
   * Nullish-coalescing falls through only on `null`/`undefined`, so a manifest shipping
   * `"subdir": ""` — which every root-level plugin does — BEAT an explicit `--subdir`. Nothing
   * fails at install: it fails at the next `pnpm plugin upgrade`, which diffs and applies against
   * the recorded path and finds the plugin nowhere.
   */
  it('lets an explicit --subdir beat a manifest that ships an empty one', () => {
    expect(resolveSubdir({ flag: 'plugins/orders', manifest: '', source: 'plugins/orders' })).toBe(
      'plugins/orders'
    )
    // …and the manifest still wins when no flag was typed.
    expect(resolveSubdir({ flag: null, manifest: 'plugins/orders' })).toBe('plugins/orders')
    expect(resolveSubdir({ flag: '', manifest: '', source: 'plugins/orders' })).toBe(
      'plugins/orders'
    )
    expect(resolveSubdir({ flag: '/plugins/orders/', manifest: null })).toBe('plugins/orders')
    expect(resolveSubdir({})).toBe('')
  })

  /**
   * **Nothing checked that a declared dependency was ever installed.** `plugin add --apply` really
   * runs `pnpm --dir <pkg> add <name>@<range>`, and nothing looked again — so an install whose
   * `pnpm add` failed part-way, or a `remove` whose PRINTED `pnpm remove` somebody ran, left a
   * plugin whose imports cannot resolve while every other check read as clean.
   */
  it('catches a declared dependency the host package does not have', () => {
    const manifest = { id: 'orders', dependencies: { 'apps/web': { 'date-fns': '^3.0.0' } } }
    expect(missingDependencies(manifest, { 'apps/web': { dependencies: {} } })).toEqual([
      { pkg: 'apps/web', name: 'date-fns', range: '^3.0.0', have: null },
    ])
    // A different range is reported separately rather than as the same fault: `package.json` is
    // `manual` in `.rocketflare.json`, so an operator is entitled to have pinned it themselves.
    expect(
      missingDependencies(manifest, { 'apps/web': { dependencies: { 'date-fns': '^4.0.0' } } })
    ).toEqual([{ pkg: 'apps/web', name: 'date-fns', range: '^3.0.0', have: '^4.0.0' }])
    // A devDependency counts: what matters is whether the import resolves.
    expect(
      missingDependencies(manifest, { 'apps/web': { devDependencies: { 'date-fns': '^3.0.0' } } })
    ).toEqual([])
  })

  /**
   * **Kit CI went red the minute react-grid-layout 2.3.0 was published (2026-10-05).** The analytics
   * plugin declares `^2.2.4`; `pnpm add react-grid-layout@^2.2.4` saved `^2.3.0` (the resolved
   * version behind the save-prefix), and the audit then demanded string equality. A host range
   * INSIDE the declared one is what "the plugin can live with it" means; wider or disjoint is not.
   */
  it('accepts a host range inside the declared one — the ^<resolved> pnpm add leaves behind', () => {
    const manifest = {
      id: 'analytics',
      dependencies: { 'apps/web': { 'react-grid-layout': '^2.2.4', 'drizzle-cube': '0.8.3' } },
    }
    const host = (rgl: string, cube = '0.8.3') => ({
      'apps/web': { dependencies: { 'react-grid-layout': rgl, 'drizzle-cube': cube } },
    })
    // The drifted tree every install produced (and every copy already holds): passes.
    expect(missingDependencies(manifest, host('^2.3.0'))).toEqual([])
    expect(dependencyClashes(manifest, { packageJsons: host('^2.3.0') })).toEqual([])
    // An operator's narrower pin passes too.
    expect(missingDependencies(manifest, host('2.2.5'))).toEqual([])
    expect(missingDependencies(manifest, host('~2.2.4'))).toEqual([])
    // Wider, disjoint or older does not.
    for (const bad of ['^2.0.0', '^3.0.0', '>=2.2.4', '*', '^2.2.3', '1.5.4']) {
      expect(missingDependencies(manifest, host(bad))).toEqual([
        { pkg: 'apps/web', name: 'react-grid-layout', range: '^2.2.4', have: bad },
      ])
    }
    // An exact declared version admits nothing but itself.
    expect(missingDependencies(manifest, host('^2.2.4', '^0.8.3'))).toHaveLength(1)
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
   * The install half: it writes the DECLARED range, not what the registry resolved that minute, and
   * it leaves a dependency the host already holds inside the declared range alone.
   */
  it("installs only what is unsatisfied, and pins the declared range back over pnpm's ^<resolved>", () => {
    const manifest = {
      id: 'analytics',
      dependencies: {
        'apps/web': { 'react-grid-layout': '^2.2.4', d3: '^7.9.0', recharts: '^3.10.1' },
        'apps/cli': {},
      },
    }
    expect(
      dependenciesToInstall(manifest, {
        'apps/web': { dependencies: { d3: '^7.9.0', recharts: '^3.11.0' } },
      })
    ).toEqual({ 'apps/web': { 'react-grid-layout': '^2.2.4' } })
    // A disjoint pin is reinstalled (and surfaced as a clash); nothing to do is an empty plan.
    expect(
      dependenciesToInstall(manifest, {
        'apps/web': {
          dependencies: { 'react-grid-layout': '^1.4.0', d3: '^7.9.0', recharts: '^3.10.1' },
        },
      })
    ).toEqual({ 'apps/web': { 'react-grid-layout': '^2.2.4' } })
    expect(
      dependenciesToInstall(manifest, {
        'apps/web': {
          dependencies: { 'react-grid-layout': '^2.3.0', d3: '^7.9.0', recharts: '^3.10.1' },
        },
      })
    ).toEqual({})

    // What `pnpm add react-grid-layout@^2.2.4` writes once 2.3.0 is out — a fake resolved-newer
    // version — and the declared range written back, sections and formatting kept.
    const afterPnpmAdd = `${JSON.stringify(
      {
        name: '@x/web',
        dependencies: { d3: '^7.9.0', 'react-grid-layout': '^2.3.0' },
        devDependencies: { recharts: '^3.11.0' },
      },
      null,
      2
    )}\n`
    const pinned = pinDeclaredRanges(afterPnpmAdd, manifest.dependencies['apps/web'])
    expect(JSON.parse(pinned)).toEqual({
      name: '@x/web',
      dependencies: { d3: '^7.9.0', 'react-grid-layout': '^2.2.4' },
      devDependencies: { recharts: '^3.10.1' },
    })
    expect(pinned.endsWith('}\n')).toBe(true)
    expect(pinned).toContain('\n  "dependencies": {\n    "d3"')
    // Already declared → the very same text (no write, no `pnpm install`), and an absent name is
    // not invented.
    expect(pinDeclaredRanges(pinned, manifest.dependencies['apps/web'])).toBe(pinned)
    expect(JSON.parse(pinDeclaredRanges(pinned, { 'left-pad': '^1.0.0' }))).not.toHaveProperty(
      'dependencies.left-pad'
    )
  })

  /**
   * **`pnpm add` silently overwrites the range in the host's `package.json`**, so two plugins
   * wanting different majors of one package was last-install-wins with nothing said — at the exact
   * moment somebody is approving an install that carries full Worker and database access.
   */
  it('detects a version clash with the host and with a peer plugin, before anything is written', () => {
    const manifest = { id: 'orders', dependencies: { 'apps/web': { recharts: '^2.12.0' } } }
    const withHost = dependencyClashes(manifest, {
      packageJsons: { 'apps/web': { dependencies: { recharts: '^3.0.0' } } },
    })
    expect(withHost).toHaveLength(1)
    expect(describeClash(withHost[0])).toContain('this plugin wants ^2.12.0')
    expect(describeClash(withHost[0])).toContain('^3.0.0')

    const withPeer = dependencyClashes(manifest, {
      installed: [{ id: 'analytics', dependencies: { 'apps/web': { recharts: '^3.0.0' } } }],
    })
    expect(withPeer).toHaveLength(1)
    expect(withPeer[0].holder).toContain('analytics')

    // Agreement is not a clash, and a plugin never clashes with itself on a re-read.
    expect(
      dependencyClashes(manifest, {
        packageJsons: { 'apps/web': { dependencies: { recharts: '^2.12.0' } } },
        installed: [{ id: 'orders', dependencies: { 'apps/web': { recharts: '^9.0.0' } } }],
      })
    ).toEqual([])
  })

  /**
   * `plugin upgrade` and dependencies: what changed between the installed release's declarations
   * and the new one's, and what the host does about each. A dependency is only removed when it
   * was demonstrably the plugin's — a plugin's `addedDependencies` record says a plugin brought it
   * in, nobody else declares it, and the host holds exactly the range this plugin declared.
   */
  describe('the dependency delta an upgrade applies', () => {
    const v1 = {
      id: 'orders',
      dependencies: {
        'apps/web': {
          'left-pad': '^1.0.0',
          'is-odd': '^2.0.0',
          shared: '^1.0.0',
          pinned: '^1.0.0',
        },
        'apps/cli': {},
      },
    }
    const host = (deps: Record<string, string>) => ({ 'apps/web': { dependencies: deps } })
    const installedHost = host({
      'left-pad': '^1.0.0',
      'is-odd': '^2.0.0',
      shared: '^1.0.0',
      pinned: '1.0.5',
    })

    it('installs an added dependency and re-ranges a raised one', () => {
      const v2 = {
        id: 'orders',
        dependencies: {
          'apps/web': { ...v1.dependencies['apps/web'], 'left-pad': '^2.0.0', zod: '^3.0.0' },
        },
      }
      const delta = dependencyDelta(v1, v2, { packageJsons: installedHost })
      expect(delta.install).toEqual({ 'apps/web': { 'left-pad': '^2.0.0', zod: '^3.0.0' } })
      expect(delta.remove).toEqual({})
      expect(delta.clashes).toEqual([])
      expect(delta.changes.map(c => [c.name, c.change, c.action])).toEqual([
        ['left-pad', 'changed', 'install'],
        ['zod', 'added', 'install'],
      ])
    })

    it('leaves alone what the host already holds inside the new range', () => {
      const v2 = {
        id: 'orders',
        dependencies: { 'apps/web': { ...v1.dependencies['apps/web'], 'left-pad': '^1.2.0' } },
      }
      const delta = dependencyDelta(v1, v2, { packageJsons: host({ 'left-pad': '^1.3.0' }) })
      expect(delta.install).toEqual({})
      expect(delta.changes).toEqual([
        expect.objectContaining({ name: 'left-pad', change: 'changed', action: 'none' }),
      ])
    })

    // Every package v1 could drop was brought in by a plugin.
    const addedAll = { 'apps/web': ['is-odd', 'pinned', 'shared'] }

    it('removes a dependency only when it was the plugin’s, and says why it keeps the rest', () => {
      const v2 = { id: 'orders', dependencies: { 'apps/web': { 'left-pad': '^1.0.0' } } }
      const delta = dependencyDelta(v1, v2, {
        packageJsons: installedHost,
        installed: [
          { id: 'orders', dependencies: v1.dependencies },
          { id: 'billing', dependencies: { 'apps/web': { shared: '^1.0.0' } } },
        ],
        addedByPlugins: addedAll,
      })
      // Owned: nobody else declares it and the host holds exactly what v1 declared.
      expect(delta.remove).toEqual({ 'apps/web': ['is-odd'] })
      const byName = Object.fromEntries(delta.changes.map(c => [c.name, c]))
      expect(byName['is-odd'].action).toBe('remove')
      // Shared with another installed plugin.
      expect(byName.shared.action).toBe('keep')
      expect(byName.shared.reason).toContain("the 'billing' plugin")
      // The operator narrowed it (or the kit holds it): not the plugin's to take away.
      expect(byName.pinned.action).toBe('keep')
      expect(byName.pinned.reason).toContain('1.0.5')
      // Already gone from the host: nothing to do.
      expect(
        dependencyDelta(v1, v2, { packageJsons: host({}), addedByPlugins: addedAll }).remove
      ).toEqual({})
      // A plugin is never its own peer.
      expect(
        dependencyDelta(v1, v2, {
          packageJsons: installedHost,
          installed: [{ id: 'orders', dependencies: v1.dependencies }],
          addedByPlugins: addedAll,
        }).remove
      ).toEqual({ 'apps/web': ['is-odd', 'shared'] })
    })

    it('never removes a package the host declared first, even at exactly the plugin’s old range', () => {
      // The kit itself declares is-odd@^2.0.0; the plugin declared the same range and then dropped
      // it. Equal strings say nothing about who put it there — only the record does.
      const v2 = { id: 'orders', dependencies: { 'apps/web': { 'left-pad': '^1.0.0' } } }
      const delta = dependencyDelta(v1, v2, {
        packageJsons: installedHost,
        installed: [{ id: 'orders', dependencies: v1.dependencies }],
        addedByPlugins: { 'apps/web': ['shared'] },
      })
      expect(delta.remove).toEqual({ 'apps/web': ['shared'] })
      const isOdd = delta.changes.find(c => c.name === 'is-odd')
      expect(isOdd?.action).toBe('keep')
      expect(isOdd?.reason).toContain('declared it before a plugin did')
      // No record at all (a plugin installed before records were kept): nothing is removed.
      const legacy = dependencyDelta(v1, v2, { packageJsons: installedHost })
      expect(legacy.remove).toEqual({})
      expect(legacy.changes.find(c => c.name === 'is-odd')?.reason).toContain('no record')
    })

    it('keeps the record: installs into a host that lacked the package join, removals leave', () => {
      expect(
        newlyAddedDependencies(
          { 'apps/web': { zod: '^3.0.0', 'left-pad': '^2.0.0' } },
          installedHost
        )
      ).toEqual({ 'apps/web': ['zod'] })
      const v2 = {
        id: 'orders',
        dependencies: { 'apps/web': { 'left-pad': '^2.0.0', zod: '^3.0.0', shared: '^1.0.0' } },
      }
      const delta = dependencyDelta(v1, v2, {
        packageJsons: installedHost,
        installed: [{ id: 'orders', dependencies: v1.dependencies }],
        addedByPlugins: { 'apps/web': ['is-odd', 'pinned'] },
      })
      // zod is new to the host (recorded); left-pad was already there (re-ranged, not recorded);
      // is-odd was removed (dropped); pinned was kept (stays recorded for whoever drops it last).
      expect(nextAddedDependencies({ 'apps/web': ['is-odd', 'pinned'] }, delta)).toEqual({
        'apps/web': ['pinned', 'zod'],
      })
      expect(nextAddedDependencies(undefined, { changes: [] })).toEqual({})
    })

    it('reads who added what from every plugin surface, or nothing when this one has no record', () => {
      const surfaces: { id: string; addedDependencies?: Record<string, string[]> }[] = [
        { id: 'orders', addedDependencies: { 'apps/web': ['is-odd'] } },
        { id: 'billing', addedDependencies: { 'apps/web': ['shared'], 'apps/cli': ['chalk'] } },
        { id: 'legacy' },
      ]
      expect(addedByPlugins(surfaces, 'orders')).toEqual({
        'apps/web': ['is-odd', 'shared'],
        'apps/cli': ['chalk'],
      })
      expect(addedByPlugins(surfaces, 'legacy')).toBeNull()
      expect(addedByPlugins(surfaces, 'missing')).toBeNull()
    })

    it('flags a new range another installed plugin cannot live with, in add’s words', () => {
      const v2 = {
        id: 'orders',
        dependencies: { 'apps/web': { ...v1.dependencies['apps/web'], shared: '^2.0.0' } },
      }
      const billing = { id: 'billing', dependencies: { 'apps/web': { shared: '^1.0.0' } } }
      const delta = dependencyDelta(v1, v2, { packageJsons: installedHost, installed: [billing] })
      expect(delta.clashes).toEqual([
        {
          pkg: 'apps/web',
          name: 'shared',
          range: '^2.0.0',
          holder: "the 'billing' plugin",
          theirs: '^1.0.0',
        },
      ])
      expect(describeClash(delta.clashes[0])).toBe(
        "apps/web: shared — this plugin wants ^2.0.0, the 'billing' plugin has ^1.0.0"
      )
      // A range INSIDE the peer's is no clash: the peer's `plugin check` still passes.
      const narrower = {
        id: 'orders',
        dependencies: { 'apps/web': { ...v1.dependencies['apps/web'], shared: '^1.4.0' } },
      }
      expect(
        dependencyDelta(v1, narrower, { packageJsons: installedHost, installed: [billing] }).clashes
      ).toEqual([])
    })

    it('is empty when nothing changed, and renders as the plan’s Dependencies block', () => {
      expect(dependencyDelta(v1, v1, { packageJsons: installedHost })).toEqual({
        changes: [],
        install: {},
        remove: {},
        clashes: [],
      })
      expect(renderDependencyDelta(dependencyDelta(v1, v1))).toEqual(['Dependencies  unchanged'])
      const v2 = {
        id: 'orders',
        dependencies: {
          'apps/web': {
            'left-pad': '^2.0.0',
            'is-odd': '^2.0.0',
            shared: '^1.0.0',
            pinned: '^1.0.0',
          },
        },
      }
      expect(
        renderDependencyDelta(dependencyDelta(v1, v2, { packageJsons: installedHost }))
      ).toEqual([
        'Dependencies',
        '  ~ apps/web  left-pad ^1.0.0 → ^2.0.0  — install (replaces the ^1.0.0 in apps/web/package.json)',
      ])
    })

    it('drops a dependency from either section, keeping the formatting, and is a no-op when absent', () => {
      const source = `${JSON.stringify({ dependencies: { a: '1', b: '2' }, devDependencies: { c: '3' } }, null, 2)}\n`
      expect(JSON.parse(withoutDependencies(source, ['b', 'c']))).toEqual({
        dependencies: { a: '1' },
        devDependencies: {},
      })
      expect(withoutDependencies(source, ['b']).endsWith('}\n')).toBe(true)
      expect(withoutDependencies(source, ['zzz'])).toBe(source)
    })
  })

  it('makes a clash a HUMAN step rather than refusing the install', () => {
    // Refusing would make an ordinary dependency upgrade impossible without editing somebody
    // else's manifest — a clash is very often the intended change. What it must not be is quiet,
    // so it lands where the taxonomy already makes a decision structurally unmissable.
    const clashes = dependencyClashes(
      { id: 'orders', dependencies: { 'apps/web': { recharts: '^2.12.0' } } },
      { packageJsons: { 'apps/web': { dependencies: { recharts: '^3.0.0' } } } }
    )
    const step = planSteps({ id: 'orders' }, { clashes }).find(s => s.id === 'dependency-clash')
    expect(step?.kind).toBe('human')
    expect(step?.command).toContain('recharts')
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

  /**
   * D42: what `check` can say about events from manifests alone — the name rule, a name two
   * plugins declare, and a listed name the shared entry never declares.
   */
  it('refuses a mis-prefixed, kit. or doubled event, a clash, and one the source never declares', () => {
    expect(LIB_EVENT_NAME_RE.source).toBe(EVENT_NAME_RE.source)
    for (const name of ['sites.form.submitted', 'kit.x', 'crm.form', 'sites.Form', 'sites']) {
      expect(libEventNameProblem('sites', name) === null, name).toBe(
        eventNameProblem('sites', name) === null
      )
    }
    const problems = pluginManifestProblems({
      id: 'sites',
      version: '0.1.0',
      events: ['sites.form.submitted', 'kit.agent.started', 'crm.lead', 'sites.form.submitted'],
    })
      .filter(p => p.field === 'events')
      .map(p => p.problem)
    expect(problems).toEqual([
      "declares 'kit.agent.started', which is in the core kit. namespace",
      "declares 'crm.lead', which does not start with 'sites.'",
      "declares event 'sites.form.submitted' twice",
    ])
    expect(
      eventClashes([
        { id: 'sites', events: ['sites.form.submitted'] },
        { id: 'crm', events: ['sites.form.submitted', 'crm.lead.created'] },
      ])
    ).toEqual([
      { event: 'sites.form.submitted', id: 'crm', others: ['sites'] },
      { event: 'sites.form.submitted', id: 'sites', others: ['crm'] },
    ])
    expect(
      undeclaredManifestEvents(
        ['sites.form.submitted', 'sites.page.published'],
        "// 'sites.page.published' is only a comment\nevents: { 'sites.form.submitted': schema }"
      )
    ).toEqual(['sites.page.published'])
  })

  it('reports the audit as DATA, with warnings kept out of the exit code', () => {
    const r = plugin(['check', '--json'])
    const json = JSON.parse(r.out) as {
      ok: boolean
      failures: unknown[]
      warnings: unknown[]
      plugins: { id: string; minKit: string | null }[]
    }
    expect(r.status).toBe(0)
    expect(json.ok).toBe(true)
    expect(json.failures).toEqual([])
    // `warnings` is a second list rather than a flag on the first, because `ok` has to keep
    // meaning "this exits 0".
    expect(Array.isArray(json.warnings)).toBe(true)
    if (subject) expect(json.plugins.map(p => p.id)).toContain(subject)
  })
})
