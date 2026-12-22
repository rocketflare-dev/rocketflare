import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addBarrelLine,
  applyCoreEdits,
  appOwnedTreeReason,
  archiveSql,
  BARRELS,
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
  parsePluginRequirement,
  pluginIdProblem,
  pluginImportCrossing,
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
import { SUPPORTED_PLUGIN_BINDING_TYPES as PROVISION_TYPES } from '../../src/provision/internal/plugin-resources'
import { applyReplacements, deriveNames, KIT } from '../../src/setup/internal/rename-lib.mjs'
import type { Surface } from '../../src/upgrade/internal/upgrade-lib.d.mts'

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
    const rlsCoverage = path.resolve(
      __dirname,
      '../../../kit-testkit/src/conformance/rls-coverage.ts'
    )
    expect(readFileSync(rlsCoverage, 'utf8')).toContain("table_schema = 'public'")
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
  })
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

describe('a plugin that keys its tables to a connection', () => {
  it('reaches the host only through declared entries: the schema symbols and the integrations test kit', () => {
    const file = 'packages/plugin-foo/src/schema/index.ts'
    const test = 'packages/plugin-foo/tests/api/sync.test.ts'
    expect(pluginImportCrossing(file, '@rocketflare/kit-sdk/schema-symbols', 1)).toBeNull()
    expect(pluginImportCrossing(test, '@rocketflare/kit-testkit/integrations', 1)).toBeNull()
    expect(pluginImportCrossing(test, '@testkit/integrations', 1)).toBeNull()
    // The tables themselves stay the kit's: a plugin never imports the package's own schema file.
    expect(
      pluginImportCrossing(file, '@rocketflare/kit-integrations/schema', 1)?.message
    ).toContain("replace with: reach the host through '@rocketflare/kit-sdk'")
  })
})
