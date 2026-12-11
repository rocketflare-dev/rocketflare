/**
 * `packages/kit-tools/bin/check-worker-bundle.mjs`'s rules (`src/deploy/worker-bundle.mjs`) over
 * fixture `dist/api` trees and their build reports: the startup graph (static imports and
 * `export … from` followed, `import()` not), attribution to units, the never-at-startup list with
 * the importer chain, the code bytes by owner (information, never a limit), and a missing or stale
 * report failing closed.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkWorkerBundle,
  describeWorkerBundle,
  matchesBan,
  measureWorkerBundle,
  owners,
  staticGraph,
  type WorkerMeasure,
  type WorkerReport,
} from '../../src/deploy/worker-bundle.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const NM = (pkg: string, file: string) =>
  `node_modules/.pnpm/${pkg.replace('/', '+')}@1.0.0/node_modules/${pkg}/${file}`

interface Chunk {
  source: string
  modules: { id: string; size?: number; literals?: number }[]
}

/**
 * A `dist/api` (`worker.js` + `assets/`) with `chunks` (file → source and modules), and the
 * report beside it, every chunk hashed as written. `edges`: the module graph
 * (`id → static imports`); importers are derived. `report` overrides parts; `null` writes none.
 */
function build(
  chunks: Record<string, Chunk>,
  {
    edges = {},
    budget = {},
    report = {},
  }: {
    edges?: Record<string, string[]>
    budget?: Partial<WorkerReport['budget']>
    report?: Partial<WorkerReport> | null
  } = {}
): string {
  const root = mkdtempSync(path.join(tmpdir(), 'worker-bundle-'))
  made.push(root)
  const api = path.join(root, 'apps/web/dist/api')
  mkdirSync(path.join(api, 'assets'), { recursive: true })
  for (const [file, c] of Object.entries(chunks)) writeFileSync(path.join(api, file), c.source)
  if (report === null) return api
  const modules: WorkerReport['modules'] = {}
  for (const [from, tos] of Object.entries(edges)) {
    modules[from] = { ...modules[from], imports: tos }
    for (const to of tos) {
      modules[to] = { ...modules[to], importers: [...(modules[to]?.importers ?? []), from] }
    }
  }
  const full: WorkerReport = {
    webDir: 'apps/web',
    budget: {
      banMode: 'report',
      neverAtStartup: ['react-dom/server', 'pdf-lib', 'drizzle-cube/mcp-app-html'],
      ...budget,
    },
    chunks: Object.entries(chunks).map(([file, c]) => ({
      file,
      isEntry: file === 'worker.js',
      facade: file === 'worker.js' ? c.modules[0]?.id : null,
      sha256: sha(c.source),
      modules: c.modules.map(m => ({ id: m.id, size: m.size ?? 100, literals: m.literals ?? 0 })),
    })),
    modules,
    ...report,
  }
  writeFileSync(path.join(root, 'apps/web/dist/worker-build.json'), JSON.stringify(full))
  return api
}

const measure = (api: string, opts = {}) => measureWorkerBundle(api, opts) as WorkerMeasure

describe('the startup graph', () => {
  it('counts a static import, follows export … from, and leaves an import() out', () => {
    const api = build({
      'worker.js': {
        source: `import { a } from "./assets/a.js";\nexport { b } from "./assets/b.js";\nexport * from "./assets/star.js";\nconst lazy = () => import("./assets/lazy.js");\nimport "./assets/side.js";`,
        modules: [{ id: 'apps/web/src/worker.ts' }],
      },
      'assets/a.js': { source: 'import "./deep.js"; export const a = 1', modules: [] },
      'assets/deep.js': { source: 'export {}', modules: [] },
      'assets/b.js': { source: 'export const b = 1', modules: [] },
      'assets/star.js': { source: 'export const s = 1', modules: [] },
      'assets/side.js': { source: 'globalThis.x = 1', modules: [] },
      'assets/lazy.js': { source: 'import "./lazy-dep.js"; export const l = 1', modules: [] },
      'assets/lazy-dep.js': { source: 'export {}', modules: [] },
    })
    const g = staticGraph(api)
    expect([...g.chunks].sort()).toEqual(
      [
        'worker.js',
        'assets/a.js',
        'assets/deep.js',
        'assets/b.js',
        'assets/star.js',
        'assets/side.js',
      ].sort()
    )
    expect(g.importer.get('assets/deep.js')).toBe('assets/a.js')
  })

  it('counts a chunk reached both statically and by import()', () => {
    const api = build({
      'worker.js': {
        source: `import "./assets/shared.js"; const f = () => import("./assets/shared.js")`,
        modules: [{ id: 'apps/web/src/worker.ts' }],
      },
      'assets/shared.js': {
        source: 'export {}',
        modules: [{ id: 'packages/kit-core/src/x.ts', size: 500 }],
      },
    })
    expect(staticGraph(api).chunks.has('assets/shared.js')).toBe(true)
    expect(measure(api).byOwner.kit).toBe(500)
  })

  it('reports a static import naming no file', () => {
    const api = build({
      'worker.js': {
        source: 'import "./assets/gone.js"',
        modules: [{ id: 'apps/web/src/worker.ts' }],
      },
    })
    expect(measureWorkerBundle(api)).toEqual({ problem: expect.stringMatching(/assets\/gone\.js/) })
  })
})

describe('attribution', () => {
  const report = (
    ids: string[],
    edges: Record<string, string[]>
  ): Pick<WorkerReport, 'chunks' | 'modules'> => {
    const modules: WorkerReport['modules'] = {}
    for (const [from, tos] of Object.entries(edges)) {
      for (const to of tos) modules[to] = { importers: [...(modules[to]?.importers ?? []), from] }
    }
    return {
      chunks: [{ file: 'worker.js', sha256: '', modules: ids.map(id => ({ id, size: 1 })) }],
      modules,
    }
  }

  it('gives each source module to its unit', () => {
    const o = owners(
      report(
        [
          'packages/kit-core/src/a.ts',
          'packages/plugin-sites/src/b.ts',
          'apps/web/src/plugins/orders/api/c.ts',
          'apps/web/src/plugins/server.ts',
          'apps/web/src/orders/d.ts',
          'packages/shared/src/e.ts',
          '\0rolldown/runtime.js',
        ],
        {}
      )
    )
    expect(Object.fromEntries(o)).toEqual({
      'packages/kit-core/src/a.ts': 'kit',
      'packages/plugin-sites/src/b.ts': 'plugin:sites',
      'apps/web/src/plugins/orders/api/c.ts': 'plugin:orders',
      'apps/web/src/plugins/server.ts': 'app',
      'apps/web/src/orders/d.ts': 'app',
      'packages/shared/src/e.ts': 'app',
      '\0rolldown/runtime.js': 'kit',
    })
  })

  it('gives a library only one plugin imports to that plugin, through other libraries', () => {
    const xml = NM('@xmldom/xmldom', 'lib/index.js')
    const xmlInner = NM('@xmldom/xmldom', 'lib/dom.js')
    const crypto = NM('xml-crypto', 'index.js')
    const hono = NM('hono', 'dist/index.js')
    const shared = NM('lodash', 'index.js')
    const o = owners(
      report([xml, xmlInner, crypto, hono, shared], {
        'packages/plugin-sso/src/saml.ts': [crypto, shared],
        [crypto]: [xml],
        [xml]: [xmlInner],
        'packages/kit-core/src/http.ts': [hono],
        'packages/plugin-sites/src/x.ts': [hono, shared],
      })
    )
    expect(o.get(crypto)).toBe('plugin:sso')
    expect(o.get(xml)).toBe('plugin:sso')
    expect(o.get(xmlInner)).toBe('plugin:sso')
    // The kit among its importers: the kit's.
    expect(o.get(hono)).toBe('kit')
    // Two plugins and no one else: shared by plugins.
    expect(o.get(shared)).toBe('plugins (shared)')
  })

  it('gives an app-owned plugin, and a library only it imports, to the app; a published one stays its own', () => {
    const zod = NM('zod-extra', 'index.js')
    const pdf = NM('pdf-lib', 'index.js')
    const o = owners({
      ...report(
        [
          'packages/plugin-crm/src/a.ts',
          'apps/web/src/plugins/crm/b.ts',
          'packages/plugin-sites/src/c.ts',
          zod,
          pdf,
        ],
        {
          'packages/plugin-crm/src/a.ts': [zod],
          'packages/plugin-sites/src/c.ts': [pdf],
        }
      ),
      appOwnedPlugins: ['crm'],
    })
    expect(o.get('packages/plugin-crm/src/a.ts')).toBe('app')
    expect(o.get('apps/web/src/plugins/crm/b.ts')).toBe('app')
    expect(o.get(zod)).toBe('app')
    expect(o.get('packages/plugin-sites/src/c.ts')).toBe('plugin:sites')
    expect(o.get(pdf)).toBe('plugin:sites')
  })

  it('splits the startup code by owner and unit, literals left out', () => {
    const api = build({
      'worker.js': {
        source: 'import "./assets/kit.js"',
        modules: [{ id: 'apps/web/src/worker.ts', size: 300, literals: 100 }],
      },
      'assets/kit.js': {
        source: 'export {}',
        modules: [
          { id: 'packages/kit-ai/src/a.ts', size: 2_000_100, literals: 2_000_000 },
          { id: 'packages/kit-core/src/b.ts', size: 1_000 },
        ],
      },
    })
    const m = measure(api)
    expect(m.byOwner).toEqual({ app: 200, kit: 1_100 })
    expect(m.code).toBe(1_300)
    expect(m.bytes).toBe(2_001_400)
    expect(m.byUnit[0]).toEqual({ owner: 'kit', unit: 'kit-core', code: 1_000 })
    expect(describeWorkerBundle(m).join('\n')).toMatch(/kit: 0\.00 MB/)
  })
})

describe('the never-at-startup list', () => {
  const server = NM('react-dom', 'server.edge.js')
  const readPackage = () => ({
    exports: { './server': { workerd: './server.edge.js', default: './server.node.js' } },
  })
  const fail = { banMode: 'fail' } as const
  const CHAIN =
    'react-dom/server is loaded at Worker startup: virtual:cloudflare/worker-entry → apps/web/src/worker.ts → packages/plugin-sites/src/page.tsx → react-dom/server.edge.js — load it with import() where it is used'
  /** `page.tsx` imports `react-dom/server` statically, and the Worker imports the page. */
  const staticBan = (budget: Partial<WorkerReport['budget']> = {}) =>
    build(
      {
        'worker.js': {
          source: 'import "./assets/plugin.js"',
          modules: [{ id: '\0virtual:cloudflare/worker-entry' }, { id: 'apps/web/src/worker.ts' }],
        },
        'assets/plugin.js': {
          source: 'export {}',
          modules: [{ id: 'packages/plugin-sites/src/page.tsx' }, { id: server }],
        },
      },
      {
        edges: {
          '\0virtual:cloudflare/worker-entry': ['apps/web/src/worker.ts'],
          'apps/web/src/worker.ts': ['packages/plugin-sites/src/page.tsx'],
          'packages/plugin-sites/src/page.tsx': [server],
        },
        budget,
      }
    )

  it('fails on a banned library in the startup graph under fail, naming the chain of importers', () => {
    const r = checkWorkerBundle(staticBan(fail), { readPackage })
    expect(r.problems).toEqual([CHAIN])
    expect(r.warnings).toEqual([])
    expect(describeWorkerBundle(r.measure as WorkerMeasure).at(-1)).toMatch(
      / — found react-dom\/server \(failed\)$/
    )
  })

  it('reports it under report, with the chain and the fix, and passes the build', () => {
    const r = checkWorkerBundle(staticBan(), { readPackage })
    expect(r.problems).toEqual([])
    expect(r.warnings).toEqual([`${CHAIN} (reported only: banMode 'report')`])
    const summary = describeWorkerBundle(r.measure as WorkerMeasure).at(-1)
    expect(summary).toMatch(/ — found react-dom\/server \(reported only: banMode 'report'\)$/)
    expect(summary).not.toMatch(/none found/)
  })

  it('reports by default: a report with no banMode does not fail', () => {
    const r = checkWorkerBundle(staticBan({ banMode: undefined }), { readPackage })
    expect(r.problems).toEqual([])
    expect(r.warnings).toHaveLength(1)
  })

  it('passes the same library behind import()', () => {
    const api = build(
      {
        'worker.js': {
          source: 'const page = () => import("./assets/plugin.js")',
          modules: [{ id: 'apps/web/src/worker.ts' }],
        },
        'assets/plugin.js': {
          source: 'export {}',
          modules: [{ id: 'packages/plugin-sites/src/page.tsx' }, { id: server }],
        },
      },
      { edges: { 'packages/plugin-sites/src/page.tsx': [server] }, budget: fail }
    )
    const r = checkWorkerBundle(api, { readPackage })
    expect(r.problems).toEqual([])
    expect(r.warnings).toEqual([])
    expect(describeWorkerBundle(r.measure as WorkerMeasure).at(-1)).toMatch(/ — none found$/)
  })

  it('names the chunks when the bundler put a lazy-only module in a startup chunk', () => {
    const api = build(
      {
        'worker.js': {
          source: 'import "./assets/common.js"',
          modules: [{ id: 'apps/web/src/worker.ts' }],
        },
        'assets/common.js': { source: 'export {}', modules: [{ id: NM('pdf-lib', 'index.js') }] },
      },
      { budget: fail }
    )
    const [problem] = checkWorkerBundle(api).problems
    expect(problem).toMatch(/^pdf-lib is loaded at Worker startup \(the bundler put it/)
    expect(problem).toMatch(/worker\.js → assets\/common\.js → pdf-lib\/index\.js/)
  })

  it('bans a subpath export only, not the rest of the package', () => {
    const ban = { name: 'react-dom', sub: 'server' }
    expect(matchesBan(server, ban, '/', readPackage)).toBe(true)
    expect(matchesBan(NM('react-dom', 'index.js'), ban, '/', readPackage)).toBe(false)
    expect(matchesBan(NM('react-dom', 'index.js'), { name: 'react-dom', sub: null }, '/')).toBe(
      true
    )
    // No `exports`: the subpath's file or folder.
    const none = () => ({})
    expect(
      matchesBan(
        NM('drizzle-cube', 'mcp-app-html.js'),
        { name: 'drizzle-cube', sub: 'mcp-app-html' },
        '/',
        none
      )
    ).toBe(true)
    expect(
      matchesBan(
        NM('drizzle-cube', 'index.js'),
        { name: 'drizzle-cube', sub: 'mcp-app-html' },
        '/',
        none
      )
    ).toBe(false)
  })

  it("holds the app's own additions", () => {
    const api = build(
      {
        'worker.js': {
          source: 'export {}',
          modules: [{ id: 'apps/web/src/worker.ts' }, { id: NM('sharp', 'index.js') }],
        },
      },
      { budget: { ...fail, neverAtStartup: ['sharp'] } }
    )
    expect(checkWorkerBundle(api).problems[0]).toMatch(/^sharp is loaded at Worker startup/)
  })
})

describe('the code bytes, information only', () => {
  /** An app-owned plugin `crm` (0.30 MB) and a published `sites` (0.80 MB) beside 3 MB of kit and 0.05 MB of app. */
  const owned = (budget: Partial<WorkerReport['budget']>, appOwnedPlugins = ['crm']) =>
    build(
      {
        'worker.js': {
          source: 'export {}',
          modules: [
            { id: 'packages/kit-core/src/a.ts', size: 3_000_000 },
            { id: 'apps/web/src/orders/x.ts', size: 50_000 },
            { id: 'packages/plugin-crm/src/y.ts', size: 300_000 },
            { id: 'packages/plugin-sites/src/y.ts', size: 900_000, literals: 100_000 },
          ],
        },
      },
      { budget, report: { appOwnedPlugins } }
    )

  it("counts an app-owned plugin as the app's, named as a unit under the app", () => {
    const r = checkWorkerBundle(owned({}))
    const m = r.measure as WorkerMeasure
    expect(m.byOwner).toEqual({ kit: 3_000_000, app: 350_000, 'plugin:sites': 800_000 })
    expect(describeWorkerBundle(m)).toContain('app: 0.35 MB (plugin crm 300 kB, app orders 50 kB)')
  })

  it('leaves a plugin not recorded appOwned out of the app', () => {
    const r = checkWorkerBundle(owned({}, []))
    expect((r.measure as WorkerMeasure).byOwner).toEqual({
      kit: 3_000_000,
      app: 50_000,
      'plugin:crm': 300_000,
      'plugin:sites': 800_000,
    })
  })

  it("never warns or fails on a figure, under either mode: the limit is Cloudflare's", () => {
    for (const banMode of ['report', 'fail'] as const) {
      const r = checkWorkerBundle(owned({ banMode }))
      expect(r.problems).toEqual([])
      expect(r.warnings).toEqual([])
    }
    const lines = describeWorkerBundle(checkWorkerBundle(owned({})).measure as WorkerMeasure)
    expect(lines[0]).toMatch(
      /^startup graph: 1 of 1 chunks, 4 modules, 4\.15 MB of code \(4\.25 MB with literals\)$/
    )
    expect(lines).toContain('kit: 3.00 MB (kit-core 3000 kB)')
    expect(lines.join('\n')).not.toMatch(/ceiling/)
  })
})

describe('the report fails closed', () => {
  const chunks = {
    'worker.js': { source: 'import "./assets/a.js"', modules: [{ id: 'apps/web/src/worker.ts' }] },
    'assets/a.js': { source: 'export {}', modules: [] },
  }

  it('fails when there is no report', () => {
    const r = checkWorkerBundle(build(chunks, { report: null }))
    expect(r.problems[0]).toMatch(/worker-build\.json does not exist — add workerBuildReport\(\)/)
  })

  it('fails when a chunk differs from the one the report hashed', () => {
    const api = build(chunks)
    writeFileSync(path.join(api, 'assets/a.js'), 'export const changed = 1')
    expect(checkWorkerBundle(api).problems[0]).toMatch(
      /is not the report of the build .*assets\/a\.js differs/
    )
  })

  it('fails when a chunk on disk is not in the report, or one in it is gone', () => {
    const api = build(chunks)
    writeFileSync(path.join(api, 'assets/new.js'), 'export {}')
    expect(checkWorkerBundle(api).problems[0]).toMatch(/assets\/new\.js is not in it/)
    rmSync(path.join(api, 'assets/new.js'))
    rmSync(path.join(api, 'assets/a.js'))
    expect(checkWorkerBundle(api).problems[0]).toMatch(/assets\/a\.js is missing/)
  })

  it('fails on a report that is not one', () => {
    const api = build(chunks)
    writeFileSync(path.join(api, '../worker-build.json'), '{"chunks": 1}')
    expect(checkWorkerBundle(api).problems[0]).toMatch(/is not a Worker build report/)
  })
})
