/**
 * `pnpm plugin convert`'s rules (`packages/kit-tools/src/plugins/convert/rules.mjs`) and its plan
 * (`plugin-convert-plan.mjs`) on small fixtures: where each file goes, what an import becomes, the
 * manifest a package carries, the dependencies it declares, its barrel lines and surface record,
 * and that the plan writes nothing. The run over the kit's own example is
 * `apps/web/tests/kit-only/plugin-convert.test.ts`.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { packageSurfacePaths } from '../../src/plugins/convert/places.mjs'
import {
  leftSummary,
  nextMajor,
  planConvert,
  requiredPluginIds,
} from '../../src/plugins/convert/plan.mjs'
import {
  DROPPED_MANIFEST_KEYS,
  deriveDependencies,
  LEFT_KINDS,
  ownImport,
  packageBarrelSpecifier,
  packageManifest,
  packageSurface,
  pluginExports,
  pluginRegistrySource,
  pluginSourceDirs,
  repointBarrelLine,
  sortFiles,
} from '../../src/plugins/convert/rules.mjs'
import { packageUses } from '../../src/plugins/package/plugin-package.mjs'

const W = 'apps/web/src/plugins/gamma'
const S = 'packages/shared/src/plugins/gamma'
const C = 'apps/cli/src/plugins/gamma'
const PKG = 'packages/plugin-gamma'

const manifest = (over: Record<string, unknown> = {}) => ({
  id: 'gamma',
  version: '0.3.0',
  minKit: '0.52.0',
  anchor: `${W}/plugin.json`,
  paths: [`${W}/**`, `${S}/**`],
  subdir: 'plugin',
  registries: ['apps/web/src/plugins/server.ts'],
  entries: { server: `${W}/public.ts` },
  scaffold: {
    files: [`${W}/api/**`, `${C}/**`],
    tests: [`${W}/tests/api/routes/**`],
    assembly: { server: `${W}/server.ts` },
    hashes: { [`${W}/server.ts`]: 'abc' },
  },
  dependencies: { 'apps/web': { 'left-pad': '^1.0.0' } },
  uses: { '@/plugins/api': ['toolCtx'] },
  ...over,
})

describe('sorting the files', () => {
  const files = [
    `${W}/plugin.json`,
    `${W}/index.ts`,
    `${W}/public.ts`,
    `${W}/server.ts`,
    `${W}/api/routes.ts`,
    `${W}/db/schema/index.ts`,
    `${W}/services/notes.ts`,
    `${W}/ui/engine.ts`,
    `${W}/worker-exports.ts`,
    `${W}/tests/config/notes.test.ts`,
    `${W}/tests/api/routes/notes.test.ts`,
    `${W}/CLAUDE.md`,
    `${S}/index.ts`,
    `${C}/index.ts`,
    'apps/web/src/app.ts',
  ]
  const { placed, outside, clashes } = sortFiles(files, { id: 'gamma', manifest: manifest() })
  const at = (from: string) => placed.find(p => p.from === from)

  it('puts the engine under src/, by the package’s own names', () => {
    expect(at(`${W}/index.ts`)).toEqual({
      from: `${W}/index.ts`,
      role: 'engine',
      to: `${PKG}/src/server.ts`,
    })
    expect(at(`${W}/public.ts`)?.to).toBe(`${PKG}/src/public.ts`)
    expect(at(`${W}/db/schema/index.ts`)?.to).toBe(`${PKG}/src/schema/index.ts`)
    expect(at(`${W}/services/notes.ts`)?.to).toBe(`${PKG}/src/services/notes.ts`)
    expect(at(`${W}/worker-exports.ts`)?.to).toBe(`${PKG}/src/worker.ts`)
    expect(at(`${S}/index.ts`)?.to).toBe(`${PKG}/src/contracts/index.ts`)
    // No UI assembly declared: `ui/engine.ts` keeps its name.
    expect(at(`${W}/ui/engine.ts`)?.to).toBe(`${PKG}/src/ui/engine.ts`)
  })

  it('keeps the scaffold at its app path and carries it under scaffold/', () => {
    expect(at(`${W}/server.ts`)).toMatchObject({
      role: 'scaffold',
      to: `${PKG}/scaffold/${W}/server.ts`,
    })
    expect(at(`${W}/api/routes.ts`)?.role).toBe('scaffold')
    expect(at(`${C}/index.ts`)?.role).toBe('scaffold')
    expect(at(`${W}/tests/api/routes/notes.test.ts`)?.role).toBe('scaffold-test')
  })

  it('moves the engine’s tests to tests/, the manifest to plugin.json, the guidance to the README', () => {
    expect(at(`${W}/tests/config/notes.test.ts`)).toMatchObject({
      role: 'engine-test',
      to: `${PKG}/tests/config/notes.test.ts`,
    })
    expect(at(`${W}/plugin.json`)).toMatchObject({ role: 'manifest', to: `${PKG}/plugin.json` })
    expect(at(`${W}/CLAUDE.md`)).toMatchObject({ role: 'guidance', to: null })
  })

  it('places every file of the trees and nothing else, and no two in one place', () => {
    expect(outside).toEqual(['apps/web/src/app.ts'])
    expect(placed).toHaveLength(files.length - 1)
    expect(clashes).toEqual([])
  })

  it('names `ui/engine.ts` the package’s ./ui once the manifest assembles the UI', () => {
    const m = manifest({ scaffold: { assembly: { ui: `${W}/ui.ts` } } })
    const r = sortFiles([`${W}/ui/engine.ts`, `${W}/ui.ts`], { id: 'gamma', manifest: m })
    expect(r.placed.map(p => p.to)).toEqual([
      `${PKG}/src/ui/index.ts`,
      `${PKG}/scaffold/${W}/ui.ts`,
    ])
  })

  it('exports the public subpaths the package has, in order', () => {
    expect(
      pluginExports([
        'src/schema/index.ts',
        'src/server.ts',
        'src/services/notes.ts',
        'src/public.ts',
      ])
    ).toEqual({
      './server': './src/server.ts',
      './public': './src/public.ts',
      './schema': './src/schema/index.ts',
    })
  })
})

describe('rewriting an import of the plugin’s own files', () => {
  const engine = (from: string, to: string) => ({ role: 'engine' as const, from, to })
  const scaffold = (from: string) => ({
    role: 'scaffold' as const,
    from,
    to: `${PKG}/scaffold/${from}`,
  })
  const base = { packageName: '@rocketflare/plugin-gamma', subpaths: new Set(['server', 'public']) }

  it('engine to engine: relative between the new places', () => {
    const r = ownImport({
      ...base,
      importer: engine(`${W}/index.ts`, `${PKG}/src/server.ts`),
      target: engine(`${W}/db/schema/index.ts`, `${PKG}/src/schema/index.ts`),
      specifier: './db/schema',
    })
    expect(r).toEqual({ specifier: './schema', kind: 'relative' })
  })

  it('scaffold to an exported engine module: the package subpath', () => {
    const r = ownImport({
      ...base,
      importer: scaffold(`${W}/api/routes.ts`),
      target: engine(`${W}/public.ts`, `${PKG}/src/public.ts`),
      specifier: '../public',
    })
    expect(r).toEqual({ specifier: '@rocketflare/plugin-gamma/public', kind: 'package' })
  })

  it('leaves what only the author can settle, by kind', () => {
    const toPrivate = ownImport({
      ...base,
      importer: scaffold(`${W}/api/routes.ts`),
      target: engine(`${W}/services/notes.ts`, `${PKG}/src/services/notes.ts`),
      specifier: '../services/notes',
    })
    expect(toPrivate.kind).toBe('crossing')
    const backwards = ownImport({
      ...base,
      importer: engine(`${W}/index.ts`, `${PKG}/src/server.ts`),
      target: scaffold(`${W}/api/routes.ts`),
      specifier: './api/routes',
    })
    expect(backwards.kind).toBe('engine-imports-scaffold')
    for (const kind of [toPrivate.kind, backwards.kind]) expect(LEFT_KINDS[kind]).toBeTruthy()
  })
})

describe('the manifest of a package', () => {
  const out = packageManifest(manifest(), {
    packageName: '@rocketflare/plugin-gamma',
    uses: { '@rocketflare/kit-sdk/ai': ['toolCtx'] },
    hashes: { '@rocketflare/kit-sdk/ai#toolCtx': '0123456789ab' },
    hashesFrom: '0.52.3',
    scaffoldDeps: { 'apps/web': { 'left-pad': '^1.0.0' } },
  })

  it('drops the tree keys and names the package after its version', () => {
    for (const key of DROPPED_MANIFEST_KEYS) expect(out).not.toHaveProperty(key)
    // `format: 1` first: `plugin add` reads it, and refuses a newer one.
    expect(Object.keys(out).slice(0, 4)).toEqual(['format', 'id', 'version', 'package'])
    expect(out.format).toBe(1)
    expect(out.package).toBe('@rocketflare/plugin-gamma')
    expect(out.minKit).toBe('0.52.0')
  })

  it('records uses and hashes by package subpath, and keeps the scaffold without its hashes', () => {
    expect(out.uses).toEqual({ '@rocketflare/kit-sdk/ai': ['toolCtx'] })
    expect(out.hashes).toEqual({ '@rocketflare/kit-sdk/ai#toolCtx': '0123456789ab' })
    expect(out.hashesFrom).toBe('0.52.3')
    expect(out.scaffold).toEqual({
      files: [`${W}/api/**`, `${C}/**`],
      tests: [`${W}/tests/api/routes/**`],
      assembly: { server: `${W}/server.ts` },
    })
    expect(out.dependencies).toEqual({ 'apps/web': { 'left-pad': '^1.0.0' } })
  })
})

describe('the dependencies of a package', () => {
  const uses = (engine: string[], tests: string[] = [], scaffold: [string, string][] = []) => ({
    engine: new Map(engine.map(l => [l, new Set(['x'])])),
    tests: new Map(tests.map(l => [l, new Set(['x'])])),
    scaffold: new Map(scaffold.map(([l, f]) => [l, new Set([f])])),
  })
  const ranges = new Map([
    ['zod', [{ range: '^4.6.0', from: 'apps/web/package.json' }]],
    ['react', [{ range: '^19.2.0', from: 'apps/web/package.json' }]],
    ['@types/react', [{ range: '^19.2.0', from: 'apps/web/package.json' }]],
    ['vitest', [{ range: '^5.0.5', from: 'package.json' }]],
    [
      'date-fns',
      [
        { range: '^4.0.0', from: 'apps/web/package.json' },
        { range: '^3.0.0', from: 'apps/cli/package.json' },
      ],
    ],
    ['left-pad', [{ range: '^1.0.0', from: 'plugin.json apps/web' }]],
  ])
  const d = deriveDependencies({
    uses: uses(
      ['zod', 'react', 'date-fns', 'nowhere'],
      ['vitest'],
      [['left-pad', `${W}/api/x.ts`]]
    ),
    kitPackages: {
      engine: new Set(['@rocketflare/kit-sdk']),
      tests: new Set(['@rocketflare/kit-testkit']),
    },
    ranges,
    typescriptRange: '^7.0.2',
  })

  it('makes a library the host shares a peer (and a dev dependency, to compile alone)', () => {
    expect(d.peerDependencies).toEqual({ react: '^19.2.0', zod: '^4.6.0' })
    expect(d.devDependencies).toMatchObject({
      react: '^19.2.0',
      zod: '^4.6.0',
      '@types/react': '^19.2.0',
    })
  })

  it('ranges any other library, from the host’s manifests, and lists what is ambiguous', () => {
    expect(d.dependencies['date-fns']).toBe('^4.0.0')
    expect(d.dependencies).not.toHaveProperty('nowhere')
    expect(d.ambiguous.map(a => a.library).sort()).toEqual(['date-fns', 'nowhere'])
  })

  it('names kit packages workspace:*, and what only tests and the registry need as dev', () => {
    expect(d.dependencies['@rocketflare/kit-sdk']).toBe('workspace:*')
    expect(d.devDependencies).toMatchObject({
      '@rocketflare/kit-testkit': 'workspace:*',
      '@rocketflare/kit-core': 'workspace:*',
      '@rocketflare/kit-contracts': 'workspace:*',
      vitest: '^5.0.5',
      typescript: '^7.0.2',
    })
    expect(d.devDependencies).not.toHaveProperty('@rocketflare/kit-sdk')
  })

  it('keeps the scaffold’s libraries by the host package that compiles them', () => {
    expect(d.scaffold).toEqual({ 'apps/web': { 'left-pad': '^1.0.0' } })
  })
})

describe('the barrel lines, the surface record and the registry', () => {
  const subpaths = new Set(['server', 'contracts', 'schema'])
  const opts = { manifest: manifest(), packageName: '@rocketflare/plugin-gamma', subpaths }

  it('keeps an assembled half on its scaffold file, and names the package for the rest', () => {
    expect(
      packageBarrelSpecifier('server', { ...opts, barrelFile: 'apps/web/src/plugins/server.ts' })
    ).toBe('./gamma/server')
    expect(
      packageBarrelSpecifier('schema', { ...opts, barrelFile: 'apps/web/src/plugins/schema.ts' })
    ).toBe('@rocketflare/plugin-gamma/schema')
    expect(
      packageBarrelSpecifier('shared', {
        ...opts,
        barrelFile: 'packages/shared/src/plugins/index.ts',
      })
    ).toBe('@rocketflare/plugin-gamma/contracts')
    expect(packageBarrelSpecifier('worker', { ...opts, barrelFile: 'x.ts' })).toBeNull()
  })

  it('repoints exactly the barrel line', () => {
    const text = "import { gammaShared } from './gamma/index'\nimport { other } from './other'\n"
    expect(repointBarrelLine(text, './gamma/index', '@rocketflare/plugin-gamma/contracts')).toBe(
      "import { gammaShared } from '@rocketflare/plugin-gamma/contracts'\nimport { other } from './other'\n"
    )
  })

  it('records the package on the surface, keeping what the host recorded', () => {
    const surface = packageSurface(
      {
        id: 'gamma',
        kind: 'plugin',
        anchor: `${W}/plugin.json`,
        paths: [`${W}/**`, `${S}/**`, 'docs/plugins/gamma/**'],
        registries: [],
        source: { repo: 'x' },
      },
      {
        id: 'gamma',
        packageName: '@rocketflare/plugin-gamma',
        appPaths: [
          `${C}/index.ts`,
          `${W}/server.ts`,
          '.claude/skills/gamma/SKILL.md',
          'docs/plugins/gamma/upgrades/1.0.0.md',
        ],
        registries: ['apps/web/src/plugins/server.ts'],
      }
    )
    expect(surface).toEqual({
      id: 'gamma',
      kind: 'plugin',
      anchor: `${PKG}/plugin.json`,
      package: '@rocketflare/plugin-gamma',
      paths: [
        `${PKG}/**`,
        `${W}/**`,
        `${C}/**`,
        '.claude/skills/gamma/**',
        'docs/plugins/gamma/**',
      ],
      registries: ['apps/web/src/plugins/server.ts'],
      source: { repo: 'x' },
    })
  })

  it('lists only the folders that hold something: no docs folder when the app has no notes', () => {
    expect(packageSurfacePaths('gamma', [`${W}/server.ts`])).toEqual([`${PKG}/**`, `${W}/**`])
    // The same answer `plugin add` records for the release: the order does not follow the input.
    expect(
      packageSurfacePaths('gamma', [
        '.claude/skills/gamma-x/SKILL.md',
        `${C}/index.ts`,
        `${W}/ui.ts`,
      ])
    ).toEqual([`${PKG}/**`, `${W}/**`, `${C}/**`, '.claude/skills/gamma-x/**'])
  })

  it('registers the kit’s schema and config, the plugin’s tables and its unit, from public names', () => {
    const src = pluginRegistrySource({ sharedExport: 'gammaShared', hasSchema: true })
    expect(src).toContain("from '@rocketflare/kit-sdk/types'")
    expect(src).toContain('schema: KitSchema & typeof tables')
    expect(src).toContain('units: readonly [typeof gammaShared]')
    expect(src).not.toMatch(/internal/)
  })

  it('finds a plugin’s server code and contracts in either form', () => {
    expect(pluginSourceDirs({ id: 'gamma' })).toEqual({
      server: W,
      serverEntry: `${W}/index.ts`,
      contracts: S,
    })
    expect(pluginSourceDirs({ id: 'gamma', package: '@rocketflare/plugin-gamma' })).toEqual({
      server: `${PKG}/src`,
      serverEntry: `${PKG}/src/server.ts`,
      contracts: `${PKG}/src/contracts`,
    })
  })
})

describe('the plan', () => {
  let root: string | null = null
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
    root = null
  })

  const write = (rel: string, text: string) => {
    if (!root) throw new Error('no root')
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const snapshot = (dir: string): string[] =>
    (readdirSync(dir, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[])
      .filter(e => e.isFile())
      .map(e => {
        const abs = path.join(e.parentPath, e.name)
        return `${path.relative(dir, abs)}\n${readFileSync(abs, 'utf8')}`
      })
      .sort()

  it('re-points a kit name a plugin may not import from to the public entry that exports it', () => {
    root = mkdtempSync(path.join(tmpdir(), 'plugin-convert-public-home-'))
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.52.3', repo: 'x' },
        app: null,
        surfaces: [
          {
            id: 'gamma',
            kind: 'plugin',
            anchor: `${W}/plugin.json`,
            paths: [`${W}/**`, `${S}/**`],
            source: { repo: 'https://example.com/gamma.git', version: '0.3.0', commit: 'abc' },
          },
        ],
      })
    )
    write('package.json', JSON.stringify({ name: 'kit', version: '0.52.3' }))
    write('apps/web/package.json', JSON.stringify({ dependencies: {} }))
    write(
      'packages/kit-ai/package.json',
      JSON.stringify({
        name: '@rocketflare/kit-ai',
        exports: { './knowledge/tools': './src/knowledge/tools/index.ts' },
      })
    )
    write(
      'packages/kit-ai/src/knowledge/tools/index.ts',
      'export interface AgentToolContext { tenantId: string }\n'
    )
    // kit-sdk names it again (an alias of its own), so its declaration is another one.
    write(
      'packages/kit-sdk/package.json',
      JSON.stringify({ name: '@rocketflare/kit-sdk', exports: { './ai': './src/ai.ts' } })
    )
    write(
      'packages/kit-sdk/src/ai.ts',
      "import type { AgentToolContext as Core } from '@rocketflare/kit-ai/knowledge/tools'\nexport type AgentToolContext = Core\n"
    )
    const { anchor: _a, ...onDisk } = manifest({ dependencies: {} })
    write(`${W}/plugin.json`, JSON.stringify(onDisk))
    write(
      `${W}/index.ts`,
      "import type { AgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'\nexport type GammaCtx = AgentToolContext\n"
    )
    write(`${S}/index.ts`, 'export const gammaShared = { id: "gamma" }\n')

    const plan = planConvert(root, 'gamma')

    expect(plan.left.filter(l => l.kind === 'not-allowed')).toEqual([])
    expect(String(plan.writes.get(`${PKG}/src/server.ts`))).toContain(
      "import type { AgentToolContext } from '@rocketflare/kit-sdk/ai'"
    )
  })

  it('re-points a barrel line where the barrel writer puts it, so a formatter has nothing to move', () => {
    root = mkdtempSync(path.join(tmpdir(), 'plugin-convert-barrel-'))
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.52.3', repo: 'x' },
        app: null,
        surfaces: [
          {
            id: 'gamma',
            kind: 'plugin',
            anchor: `${W}/plugin.json`,
            paths: [`${W}/**`, `${S}/**`],
            source: { repo: 'https://example.com/gamma.git', version: '0.3.0', commit: 'abc' },
          },
        ],
      })
    )
    write('package.json', JSON.stringify({ name: 'kit', version: '0.52.3' }))
    write('apps/web/package.json', JSON.stringify({ dependencies: {} }))
    const { anchor: _a, ...onDisk } = manifest({ dependencies: {}, uses: {} })
    write(`${W}/plugin.json`, JSON.stringify(onDisk))
    write(`${W}/index.ts`, 'export const gammaEngine = {}\n')
    write(
      `${W}/server.ts`,
      "import { gammaEngine } from './index'\nexport const gammaServer = gammaEngine\n"
    )
    write(`${S}/index.ts`, 'export const gammaShared = { id: "gamma" }\n')
    // The tree's line sorts after an installed package's (a relative specifier follows a package
    // one); the package's own name sorts before it. Re-pointed in place, Biome would move it up and
    // leave a blank line after the header the barrel writer never writes.
    const barrel = 'packages/shared/src/plugins/index.ts'
    const header = '/** The shared barrel. */\n'
    const tail =
      '\nexport const SHARED_PLUGINS = [gammaShared, zetaShared] as const satisfies readonly SharedPlugin[]\n'
    write(
      barrel,
      `${header}import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'\nimport { zetaShared } from '@rocketflare/plugin-zeta/contracts'\nimport { gammaShared } from './gamma/index'\n${tail}`
    )

    const plan = planConvert(root, 'gamma')

    expect(plan.problems).toEqual([])
    expect(plan.writes.get(barrel)).toBe(
      `${header}import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'\nimport { gammaShared } from '@rocketflare/plugin-gamma/contracts'\nimport { zetaShared } from '@rocketflare/plugin-zeta/contracts'\n${tail}`
    )
  })

  it('rewrites every import, counts what it leaves, and writes nothing', () => {
    root = mkdtempSync(path.join(tmpdir(), 'plugin-convert-plan-'))
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.52.3', repo: 'x' },
        app: null,
        surfaces: [
          {
            id: 'gamma',
            kind: 'plugin',
            anchor: `${W}/plugin.json`,
            paths: [`${W}/**`, `${S}/**`],
            source: { repo: 'https://example.com/gamma.git', version: '0.3.0', commit: 'abc' },
          },
        ],
      })
    )
    write('package.json', JSON.stringify({ name: 'kit', version: '0.52.3' }))
    write('apps/web/package.json', JSON.stringify({ dependencies: { zod: '^4.6.0' } }))
    write(
      'packages/kit-sdk/package.json',
      JSON.stringify({ name: '@rocketflare/kit-sdk', exports: { './ai': './src/ai.ts' } })
    )
    write('packages/kit-sdk/src/ai.ts', 'export const toolCtx = 1\n')
    write(
      'packages/kit-testkit/package.json',
      JSON.stringify({ name: '@rocketflare/kit-testkit', exports: { './unit': './src/unit.ts' } })
    )
    write('packages/kit-testkit/src/unit.ts', 'export const probe = 1\n')
    const { anchor: _a, ...onDisk } = manifest({ dependencies: {} })
    write(`${W}/plugin.json`, JSON.stringify(onDisk))
    write(
      `${W}/index.ts`,
      "import { toolCtx } from '@rocketflare/kit-sdk/ai'\nimport { z } from 'zod'\nimport { notes } from './services/notes'\nexport const gammaEngine = { toolCtx, z, notes }\n"
    )
    write(`${W}/services/notes.ts`, 'export const notes = 1\n')
    write(`${W}/public.ts`, "export { notes } from './services/notes'\n")
    write(
      `${W}/server.ts`,
      "import { gammaEngine } from './index'\nexport const gammaServer = gammaEngine\n"
    )
    write(
      `${W}/api/routes.ts`,
      "import { notes } from '../public'\nimport { gammaEngine } from '../services/notes'\nexport { notes, gammaEngine }\n"
    )
    write(
      `${W}/tests/config/notes.test.ts`,
      "import { notes } from '../../services/notes'\nimport { probe } from '@rocketflare/kit-testkit/unit'\nexport { notes, probe }\n"
    )
    write(`${S}/index.ts`, 'export const gammaShared = { id: "gamma" }\n')
    const before = snapshot(root)

    const plan = planConvert(root, 'gamma')

    expect(snapshot(root)).toEqual(before)
    expect(plan.outside).toEqual([])
    expect(plan.exports).toEqual({
      './server': './src/server.ts',
      './public': './src/public.ts',
      './contracts': './src/contracts/index.ts',
    })
    expect(plan.writes.get(`${PKG}/src/server.ts`)).toContain("from './services/notes'")
    expect(plan.writes.get(`${PKG}/tests/config/notes.test.ts`)).toContain(
      "from '../../src/services/notes'"
    )
    const routes = String(plan.writes.get(`${W}/api/routes.ts`))
    expect(routes).toContain("from '@rocketflare/plugin-gamma/public'")
    expect(String(plan.writes.get(`${W}/server.ts`))).toContain(
      "from '@rocketflare/plugin-gamma/server'"
    )
    // A scaffold file reaching a private engine module is left, with its file and line.
    expect(plan.left).toEqual([
      expect.objectContaining({ file: `${W}/api/routes.ts`, line: 2, kind: 'crossing' }),
    ])
    expect(leftSummary(plan)).toEqual({ total: 1, byKind: { crossing: 1 } })
    expect(plan.deps.peerDependencies).toEqual({ zod: '^4.6.0' })
    expect(plan.deps.dependencies).toMatchObject({ '@rocketflare/kit-sdk': 'workspace:*' })
    expect(plan.deletes).toEqual(expect.arrayContaining([`${W}/index.ts`, `${S}/index.ts`]))
    expect(plan.problems).toEqual([])

    // A package is the next major, in package.json, plugin.json and the surface record alike, and
    // records no per-member hashes (decision 10: a plugin declares the kit it runs on).
    const pluginJson = JSON.parse(String(plan.writes.get(`${PKG}/plugin.json`)))
    expect(pluginJson.version).toBe('1.0.0')
    expect(pluginJson).not.toHaveProperty('hashes')
    expect(pluginJson).not.toHaveProperty('hashesFrom')
    expect(JSON.parse(String(plan.writes.get(`${PKG}/package.json`))).version).toBe('1.0.0')
    const record = JSON.parse(String(plan.writes.get('.rocketflare.json')))
    expect(record.surfaces[0].source).toEqual({
      repo: 'https://example.com/gamma.git',
      version: '1.0.0',
      commit: 'abc',
    })
    expect(planConvert(root, 'gamma', { version: '0.4.0' }).manifest.version).toBe('0.4.0')
    expect([nextMajor('3.18.1'), nextMajor('0.12.0'), nextMajor(undefined)]).toEqual([
      '4.0.0',
      '1.0.0',
      null,
    ])

    // A host file's seed: the host holds only the seeded copy (the app's), so the author copies
    // the seed in from the plugin's repository.
    const seeded = { ...onDisk, hostFiles: [{ path: 'docs/gamma', from: 'seed/docs' }] }
    write(`${W}/plugin.json`, JSON.stringify(seeded))
    expect(planConvert(root, 'gamma').left).toContainEqual(
      expect.objectContaining({ kind: 'host-seed', specifier: 'seed/docs' })
    )
    expect(LEFT_KINDS['host-seed']).toBeTruthy()
    write(`${W}/plugin.json`, JSON.stringify(onDisk))

    // `uses` is one definition: what convert records is what `plugin export` derives from the
    // package as written, the tests' import of the test kit included.
    const recorded = JSON.parse(String(plan.writes.get(`${PKG}/plugin.json`))).uses
    expect(recorded).toHaveProperty(['@rocketflare/kit-testkit/unit'], ['probe'])
    const out = mkdtempSync(path.join(tmpdir(), 'plugin-convert-uses-'))
    try {
      for (const [rel, text] of plan.writes) {
        if (!rel.startsWith(`${PKG}/`) || typeof text !== 'string') continue
        mkdirSync(path.dirname(path.join(out, rel)), { recursive: true })
        writeFileSync(path.join(out, rel), text)
      }
      expect(packageUses(path.join(out, PKG))).toEqual(recorded)
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  })
  it('imports a plugin it extends, already converted, by its package name', () => {
    root = mkdtempSync(path.join(tmpdir(), 'plugin-convert-peer-'))
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.52.3', repo: 'x' },
        app: null,
        surfaces: [
          {
            id: 'gamma',
            kind: 'plugin',
            anchor: `${W}/plugin.json`,
            paths: [`${W}/**`, `${S}/**`],
            source: { repo: 'https://example.com/gamma.git', version: '0.3.0', commit: 'abc' },
          },
        ],
      })
    )
    write('package.json', JSON.stringify({ name: 'kit', version: '0.52.3' }))
    write('apps/web/package.json', JSON.stringify({ dependencies: {} }))
    // The plugin gamma extends, converted first: its tree is gone, its package is here.
    write(
      'packages/plugin-delta/package.json',
      JSON.stringify({
        name: '@rocketflare/plugin-delta',
        exports: { './server': './src/server.ts', './contracts': './src/contracts/index.ts' },
      })
    )
    write('packages/plugin-delta/src/server.ts', 'export const deltaExtensions = 1\n')
    write('packages/plugin-delta/src/contracts/index.ts', 'export const DELTA_KEY = 1\n')
    const { anchor: _a, ...onDisk } = manifest({
      dependencies: {},
      scaffold: { files: [], tests: [] },
      requires: { surfaces: [], plugins: ['delta'] },
    })
    write(`${W}/plugin.json`, JSON.stringify(onDisk))
    write(
      `${W}/index.ts`,
      "import { DELTA_KEY } from '@rocketflare/shared/plugins/delta/index'\nimport { deltaExtensions } from '@/plugins/delta'\nexport const gammaServer = { DELTA_KEY, deltaExtensions }\n"
    )
    write(`${S}/index.ts`, 'export const gammaShared = { id: "gamma" }\n')

    const plan = planConvert(root, 'gamma')

    const server = String(plan.writes.get(`${PKG}/src/server.ts`))
    expect(server).toContain("from '@rocketflare/plugin-delta/server'")
    expect(server).toContain("from '@rocketflare/plugin-delta/contracts'")
    expect(plan.left).toEqual([])
    expect(plan.deps.dependencies).toMatchObject({ '@rocketflare/plugin-delta': 'workspace:*' })
    // Its sources compile under gamma's registry too: delta's unit is registered first.
    const registry = String(plan.writes.get(`${PKG}/src/registry.test-d.ts`))
    expect(registry).toContain(
      "import type { deltaShared } from '@rocketflare/plugin-delta/contracts'"
    )
    expect(registry).toContain('units: readonly [typeof deltaShared, typeof gammaShared]')
    // No `.tsx` of its own, yet `ServerPlugin` reaches kit-ui's `.tsx` modules: jsx is set.
    const tsconfig = JSON.parse(String(plan.writes.get(`${PKG}/tsconfig.json`)))
    expect(tsconfig.compilerOptions.jsx).toBe('react-jsx')
  })

  /** gamma reads delta's table through `allTables` only: no import of delta's own. */
  const peerTableFixture = (requires: unknown[], deltaForm: 'package' | 'tree' = 'package') => {
    root = mkdtempSync(path.join(tmpdir(), 'plugin-convert-peer-table-'))
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.52.3', repo: 'x' },
        app: null,
        surfaces: [
          {
            id: 'gamma',
            kind: 'plugin',
            anchor: `${W}/plugin.json`,
            paths: [`${W}/**`, `${S}/**`],
            source: { repo: 'https://example.com/gamma.git', version: '0.3.0', commit: 'abc' },
          },
        ],
      })
    )
    write('package.json', JSON.stringify({ name: 'kit', version: '0.52.3' }))
    write('apps/web/package.json', JSON.stringify({ dependencies: {} }))
    if (deltaForm === 'package') {
      write(
        'packages/plugin-delta/package.json',
        JSON.stringify({
          name: '@rocketflare/plugin-delta',
          exports: {
            './schema': './src/schema/index.ts',
            './contracts': './src/contracts/index.ts',
          },
        })
      )
      write('packages/plugin-delta/src/schema/index.ts', "export * from './accounts'\n")
      write(
        'packages/plugin-delta/src/schema/accounts.ts',
        "export const deltaAccounts = pgTable('delta_accounts', {})\n"
      )
      write('packages/plugin-delta/src/contracts/index.ts', 'export const deltaShared = {}\n')
    } else {
      // delta is still a tree: the replant converts it after gamma.
      write('apps/web/src/plugins/delta/plugin.json', JSON.stringify({ id: 'delta' }))
      write('apps/web/src/plugins/delta/db/schema/index.ts', "export * from './accounts'\n")
      write(
        'apps/web/src/plugins/delta/db/schema/accounts.ts',
        "export const deltaAccounts = pgTable('delta_accounts', {})\n"
      )
      write('packages/shared/src/plugins/delta/index.ts', 'export const deltaShared = {}\n')
    }
    const { anchor: _a, ...onDisk } = manifest({
      dependencies: {},
      scaffold: { files: [], tests: [] },
      requires: { surfaces: [], plugins: requires },
    })
    write(`${W}/plugin.json`, JSON.stringify(onDisk))
    write(
      `${W}/index.ts`,
      "import { allTables } from '@/plugins/api/peers'\nexport const linked = (db: never) => allTables(db).deltaAccounts\n"
    )
    write(`${S}/index.ts`, 'export const gammaShared = { id: "gamma" }\n')
    return planConvert(root, 'gamma')
  }

  it('makes a required plugin whose tables it reads through allTables a dependency, registered', () => {
    const plan = peerTableFixture(['delta >=1.0.0'])
    expect(plan.deps.dependencies).toMatchObject({ '@rocketflare/plugin-delta': 'workspace:*' })
    const registry = String(plan.writes.get(`${PKG}/src/registry.test-d.ts`))
    expect(registry).toContain("from '@rocketflare/plugin-delta/schema'")
    expect(registry).toContain(
      "import type { deltaShared } from '@rocketflare/plugin-delta/contracts'"
    )
    expect(plan.left.filter(l => l.kind === 'optional-peer-table')).toEqual([])
  })

  it("reads a 0.x manifest's { id, minVersion } requirement as required, as the 1.x string", () => {
    expect([
      ...requiredPluginIds(['delta >=1.0.0', { id: 'epsilon', minVersion: '0.2.0' }]),
    ]).toEqual(['delta', 'epsilon'])
    expect([...requiredPluginIds([{ minVersion: '1.0.0' }, '', null])]).toEqual([])
    expect([...requiredPluginIds(undefined)]).toEqual([])
    const plan = peerTableFixture([{ id: 'delta', minVersion: '1.0.0' }])
    expect(plan.deps.dependencies).toMatchObject({ '@rocketflare/plugin-delta': 'workspace:*' })
    expect(plan.left.filter(l => l.kind === 'optional-peer-table')).toEqual([])
  })

  it('leaves a read of a plugin it does not require as an optional peer table, with the form', () => {
    const plan = peerTableFixture([])
    expect(plan.deps.dependencies).not.toHaveProperty('@rocketflare/plugin-delta')
    expect(String(plan.writes.get(`${PKG}/src/registry.test-d.ts`))).not.toContain('plugin-delta')
    expect(plan.left.filter(l => l.kind === 'optional-peer-table')).toEqual([
      expect.objectContaining({
        file: `${W}/index.ts`,
        line: 2,
        specifier: '@rocketflare/plugin-delta/schema',
        detail: "deltaAccounts is delta's, which requires.plugins does not name",
      }),
    ])
    expect(LEFT_KINDS['optional-peer-table']).toMatch(/as \{ t\?: typeof t \}/)
  })

  it('counts a peer still in tree form, converted after it, by the package it will become', () => {
    const optional = peerTableFixture([], 'tree')
    expect(optional.left.filter(l => l.kind === 'optional-peer-table')).toEqual([
      expect.objectContaining({
        file: `${W}/index.ts`,
        specifier: '@rocketflare/plugin-delta/schema',
        detail: "deltaAccounts is delta's, which requires.plugins does not name",
      }),
    ])
    const required = peerTableFixture(['delta >=1.0.0'], 'tree')
    expect(required.deps.dependencies).toMatchObject({ '@rocketflare/plugin-delta': 'workspace:*' })
    const registry = String(required.writes.get(`${PKG}/src/registry.test-d.ts`))
    expect(registry).toContain("from '@rocketflare/plugin-delta/schema'")
    expect(registry).toContain(
      "import type { deltaShared } from '@rocketflare/plugin-delta/contracts'"
    )
  })
})

describe('the assembly convert writes for a plugin of the mounts shape', () => {
  const D = 'apps/web/src/plugins/delta'
  const DS = 'packages/shared/src/plugins/delta'
  const DC = 'apps/cli/src/plugins/delta'
  const DP = 'packages/plugin-delta'
  let root: string | null = null
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
    root = null
  })
  const write = (rel: string, text: string) => {
    if (!root) throw new Error('no root')
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const text = (plan: ReturnType<typeof planConvert>, rel: string) => String(plan.writes.get(rel))

  /** A tree plugin whose engine reaches its routes through `api/mount.ts` and its tab through `ui/routes.ts`. */
  function fixture(engineExtra = '', uiExtra = '') {
    root = mkdtempSync(path.join(tmpdir(), 'plugin-convert-assembly-'))
    write(
      '.rocketflare.json',
      JSON.stringify({
        kit: { version: '0.52.3', repo: 'x' },
        app: null,
        surfaces: [
          {
            id: 'delta',
            kind: 'plugin',
            anchor: `${D}/plugin.json`,
            paths: [`${D}/**`, `${DS}/**`, `${DC}/**`],
            source: { repo: 'https://example.com/delta.git', version: '1.2.0', commit: 'abc' },
          },
        ],
      })
    )
    write('package.json', JSON.stringify({ name: 'kit', version: '0.52.3' }))
    write('apps/web/package.json', JSON.stringify({ dependencies: { react: '^19.0.0' } }))
    write(
      'apps/web/src/plugins/server.ts',
      "import { deltaServer } from './delta'\n\nexport const SERVER_PLUGINS = [\n  deltaServer,\n] as const\n"
    )
    write(
      'apps/web/src/plugins/ui.ts',
      "import { deltaUi } from './delta/ui'\n\nexport const UI_PLUGINS = [\n  deltaUi,\n] as const\n"
    )
    write(
      `${D}/plugin.json`,
      JSON.stringify({
        id: 'delta',
        version: '1.2.0',
        paths: [`${D}/**`, `${DS}/**`, `${DC}/**`],
        scaffold: {
          files: [`${D}/api/**`, `${D}/ui/pages/**`, `${D}/ui/routes.ts`, `${DC}/**`],
          tests: [],
          mounts: { server: `${D}/api/mount.ts`, ui: `${D}/ui/routes.ts` },
        },
      })
    )
    write(
      `${D}/index.ts`,
      [
        "import { DELTA_ROOT, deltaShared } from '@rocketflare/shared/plugins/delta/index'",
        '// The routes are scaffold, reached through their one mount.',
        "import { deltaHooks, deltaRouter } from './api/mount'",
        "import { protocolRouter } from './protocol'",
        '',
        'export const deltaServer = {',
        '  shared: deltaShared,',
        '  /** The pages and the protocol. */',
        '  mounts: [',
        '    [DELTA_ROOT, deltaRouter],',
        "    ['/api/delta/proto', protocolRouter],",
        '  ],',
        "  publicMounts: [['/api/hooks/delta', deltaHooks]],",
        `  tools: () => [],${engineExtra}`,
        '}',
        '',
      ].join('\n')
    )
    write(`${D}/protocol.ts`, 'export const protocolRouter = {}\n')
    write(
      `${D}/api/mount.ts`,
      "export { deltaRouter } from './routes'\nexport { deltaHooks } from './hooks'\n"
    )
    write(`${D}/api/routes.ts`, 'export const deltaRouter = {}\n')
    write(`${D}/api/hooks.ts`, 'export const deltaHooks = {}\n')
    write(
      `${D}/ui/index.ts`,
      [
        "import { deltaShared } from '@rocketflare/shared/plugins/delta/index'",
        "import { deltaSettingsTabs } from './routes'",
        '',
        'export const deltaUi = {',
        '  shared: deltaShared,',
        '  routes: [],',
        '  settingsTabs: deltaSettingsTabs,',
        '} satisfies Record<string, unknown>',
        uiExtra,
      ].join('\n')
    )
    write(
      `${D}/ui/routes.ts`,
      "/** The settings tab. */\nimport { lazy } from 'react'\n\nconst Page = lazy(() => import('./pages/DeltaPage'))\n\nexport const deltaSettingsTabs = () => [Page]\n"
    )
    write(
      `${D}/ui/pages/DeltaPage.tsx`,
      'export default function DeltaPage() {\n  return null\n}\n'
    )
    write(
      `${D}/tests/config/unit.test.ts`,
      "import { deltaServer } from '../../index'\n\nexport const n = deltaServer.mounts.length\n"
    )
    write(
      `${DS}/index.ts`,
      "export const deltaShared = { id: 'delta' } as const\nexport const DELTA_ROOT = '/api/delta' as const\n"
    )
    write(`${DC}/index.ts`, 'export const deltaCli = {}\n')
    return root
  }

  it('writes server.ts and ui.ts, turns the engine around and deletes the mounts', () => {
    const plan = planConvert(fixture(), 'delta')
    expect(plan.problems).toEqual([])
    expect(plan.assembly.halves.map(h => [h.kind, h.mountRemoved, h.mountInlined])).toEqual([
      ['server', true, false],
      ['ui', true, true],
    ])

    const server = text(plan, `${D}/server.ts`)
    expect(server).toContain("import { withRoutes } from '@rocketflare/kit-sdk/assembly'")
    expect(server).toContain("import { deltaEngine } from '@rocketflare/plugin-delta/server'")
    expect(server).toContain("import { DELTA_ROOT } from '@rocketflare/plugin-delta/contracts'")
    expect(server).toContain("import { deltaRouter } from './api/routes'")
    expect(server).toContain("import { deltaHooks } from './api/hooks'")
    expect(server).toContain('export const deltaServer = withRoutes(deltaEngine, {')
    expect(server).toContain('mounts: [[DELTA_ROOT, deltaRouter]],')
    expect(server).toContain("publicMounts: [['/api/hooks/delta', deltaHooks]],")
    expect(text(plan, `${DP}/scaffold/${D}/server.ts`)).toBe(server)

    // The engine keeps its protocol router, loses the scaffold's, and is renamed.
    const engine = text(plan, `${DP}/src/server.ts`)
    expect(engine).toContain('export const deltaEngine = {')
    expect(engine).toContain("['/api/delta/proto', protocolRouter]")
    expect(engine).not.toMatch(/deltaRouter|deltaHooks|DELTA_ROOT|mount'|one mount/)

    const ui = text(plan, `${D}/ui.ts`)
    expect(ui).toContain("lazy(() => import('./ui/pages/DeltaPage'))")
    expect(ui).toContain("import { deltaUiEngine } from '@rocketflare/plugin-delta/ui'")
    expect(ui).toContain('export const deltaUi = withPages(deltaUiEngine, {')
    expect(ui).toContain('settingsTabs: deltaSettingsTabs,')
    expect(ui).toContain('The settings tab.')
    const uiEngine = text(plan, `${DP}/src/ui/index.ts`)
    expect(uiEngine).toContain('export const deltaUiEngine = {')
    expect(uiEngine).toContain('routes: [],')
    expect(uiEngine).not.toMatch(/routes'|deltaSettingsTabs/)

    expect(plan.deletes).toEqual(expect.arrayContaining([`${D}/api/mount.ts`, `${D}/ui/routes.ts`]))
    expect([...plan.writes.keys()].filter(k => /mount\.ts|ui\/routes\.ts/.test(k))).toEqual([])
    const scaffold = (plan.manifest as { scaffold: Record<string, unknown> }).scaffold
    expect(scaffold.assembly).toEqual({
      server: `${D}/server.ts`,
      ui: `${D}/ui.ts`,
      cli: `${DC}/index.ts`,
    })
    expect(scaffold.files).toEqual([`${D}/api/**`, `${D}/ui/pages/**`, `${DC}/**`])
    expect(scaffold).not.toHaveProperty('mounts')
    expect(plan.barrels.map(b => b.after)).toEqual([
      "import { deltaServer } from './delta/server'",
      "import { deltaUi } from './delta/ui'",
    ])
    expect(plan.surface.paths).toEqual(expect.arrayContaining([`${D}/**`]))

    // An engine test that read the unit keeps its name through an alias, and is flagged: what it
    // read is the assembly's now.
    expect(text(plan, `${DP}/tests/config/unit.test.ts`)).toContain(
      "import { deltaEngine as deltaServer } from '../../src/server'"
    )
    expect(plan.left.map(l => [l.kind, l.file])).toEqual([
      ['assembly', `${D}/tests/config/unit.test.ts`],
    ])
  })

  it('leaves a half as it was, with the reason, when a mount name is used outside the slots', () => {
    const plan = planConvert(fixture('\n  other: deltaRouter,'), 'delta')
    expect(plan.assembly.halves.map(h => h.kind)).toEqual(['ui'])
    expect(plan.writes.has(`${D}/server.ts`)).toBe(false)
    expect(text(plan, `${DP}/src/server.ts`)).toContain("from './api/mount'")
    expect(plan.left).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'engine-imports-scaffold', file: `${D}/index.ts` }),
        expect.objectContaining({
          kind: 'assembly',
          detail: expect.stringContaining(
            '`other` names the mount, and is not a slot `withRoutes` fills'
          ),
        }),
      ])
    )
  })

  it('moves a mount name the engine passes on into the assembly, which exports it', () => {
    const plan = planConvert(fixture('', '\nexport { deltaSettingsTabs }\n'), 'delta')
    expect(plan.assembly.halves.map(h => h.kind)).toEqual(['server', 'ui'])
    expect(text(plan, `${DP}/src/ui/index.ts`)).not.toContain('deltaSettingsTabs')
    // The mount is folded in, so the assembly already exports the name.
    expect(text(plan, `${D}/ui.ts`)).toContain('export const deltaSettingsTabs = ')
  })

  it('moves a mount name the engine re-exports from its mount into the assembly', () => {
    const root = fixture('', "\nexport { DELTA_GUARD } from './routes'\n")
    write(
      `${D}/ui/routes.ts`,
      "import { lazy } from 'react'\n\nconst Page = lazy(() => import('./pages/DeltaPage'))\n\nexport const DELTA_GUARD = { feature: 'delta' }\nexport const deltaSettingsTabs = () => [Page]\n"
    )
    const plan = planConvert(root, 'delta')
    expect(plan.assembly.halves.map(h => h.kind)).toEqual(['server', 'ui'])
    expect(text(plan, `${DP}/src/ui/index.ts`)).not.toContain('DELTA_GUARD')
    expect(text(plan, `${D}/ui.ts`)).toContain('export const DELTA_GUARD = ')
  })

  it('imports and exports a re-exported mount name when the mount stays', () => {
    const root = fixture('', "\nexport { DELTA_GUARD } from './routes'\n")
    write(
      `${D}/ui/routes.ts`,
      "import { lazy } from 'react'\n\nconst Page = lazy(() => import('./pages/DeltaPage'))\n\nexport const DELTA_GUARD = { feature: 'delta' }\nexport const deltaSettingsTabs = () => [Page]\n"
    )
    // A page reading the mount keeps it a file of its own.
    write(
      `${D}/ui/pages/DeltaPage.tsx`,
      "import { DELTA_GUARD } from '../routes'\n\nexport default function DeltaPage() {\n  return DELTA_GUARD ? null : null\n}\n"
    )
    const plan = planConvert(root, 'delta')
    expect(plan.assembly.halves.map(h => h.kind)).toEqual(['server', 'ui'])
    expect(text(plan, `${DP}/src/ui/index.ts`)).not.toContain('DELTA_GUARD')
    const assembly = text(plan, `${D}/ui.ts`)
    expect(assembly).toMatch(/import \{[^}]*DELTA_GUARD[^}]*\} from '\.\/ui\/routes'/)
    expect(assembly).toContain('export { DELTA_GUARD }')
  })

  it('leaves the half when another file reads the name the engine passes on', () => {
    const root = fixture('', '\nexport { deltaSettingsTabs }\n')
    write(
      `${D}/ui/pages/DeltaPage.tsx`,
      "import { deltaSettingsTabs } from '../index'\n\nexport default function DeltaPage() {\n  return deltaSettingsTabs\n}\n"
    )
    const plan = planConvert(root, 'delta')
    expect(plan.assembly.halves.map(h => h.kind)).toEqual(['server'])
    expect(plan.left).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'assembly',
          detail: expect.stringContaining(`${D}/ui/pages/DeltaPage.tsx imports what`),
        }),
      ])
    )
  })

  it('makes react a peer, with its types, for an engine .tsx that imports nothing of react', () => {
    const root = fixture()
    write(
      'apps/web/package.json',
      JSON.stringify({
        dependencies: { react: '^19.0.0' },
        devDependencies: { '@types/react': '^19.0.0' },
      })
    )
    write(`${D}/ui/components/Badge.tsx`, 'export const Badge = () => <span />\n')
    const plan = planConvert(root, 'delta')
    expect(plan.deps.peerDependencies).toMatchObject({ react: '^19.0.0' })
    expect(plan.deps.devDependencies).toMatchObject({ react: '^19.0.0', '@types/react': '^19.0.0' })
  })

  it('moves the dev block’s paths with their files, drops retired fields, and leaves one naming the scaffold', () => {
    const root = fixture()
    const m = JSON.parse(readFileSync(path.join(root, `${D}/plugin.json`), 'utf8'))
    m.dev = {
      proxy: ['/delta-proto'],
      aliases: { 'chart-lib': 'ui/lib/stub.tsx', 'page-lib': 'ui/pages/DeltaPage.tsx' },
      processes: [{ name: 'site', build: ['vite', 'build', '-c', '<pluginDir>/protocol.ts'] }],
    }
    write(`${D}/plugin.json`, JSON.stringify(m))
    write(`${D}/ui/lib/stub.tsx`, 'export const Stub = () => null\n')
    const plan = planConvert(root, 'delta')
    const dev = JSON.parse(text(plan, `${DP}/plugin.json`)).dev
    // A field a kit before 1.0 read is dropped on the way.
    expect(dev.proxy).toBeUndefined()
    expect(dev.aliases['chart-lib']).toBe('src/ui/lib/stub.tsx')
    expect(dev.processes[0].build).toEqual(['vite', 'build', '-c', '<pluginDir>/src/protocol.ts'])
    // A scaffold page stays in the app: the alias keeps its text and is the author's.
    expect(dev.aliases['page-lib']).toBe('ui/pages/DeltaPage.tsx')
    expect(plan.left.filter(l => l.kind === 'dev-path').map(l => l.specifier)).toEqual([
      'ui/pages/DeltaPage.tsx',
    ])
  })

  it('keeps a library the manifest declares and no file imports, as the package’s and the app’s', () => {
    const root = fixture()
    write(
      'apps/web/package.json',
      JSON.stringify({ dependencies: { react: '^19.0.0', 'chart-peer': '^3.0.0' } })
    )
    const m = JSON.parse(readFileSync(path.join(root, `${D}/plugin.json`), 'utf8'))
    m.dependencies = { 'apps/web': { 'chart-peer': '^3.0.0' } }
    write(`${D}/plugin.json`, JSON.stringify(m))
    const plan = planConvert(root, 'delta')
    expect(plan.deps.declaredOnly).toEqual(['chart-peer'])
    expect(plan.deps.dependencies).toMatchObject({ 'chart-peer': '^3.0.0' })
    expect(JSON.parse(text(plan, `${DP}/plugin.json`)).dependencies).toMatchObject({
      'apps/web': { 'chart-peer': '^3.0.0' },
    })
  })

  it('puts the tree’s Node scripts at the package’s scripts/, outside src/, re-pointed', () => {
    const root = fixture()
    write(
      `${D}/scripts/eval.ts`,
      [
        "import { readFileSync } from 'node:fs'",
        "import { protocolRouter } from '../protocol'",
        "import { deltaRouter } from '../api/routes'",
        'export const run = () => [readFileSync, protocolRouter, deltaRouter]',
        '',
      ].join('\n')
    )
    const plan = planConvert(root, 'delta')
    expect(plan.placed.find(p => p.from === `${D}/scripts/eval.ts`)?.to).toBe(
      `${DP}/scripts/eval.ts`
    )
    expect([...plan.writes.keys()].filter(f => f.startsWith(`${DP}/src/scripts/`))).toEqual([])
    // An engine module is re-pointed from the new place.
    expect(text(plan, `${DP}/scripts/eval.ts`)).toContain("from '../src/protocol'")
    // A scaffold file the script reaches cannot follow it: an item naming the script.
    expect(plan.left.filter(l => l.file === `${D}/scripts/eval.ts`)).toEqual([
      expect.objectContaining({
        kind: 'script',
        line: 3,
        specifier: '../api/routes',
        detail: 'engine-imports-scaffold',
      }),
    ])
    expect(LEFT_KINDS.script).toBeTruthy()
  })

  it('leaves a self-path only where the new place names another target', () => {
    const root = fixture()
    write(`${D}/tests/api/__snapshots__/before.json`, '{}\n')
    // Beside the test, at any depth: right after the move.
    write(
      `${D}/tests/api/snap.test.ts`,
      "import path from 'node:path'\nexport const f = path.resolve(__dirname, '__snapshots__/before.json')\n"
    )
    // Up to the app's migrations: five levels from the tree, other levels from the package.
    write(
      `${D}/tests/api/mig.test.ts`,
      "import path from 'node:path'\nexport const f = path.join(__dirname, '../../../../../migrations/x.sql')\n"
    )
    // To a plugin folder that moved under src/: the old count names nothing now.
    write(
      `${D}/tests/api/ui.test.ts`,
      "import path from 'node:path'\nexport const d = path.resolve(__dirname, '../../protocol.ts')\n"
    )
    // No literal to read: left.
    write(`${D}/tests/api/dir.test.ts`, 'export const d = __dirname\n')
    const plan = planConvert(root, 'delta')
    const selfPaths = plan.left.filter(l => l.kind === 'self-path').map(l => l.file)
    expect(selfPaths.sort()).toEqual(
      [
        `${D}/tests/api/dir.test.ts`,
        `${D}/tests/api/mig.test.ts`,
        `${D}/tests/api/ui.test.ts`,
      ].sort()
    )
  })

  it('re-points text naming a moved path: a host file’s comment, the README’s map', () => {
    const root = fixture()
    write(`${D}/scripts/eval.ts`, "export const run = () => 'eval'\n")
    write(
      'apps/evals/suites/delta.eval.ts',
      `/** Seeds through ${D}/scripts/eval.ts (see ${D}/protocol.ts). */\nexport const x = 1\n`
    )
    write(`${D}/CLAUDE.md`, `# Delta\n\n| \`${D}/protocol.ts\` | the protocol |\n`)
    const plan = planConvert(root, 'delta')
    const evalText = text(plan, 'apps/evals/suites/delta.eval.ts')
    expect(evalText).toContain(`${DP}/scripts/eval.ts`)
    expect(evalText).toContain(`${DP}/src/protocol.ts`)
    expect(evalText).not.toContain(`${D}/`)
    expect(text(plan, `${DP}/README.md`)).toContain(`\`${DP}/src/protocol.ts\``)
  })

  it('names the re-export to add for an evals file reaching a module the package does not export', () => {
    const root = fixture()
    write(
      'apps/evals/suites/delta.eval.ts',
      "import { protocolRouter } from '@/plugins/delta/protocol'\nexport const x = protocolRouter\n"
    )
    const plan = planConvert(root, 'delta')
    const crossing = plan.left.find(l => l.kind === 'host-crossing')
    expect(crossing?.file).toBe('apps/evals/suites/delta.eval.ts')
    expect(crossing?.detail).toContain(
      `add \`export { protocolRouter } from './protocol'\` to ${DP}/src/testing.ts`
    )
    expect(crossing?.detail).toContain("import '@rocketflare/plugin-delta/testing' here")
  })

  it('moves an unscopedAllowlist key with its file into the package', () => {
    const plan = planConvert(
      fixture("\n  unscopedAllowlist: { 'src/plugins/delta/protocol.ts': 'why' },"),
      'delta'
    )
    expect(text(plan, `${DP}/src/server.ts`)).toContain(
      "'../../packages/plugin-delta/src/protocol.ts': 'why'"
    )
  })
})
