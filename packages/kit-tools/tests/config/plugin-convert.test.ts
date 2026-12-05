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
import { leftSummary, nextMajor, planConvert } from '../../src/plugins/convert/plan.mjs'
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
})
