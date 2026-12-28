/**
 * `scripts/lib/kit-boundaries.mjs` — the boundary lint over the future kit packages — against
 * fixture trees: each alias kind resolves, an upward edge and a package → shell edge are flagged
 * while the edges the order allows are not, a plugin tree is its own group, type-only imports are
 * recorded as such, `cloudflare:*` and Cloudflare global types are confined to the platform
 * package, a file claimed by no group or by two is a problem, the ratchet fails in both
 * directions, and a package file reading a binding off `env` is recorded for its own ratchet while
 * one passing `env` along is not; inside a package with contexts, an import of a later context is
 * a `context` crossing with its own ratchet, followed through an `export *` barrel; an import from
 * outside a package into a private module, from the app or a plugin into a kit-internal one, and
 * from a plugin into a public module that is not a declared plugin entry, is an `internal`
 * crossing with its own ratchet, an installed plugin's never ratcheted but compared with the
 * recorded ones. The check over THIS checkout is `kit-boundaries.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type AnalyseOptions,
  analyse,
  type BindingRead,
  bindingNames,
  bindingReadLine,
  buildMatrix,
  buildReport,
  checkoutScope,
  classifyFile,
  compareBaseline,
  compileMap,
  createResolver,
  formatBaseline,
  formatBindingBaseline,
  formatContextBaseline,
  formatInternalBaseline,
  formatReport,
  parseBaseline,
  pluginBindings,
  readDependencies,
  type Violation,
  vendoredPlugins,
  violationLine,
} from '../../../../scripts/lib/kit-boundaries.mjs'
import {
  entrySubpath,
  entryTier,
  PLUGIN_HOST_DIR,
  packageEntries,
  subpathOf,
} from '../../../../scripts/lib/kit-packages.mjs'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

/** A repository with `files` (repo-relative path → text). */
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'kit-boundaries-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

const SRC = 'apps/web/src'

/**
 * Three packages, lowest first, and a shell. As in the real map, the platform package sits above the
 * platform-neutral `low` it implements, so `low` importing it is upward.
 */
const PACKAGES = [
  {
    id: 'low',
    files: [`${SRC}/low/**`, 'packages/shared/src/*.ts', '!packages/shared/src/app.ts'],
  },
  { id: 'kit-platform-cloudflare', files: [`${SRC}/platform/**`] },
  { id: 'high', files: [`${SRC}/high/**`, `!${SRC}/high/ours.ts`, 'apps/web/tests/kit/**'] },
]
const map = compileMap({
  packages: PACKAGES,
  shell: {
    id: 'shell',
    files: [
      `${SRC}/app.ts`,
      `${SRC}/high/ours.ts`,
      'packages/shared/src/app.ts',
      `${SRC}/plugins/server.ts`,
    ],
  },
})

const options = (extra: Partial<AnalyseOptions> = {}): AnalyseOptions => ({
  map,
  domains: [],
  cfNames: new Set(['R2Bucket', 'Cloudflare', 'Tool']),
  scope: [`${SRC}/`, 'packages/shared/src/', 'apps/web/tests/kit/'],
  bindingNames: new Set(),
  pluginBindings: new Map(),
  ...extra,
})

const SHARED_PKG = JSON.stringify({
  exports: {
    '.': { types: './src/index.ts', default: './src/index.ts' },
    './plugin-api': { default: './src/plugins/api.ts' },
    './*': { types: './src/*.ts', default: './src/*.ts' },
  },
})

const lines = (vs: Violation[]) => vs.map(violationLine).sort()

describe('resolving a specifier', () => {
  const root = () =>
    repo({
      'packages/shared/package.json': SHARED_PKG,
      'packages/shared/src/index.ts': '',
      'packages/shared/src/jobs.ts': '',
      'packages/shared/src/plugins/api.ts': '',
      [`${SRC}/low/a.ts`]: '',
      [`${SRC}/low/dir/index.ts`]: '',
      [`${SRC}/high/b.tsx`]: '',
      [`${SRC}/plugins/api/peers.ts`]: '',
      'packages/kit-testkit/src/unit.ts': '',
      'scripts/lib/tool.mjs': '',
    })

  it('maps every alias the workspace configures to the file it names', () => {
    const resolve = createResolver(root())
    const from = `${SRC}/high/x.ts`
    expect(resolve(from, '@/low/a')).toEqual({ file: `${SRC}/low/a.ts` })
    expect(resolve(from, '@/low/dir')).toEqual({ file: `${SRC}/low/dir/index.ts` })
    expect(resolve(from, '@rf/peers')).toEqual({ file: `${SRC}/plugins/api/peers.ts` })
    expect(resolve(from, '@testkit/unit')).toEqual({ file: 'packages/kit-testkit/src/unit.ts' })
    expect(resolve(from, '@rocketflare/shared')).toEqual({ file: 'packages/shared/src/index.ts' })
    expect(resolve(from, '@rocketflare/shared/jobs')).toEqual({
      file: 'packages/shared/src/jobs.ts',
    })
    // Through the package's `exports`, not the path: `plugin-api` is `src/plugins/api.ts`.
    expect(resolve(from, '@rocketflare/shared/plugin-api')).toEqual({
      file: 'packages/shared/src/plugins/api.ts',
    })
    expect(resolve(from, './b')).toEqual({ file: `${SRC}/high/b.tsx` })
    expect(resolve(from, '../low/a.js')).toEqual({ file: `${SRC}/low/a.ts` })
    expect(resolve(from, '../low/a?raw')).toEqual({ file: `${SRC}/low/a.ts` })
    expect(resolve('scripts/x.mjs', './lib/tool.mjs')).toEqual({ file: 'scripts/lib/tool.mjs' })
  })

  it('tells a platform module, a package and a broken path apart', () => {
    const resolve = createResolver(root())
    expect(resolve(`${SRC}/low/a.ts`, 'cloudflare:workers')).toEqual({
      platform: 'cloudflare:workers',
    })
    expect(resolve(`${SRC}/low/a.ts`, 'drizzle-orm')).toEqual({ external: 'drizzle-orm' })
    expect(resolve(`${SRC}/low/a.ts`, 'node:fs')).toEqual({ external: 'node:fs' })
    expect(resolve(`${SRC}/low/a.ts`, './nope')).toEqual({ missing: './nope' })
  })
})

describe('reading a file', () => {
  it('records static, re-export, dynamic and type-position imports, and which are type-only', () => {
    const deps = readDependencies(
      'x.ts',
      [
        "import type { A } from './a'",
        "import { type B, C } from './b'",
        "import { type D } from './d'",
        "import './side-effect'",
        "export * from './star'",
        "export type { E } from './e'",
        "const lazy = () => import('./lazy')",
        'const computed = (n: string) => import(n)',
        "type F = typeof import('./f')",
      ].join('\n')
    )
    const by = Object.fromEntries(deps.imports.map(i => [i.specifier, i.typeOnly]))
    expect(by).toEqual({
      './a': true,
      './b': false,
      './d': true,
      './side-effect': false,
      './star': false,
      './e': true,
      './lazy': false,
      './f': true,
    })
    expect(deps.computed).toEqual([8])
  })

  it('finds a Cloudflare global only where the file neither imports nor declares the name', () => {
    const cf = new Set(['R2Bucket', 'Cloudflare', 'Tool', 'HTMLRewriter'])
    const deps = readDependencies(
      'x.ts',
      [
        "import type { Tool } from './tools'",
        'interface Local { b: R2Bucket; env: Cloudflare.Env; t: Tool }',
        'const r = new HTMLRewriter()',
      ].join('\n'),
      cf
    )
    expect(deps.globals.map(g => [g.name, g.typeOnly, g.line])).toEqual([
      ['R2Bucket', true, 2],
      ['Cloudflare', true, 2],
      ['HTMLRewriter', false, 3],
    ])
    const shadowed = readDependencies('y.ts', 'interface R2Bucket { x: 1 }\nlet b: R2Bucket', cf)
    expect(shadowed.globals).toEqual([])
  })
})

describe('classifying a file', () => {
  it('places a file in exactly one group, honouring a group’s own exclusions', () => {
    expect(classifyFile(`${SRC}/low/a.ts`, { map, domains: [] })).toMatchObject({ group: 'low' })
    expect(classifyFile(`${SRC}/high/ours.ts`, { map, domains: [] })).toMatchObject({
      group: 'shell',
    })
  })

  it('makes a plugin tree its own group and an app domain shell', () => {
    expect(classifyFile(`${SRC}/plugins/demo/index.ts`, { map, domains: [] })).toMatchObject({
      group: 'plugin:demo',
      kind: 'plugin',
    })
    expect(classifyFile('apps/cli/src/plugins/demo/index.ts', { map, domains: [] })).toMatchObject({
      group: 'plugin:demo',
    })
    expect(classifyFile(`${SRC}/sales/index.ts`, { map, domains: ['sales'] })).toMatchObject({
      group: 'shell',
      unit: 'domain:sales',
    })
  })

  it('reports a file no group claims, and a file two groups claim', () => {
    expect(classifyFile(`${SRC}/stray.ts`, { map, domains: [] })).toEqual({
      error: 'unclassified',
      claims: [],
    })
    const twice = classifyFile(`${SRC}/low/a.ts`, {
      map: compileMap({
        packages: [
          { id: 'one', files: [`${SRC}/low/**`] },
          { id: 'two', files: [`${SRC}/low/a.ts`] },
        ],
        shell: { id: 'shell', files: [] },
      }),
      domains: [],
    })
    expect(twice).toMatchObject({ error: 'claimed twice' })
  })

  it('fails the analysis on an unclassified file rather than skipping it', () => {
    const root = repo({ [`${SRC}/low/a.ts`]: '', [`${SRC}/stray.ts`]: "import '@/low/a'" })
    const result = analyse(root, options())
    expect(result.problems).toEqual([
      { file: `${SRC}/stray.ts`, error: 'unclassified', claims: [] },
    ])
  })
})

describe('the edges', () => {
  const tree = {
    'packages/shared/package.json': SHARED_PKG,
    'packages/shared/src/jobs.ts': "import { list } from './app'\nexport const jobs = list",
    'packages/shared/src/app.ts': 'export const list = []',
    [`${SRC}/app.ts`]: "import { high } from '@/high/b'\nexport const app = high",
    [`${SRC}/low/a.ts`]: [
      "import { high } from '../high/b'",
      "import type { App } from '@/app'",
      "import { jobs } from '@rocketflare/shared/jobs'",
      'export const a = [high, jobs]',
      'export type X = App',
    ].join('\n'),
    [`${SRC}/high/b.ts`]: "import { a } from '../low/a'\nexport const high = a",
    [`${SRC}/high/ours.ts`]: "import { a } from '../low/a'\nexport const ours = a",
    [`${SRC}/high/uses-plugin.ts`]: "import { demo } from '@/plugins/demo'\nexport const x = demo",
    [`${SRC}/plugins/demo/index.ts`]: "import { app } from '@/app'\nexport const demo = app",
    [`${SRC}/platform/hub.ts`]:
      "import { DurableObject } from 'cloudflare:workers'\nlet b: R2Bucket\nexport const hub = 1",
    [`${SRC}/low/uses-platform.ts`]: "import { hub } from '@/platform/hub'\nexport const u = hub",
    [`${SRC}/low/edge.ts`]:
      "import type { WorkflowStep } from 'cloudflare:workers'\nlet b: R2Bucket",
    'apps/web/tests/kit/unit.ts': "import { a } from '@/low/a'\nexport const unit = a",
  }

  it('flags package → later package, package → shell, the plugin rules and the platform rule', () => {
    const result = analyse(repo(tree), options())
    expect(result.problems).toEqual([])
    expect(lines(result.violations)).toEqual([
      `${SRC}/high/uses-plugin.ts -> ${SRC}/plugins/demo/index.ts [plugin: high -> plugin:demo]`,
      `${SRC}/low/a.ts -> ${SRC}/app.ts [shell, type-only: low -> shell]`,
      `${SRC}/low/a.ts -> ${SRC}/high/b.ts [upward: low -> high]`,
      `${SRC}/low/edge.ts -> cloudflare:workers [cloudflare, type-only: low]`,
      `${SRC}/low/edge.ts -> global R2Bucket [cloudflare, type-only: low]`,
      `${SRC}/low/uses-platform.ts -> ${SRC}/platform/hub.ts [upward: low -> kit-platform-cloudflare]`,
      `${SRC}/plugins/demo/index.ts -> ${SRC}/app.ts [shell: plugin:demo -> shell]`,
      'packages/shared/src/jobs.ts -> packages/shared/src/app.ts [shell: low -> shell]',
    ])
  })

  it('allows the order’s own edges: down the list, within a package, and anything from the shell', () => {
    const result = analyse(repo(tree), options())
    const allowed = result.edges.filter(e => e.kind === null).map(e => `${e.from} -> ${e.to}`)
    expect(allowed).toEqual(
      expect.arrayContaining([
        `${SRC}/high/b.ts -> ${SRC}/low/a.ts`,
        `${SRC}/high/ours.ts -> ${SRC}/low/a.ts`,
        `${SRC}/app.ts -> ${SRC}/high/b.ts`,
        `${SRC}/low/a.ts -> packages/shared/src/jobs.ts`,
        'apps/web/tests/kit/unit.ts -> apps/web/src/low/a.ts',
      ])
    )
  })

  it('counts every edge between groups, rows importing columns, and marks the illegal cells', () => {
    const result = analyse(repo(tree), options())
    const { groups, cells } = buildMatrix(result, PACKAGES)
    expect(groups).toEqual(['low', 'kit-platform-cloudflare', 'high', 'shell', 'plugin:demo'])
    const cell = (from: string, to: string) => cells[groups.indexOf(from)][groups.indexOf(to)]
    expect(cell('high', 'low')).toEqual({ count: 2, typeOnly: 0, illegal: false })
    expect(cell('low', 'high')).toEqual({ count: 1, typeOnly: 0, illegal: true })
    expect(cell('low', 'shell')).toEqual({ count: 2, typeOnly: 1, illegal: true })
    expect(cell('low', 'kit-platform-cloudflare').illegal).toBe(true)
    expect(cell('shell', 'high')).toEqual({ count: 1, typeOnly: 0, illegal: false })
    expect(cell('high', 'high').count).toBe(0)
  })
})

describe('a Cloudflare type reached through an alias', () => {
  it('follows aliases, re-exports and interfaces to a fixpoint, and nothing that does not carry', () => {
    const root = repo({
      [`${SRC}/low/types.ts`]: [
        'type Base = Cloudflare.Env',
        'export type AppBindings = Base & { EXTRA?: string }',
        'export type Plain = { a: string }',
      ].join('\n'),
      [`${SRC}/low/env.ts`]: "export type { AppBindings as Bindings } from './types'",
      [`${SRC}/high/ctx.ts`]:
        "import type { Bindings } from '@/low/env'\nexport interface Ctx { env: Bindings }",
      [`${SRC}/high/uses-ctx.ts`]:
        "import type { Ctx } from './ctx'\nexport const f = (c: Ctx) => c",
      [`${SRC}/high/plain.ts`]:
        "import type { Plain } from '@/low/types'\nexport const p = (x: Plain) => x",
      [`${SRC}/platform/hub.ts`]:
        "import type { AppBindings } from '@/low/types'\nlet e: AppBindings",
    })
    const result = analyse(root, options())
    expect(lines(result.violations.filter(v => v.kind !== 'upward'))).toEqual([
      `${SRC}/high/ctx.ts -> ${SRC}/low/env.ts#Bindings [cloudflare-alias, type-only: high]`,
      `${SRC}/high/uses-ctx.ts -> ${SRC}/high/ctx.ts#Ctx [cloudflare-alias, type-only: high]`,
      `${SRC}/low/env.ts -> ${SRC}/low/types.ts#AppBindings [cloudflare-alias, type-only: low]`,
      `${SRC}/low/types.ts -> global Cloudflare [cloudflare, type-only: low]`,
    ])
  })
})

describe('the ratchet', () => {
  const v = (from: string, to: string, typeOnly = false): Violation => ({
    from,
    to,
    fromGroup: 'low',
    toGroup: 'high',
    kind: 'upward',
    typeOnly,
    line: 1,
  })

  it('writes a sorted, de-duplicated baseline that reads back to the same lines', () => {
    const text = formatBaseline([v('b.ts', 'c.ts'), v('a.ts', 'c.ts', true), v('b.ts', 'c.ts')])
    expect(parseBaseline(text)).toEqual([
      'a.ts -> c.ts [upward, type-only: low -> high]',
      'b.ts -> c.ts [upward: low -> high]',
    ])
    expect(text.startsWith('# ')).toBe(true)
  })

  it('fails a new violation and a fixed one still recorded, so the baseline only shrinks', () => {
    const baseline = parseBaseline(formatBaseline([v('a.ts', 'c.ts'), v('b.ts', 'c.ts')]))
    expect(compareBaseline([v('a.ts', 'c.ts'), v('b.ts', 'c.ts')], baseline)).toEqual({
      added: [],
      fixed: [],
    })
    expect(
      compareBaseline([v('a.ts', 'c.ts'), v('b.ts', 'c.ts'), v('d.ts', 'c.ts')], baseline)
    ).toEqual({ added: ['d.ts -> c.ts [upward: low -> high]'], fixed: [] })
    expect(compareBaseline([v('a.ts', 'c.ts')], baseline)).toEqual({
      added: [],
      fixed: ['b.ts -> c.ts [upward: low -> high]'],
    })
    // A value import turned type-only is a changed edge: the old line is fixed, the new one added.
    expect(compareBaseline([v('a.ts', 'c.ts', true), v('b.ts', 'c.ts')], baseline)).toEqual({
      added: ['a.ts -> c.ts [upward, type-only: low -> high]'],
      fixed: ['a.ts -> c.ts [upward: low -> high]'],
    })
  })
})

describe('plugins installed on top of the kit', () => {
  // `demo` is vendored (its source is the kit repository itself, so its tree is kit code); `extra`
  // is installed the way CI's plugin gate installs the published plugins: a surface from another
  // repository, a tree in each of the three packages, and a barrel line.
  const KIT_REPO = 'https://github.com/example/kit.git'
  const surface = (id: string, repo: string, subdir: string) => ({
    id,
    kind: 'plugin',
    source: { repo, subdir },
  })
  const manifest = (surfaces: object[]) => JSON.stringify({ kit: { repo: KIT_REPO }, surfaces })
  const kit = {
    '.rocketflare.json': manifest([surface('demo', `${KIT_REPO}/`, '')]),
    'packages/shared/package.json': SHARED_PKG,
    [`${SRC}/app.ts`]: 'export const app = 1',
    [`${SRC}/low/a.ts`]: 'export const a = 1',
    [`${SRC}/low/uses-barrel.ts`]: "import { all } from '@/plugins/server'\nexport const u = all",
    [`${SRC}/plugins/demo/index.ts`]: "import { app } from '@/app'\nexport const demo = app",
    [`${SRC}/plugins/server.ts`]: "import { demo } from './demo'\nexport const all = [demo]",
  }
  const installed = {
    ...kit,
    '.rocketflare.json': manifest([
      surface('demo', `${KIT_REPO}/`, ''),
      surface('extra', 'https://github.com/example/plugins.git', 'plugins/extra'),
    ]),
    [`${SRC}/plugins/extra/index.ts`]: [
      "import { app } from '@/app'",
      "import { demo } from '@/plugins/demo'",
      'let b: R2Bucket',
      'export const extra = [app, demo]',
    ].join('\n'),
    'packages/shared/src/plugins/extra/index.ts': 'export const contract = 1',
    'apps/cli/src/plugins/extra/index.ts': 'export const command = 1',
    [`${SRC}/plugins/server.ts`]: [
      "import { demo } from './demo'",
      "import { extra } from './extra'",
      'export const all = [demo, extra]',
    ].join('\n'),
  }
  // No `vendored` option: the analysis reads the fixture's manifest, as it does in the kit.
  const opts = options({ scope: [`${SRC}/`, 'packages/shared/src/', 'apps/cli/src/'] })
  const baselineOf = (files: Record<string, string>) =>
    parseBaseline(formatBaseline(analyse(repo(files), opts).ratcheted))

  it('takes the vendored plugins from the manifest by source, not by being present', () => {
    expect(vendoredPlugins(repo(installed))).toEqual(['demo'])
    // The same repository with a subdirectory is a plugin repository, not the kit vendoring it.
    const sub = manifest([surface('demo', KIT_REPO, 'plugins/demo')])
    expect(vendoredPlugins(repo({ '.rocketflare.json': sub }))).toEqual([])
  })

  it('classifies every tree of an installed plugin and reports its crossings, but never ratchets them', () => {
    const baseline = baselineOf(kit)
    const result = analyse(repo(installed), opts)
    expect(result.problems).toEqual([])
    expect(result.files.find(f => f.file === 'apps/cli/src/plugins/extra/index.ts')?.group).toBe(
      'plugin:extra'
    )
    expect(lines(result.violations.filter(v => v.fromGroup === 'plugin:extra'))).toEqual([
      `${SRC}/plugins/extra/index.ts -> ${SRC}/app.ts [shell: plugin:extra -> shell]`,
      `${SRC}/plugins/extra/index.ts -> ${SRC}/plugins/demo/index.ts [plugin: plugin:extra -> plugin:demo]`,
      `${SRC}/plugins/extra/index.ts -> global R2Bucket [cloudflare, type-only: plugin:extra]`,
    ])
    // The barrel line the install adds changes no edge FROM a kit file: the barrel is shell, and
    // a kit file's edge to it is one line whatever the barrel imports.
    expect(compareBaseline(result.ratcheted, baseline)).toEqual({ added: [], fixed: [] })
  })

  it('still ratchets a vendored plugin, and a kit file reaching into an installed one', () => {
    const baseline = baselineOf(kit)
    const result = analyse(
      repo({
        ...installed,
        [`${SRC}/plugins/demo/index.ts`]:
          "import { app } from '@/app'\nimport { a } from '@/low/a'\nlet b: R2Bucket\nexport const demo = [app, a]",
        [`${SRC}/low/a.ts`]: "import { extra } from '@/plugins/extra'\nexport const a = extra",
      }),
      opts
    )
    expect(compareBaseline(result.ratcheted, baseline)).toEqual({
      added: [
        `${SRC}/low/a.ts -> ${SRC}/plugins/extra/index.ts [plugin: low -> plugin:extra]`,
        `${SRC}/plugins/demo/index.ts -> global R2Bucket [cloudflare, type-only: plugin:demo]`,
      ],
      fixed: [],
    })
  })

  it('places a seeded host directory in the shell: its own plugin imports it, nobody else', () => {
    // The real map's rule (`PLUGIN_HOST_DIR`), spelled into the fixture's shell as the map does.
    const hostMap = compileMap({
      packages: PACKAGES,
      shell: {
        id: 'shell',
        files: [`${SRC}/app.ts`, `${SRC}/plugins/server.ts`, `${PLUGIN_HOST_DIR}**`],
      },
    })
    const result = analyse(
      repo({
        ...installed,
        [`${SRC}/host/extra/content.generated.ts`]:
          "import { contract } from '@rocketflare/shared/plugins/extra/index'\nexport const c = contract",
        [`${SRC}/host/demo/seeded.ts`]: 'export const s = 1',
        [`${SRC}/plugins/extra/index.ts`]: [
          "import { c } from '@/host/extra/content.generated'",
          "import { s } from '@/host/demo/seeded'",
          'export const extra = [c, s]',
        ].join('\n'),
        [`${SRC}/plugins/demo/index.ts`]:
          "import { s } from '@/host/demo/seeded'\nexport const demo = s",
        [`${SRC}/low/a.ts`]: "import { s } from '@/host/demo/seeded'\nexport const a = s",
      }),
      { ...opts, map: hostMap }
    )
    expect(result.problems).toEqual([])
    for (const file of [`${SRC}/host/extra/content.generated.ts`, `${SRC}/host/demo/seeded.ts`]) {
      expect(result.files.find(f => f.file === file)?.group, file).toBe('shell')
    }
    expect(lines(result.violations)).toEqual([
      `${SRC}/low/a.ts -> ${SRC}/host/demo/seeded.ts [shell: low -> shell]`,
      `${SRC}/low/uses-barrel.ts -> ${SRC}/plugins/server.ts [shell: low -> shell]`,
      `${SRC}/plugins/extra/index.ts -> ${SRC}/host/demo/seeded.ts [shell: plugin:extra -> shell]`,
    ])
    // The real map classifies the directory the same way.
    expect(
      classifyFile(`${SRC}/host/guide/content.generated.ts`, { map: compileMap(), domains: [] })
    ).toMatchObject({ group: 'shell' })
  })
})

describe('binding reads', () => {
  const BINDINGS = new Set(['JOBS_QUEUE', 'FILES', 'AI', 'HYPERDRIVE', 'SITES_MEDIA'])
  const reads = (text: string) =>
    readDependencies('x.ts', text, new Set(), BINDINGS).bindingReads.map(
      r => `${r.name}${r.typeOnly ? ' (type)' : ''}:${r.line}`
    )

  it('takes the binding names from the generated Env and the app’s env.ts, never a var', () => {
    const root = repo({
      'apps/web/worker-configuration.d.ts': [
        'interface __BaseEnv_Env {',
        '  JOBS_QUEUE: Queue;',
        '  FILES: R2Bucket;',
        '  APP_NAME: string;',
        '}',
        'declare namespace Cloudflare { interface Env extends __BaseEnv_Env {} }',
        'interface Unrelated { NOT_A_BINDING: Fetcher }',
      ].join('\n'),
      [`${SRC}/env.ts`]: [
        'declare global { namespace Cloudflare { interface Env { AI: Ai } } }',
        'export type AppBindings = Cloudflare.Env & { HYPERDRIVE?: Hyperdrive }',
        "declare module '@rocketflare/shared/kit/registry' {",
        '  interface KitRegistry { bindings: AppBindings }',
        '}',
      ].join('\n'),
    })
    expect([...bindingNames(root)].sort()).toEqual(['AI', 'FILES', 'HYPERDRIVE', 'JOBS_QUEUE'])
  })

  it('records each way a file reads a binding off a bindings object, once per binding', () => {
    expect(
      reads(
        [
          'env.JOBS_QUEUE.send(x)',
          'c.env?.FILES;',
          '(ctx.env as Bindings).AI;',
          "this.env['HYPERDRIVE']",
          // The same binding again: one line per binding, the first kept.
          'env.JOBS_QUEUE',
        ].join('\n')
      )
    ).toEqual(['JOBS_QUEUE:1', 'FILES:2', 'AI:3', 'HYPERDRIVE:4'])
    expect(reads('const { AI, FILES: files } = c.env')).toEqual(['AI:1', 'FILES:1'])
    expect(reads('let AI\n;({ AI } = workerEnv)')).toEqual(['AI:2'])
    expect(reads('export function f({ AI }: AiEnv) { return AI }')).toEqual(['AI:1'])
    expect(
      reads("type T = Pick<AppBindings, 'AI' | 'FILES'>\ntype U = Cloudflare.Env['AI']")
    ).toEqual(['AI (type):1', 'FILES (type):1'])
    // A type read and a value read of one binding make a value read.
    expect(reads("type T = Pick<AppBindings, 'AI'>\nenv.AI.run()")).toEqual(['AI:1'])
    // A computed key off `.env` may be any binding.
    expect(reads('const b = (c.env as Record<string, R2Bucket>)[target.binding]')).toEqual([
      '[computed]:1',
    ])
  })

  it('ignores passing env along, vars, other objects, process.env and a bare computed key', () => {
    expect(
      reads(
        [
          'handle({ env: c.env, db })',
          'const cfg = loadConfig(env)',
          'env.APP_NAME',
          'process.env.JOBS_QUEUE',
          'settings.AI',
          'env[key] = value',
          // A bindings object under another name is missed, by design.
          'const e = c.env; e.FILES',
          // Supplying a binding is not reading one.
          'createTestEnv({ AI: stub })',
          "type T = Pick<Options, 'AI'>",
        ].join('\n')
      )
    ).toEqual([])
  })

  // A package, the platform package, the shell; `demo` vendored with no bindings of its own,
  // `sites` installed from another repository with its own `SITES_MEDIA`.
  const KIT_REPO = 'https://github.com/example/kit.git'
  const surface = (id: string, repoUrl: string, subdir: string) => ({
    id,
    kind: 'plugin',
    source: { repo: repoUrl, subdir },
  })
  const tree = {
    '.rocketflare.json': JSON.stringify({
      kit: { repo: KIT_REPO },
      surfaces: [
        surface('demo', `${KIT_REPO}/`, ''),
        surface('sites', 'https://github.com/example/plugins.git', 'plugins/sites'),
      ],
    }),
    'packages/shared/package.json': SHARED_PKG,
    [`${SRC}/app.ts`]: 'export const app = (env: Env) => env.FILES',
    [`${SRC}/low/reads.ts`]: 'export const send = (env: Env) => env.JOBS_QUEUE.send(1)',
    [`${SRC}/low/passes.ts`]: 'export const pass = (c: Ctx) => run({ env: c.env })',
    // Type tests assert what the registry gives a program; they read no binding at run time.
    [`${SRC}/low/type-tests/alone.ts`]: "export type Q = Assert<Equal<Env['JOBS_QUEUE'], unknown>>",
    [`${SRC}/low/registry.test-d.ts`]: "export type A = Pick<Env, 'AI'>",
    [`${SRC}/platform/cf.ts`]: 'export const ai = (env: Env) => env.AI',
    [`${SRC}/plugins/demo/index.ts`]: 'export const d = (ctx: Ctx) => ctx.env.JOBS_QUEUE',
    [`${SRC}/plugins/demo/plugin.json`]: JSON.stringify({ id: 'demo', bindings: [] }),
    [`${SRC}/plugins/sites/index.ts`]:
      'export const s = (ctx: Ctx) => [ctx.env.SITES_MEDIA, ctx.env.AI]',
    [`${SRC}/plugins/sites/plugin.json`]: JSON.stringify({
      id: 'sites',
      bindings: [{ type: 'r2', binding: 'SITES_MEDIA', name: 'media' }],
    }),
  }
  // No `pluginBindings`: each plugin's own are read from its fixture manifest.
  const run = () =>
    analyse(repo(tree), options({ bindingNames: BINDINGS, pluginBindings: undefined }))
  const readLines = (rs: BindingRead[]) => rs.map(bindingReadLine)

  it('counts package files and a plugin reading a kit binding, never the shell, the platform package, a plugin’s own or a type test', () => {
    const result = run()
    expect(readLines(result.bindingReads)).toEqual([
      `${SRC}/low/reads.ts -> JOBS_QUEUE [binding-read: low]`,
      `${SRC}/plugins/demo/index.ts -> JOBS_QUEUE [binding-read: plugin:demo]`,
      `${SRC}/plugins/sites/index.ts -> AI [binding-read: plugin:sites]`,
    ])
    // The installed plugin's read is reported, never ratcheted; the vendored one's is.
    expect(readLines(result.bindingRatcheted)).toEqual([
      `${SRC}/low/reads.ts -> JOBS_QUEUE [binding-read: low]`,
      `${SRC}/plugins/demo/index.ts -> JOBS_QUEUE [binding-read: plugin:demo]`,
    ])
    // A read is not an import edge: the edge baseline never sees one.
    expect(result.violations).toEqual([])
  })

  it('ratchets in its own baseline, failing a new read and a fixed one still recorded', () => {
    const result = run()
    const text = formatBindingBaseline(result.bindingRatcheted)
    expect(text.startsWith('# Kit binding-read baseline')).toBe(true)
    const baseline = parseBaseline(text)
    expect(compareBaseline(result.bindingRatcheted, baseline, bindingReadLine)).toEqual({
      added: [],
      fixed: [],
    })
    const more: BindingRead = { file: 'x.ts', group: 'low', name: 'AI', typeOnly: true, line: 1 }
    expect(
      compareBaseline([...result.bindingRatcheted, more], baseline, bindingReadLine).added
    ).toEqual(['x.ts -> AI [binding-read, type-only: low]'])
    expect(compareBaseline(result.bindingRatcheted.slice(1), baseline, bindingReadLine)).toEqual({
      added: [],
      fixed: [`${SRC}/low/reads.ts -> JOBS_QUEUE [binding-read: low]`],
    })
  })

  it('has its own section in the report', () => {
    const report = buildReport(run(), { packages: PACKAGES, split: [] })
    expect(report.bindingReads).toMatchObject({ total: 3, outsideRatchet: 1 })
    expect(report.bindingReads.byBinding).toEqual([
      { key: 'JOBS_QUEUE', value: 2, typeOnly: 0 },
      { key: 'AI', value: 1, typeOnly: 0 },
    ])
    const text = formatReport(report)
    expect(text).toContain('Binding reads (3)')
    expect(text).toContain('by package: low 1 (0), plugin:demo 1 (0), plugin:sites 1 (0)')
  })
})

describe('contexts inside a package', () => {
  // One package with three contexts, lowest first, and a schema barrel re-exporting two of them.
  const CTX_PACKAGES = [
    {
      id: 'ai',
      files: [`${SRC}/ai/**`],
      // Claims on the package's tree after the move: `${SRC}/ai/` becomes its `src/`.
      contexts: [
        { id: 'spend', folders: ['spend/', 'schema/usage.ts'] },
        { id: 'inference', folders: ['inference/'] },
        { id: 'chat', folders: ['chat/', 'schema/messages.ts', 'schema/index.ts'] },
      ],
    },
    { id: 'top', files: [`${SRC}/top/**`] },
  ]
  const CTX_ROOTS = { ai: [[`${SRC}/ai/`, '']] as [string, string][] }
  const FLAT = CTX_PACKAGES.map(({ id, files }) => ({ id, files }))
  const NO_SHELL = { id: 'shell', files: [] }
  const ctxMap = compileMap({ packages: CTX_PACKAGES, shell: NO_SHELL, roots: CTX_ROOTS })
  const tree: Record<string, string> = {
    [`${SRC}/ai/schema/usage.ts`]: 'export const usage = 1',
    [`${SRC}/ai/schema/messages.ts`]: 'export const messages = 2\nexport type Message = {}',
    [`${SRC}/ai/schema/index.ts`]: "export * from './usage'\nexport * from './messages'",
    [`${SRC}/ai/spend/budget.ts`]: [
      "import { usage } from '../schema'",
      "import type { Model } from '../inference/model'",
      'export const budget: Model | number = usage',
    ].join('\n'),
    [`${SRC}/ai/inference/model.ts`]: [
      "import { budget } from '../spend/budget'",
      "import { messages, type Message } from '../schema'",
      'export type Model = Message',
      'export const model = [budget, messages]',
    ].join('\n'),
    [`${SRC}/ai/chat/turn.ts`]: [
      "import { model } from '../inference/model'",
      "import { budget } from '../spend/budget'",
      'export const turn = [model, budget]',
    ].join('\n'),
    [`${SRC}/top/x.ts`]: "import { turn } from '../ai/chat/turn'\nexport const x = turn",
  }
  const run = (files = tree, map = ctxMap) =>
    analyse(repo(files), options({ map, scope: [`${SRC}/`] }))
  const UPWARD_TYPE = `${SRC}/ai/spend/budget.ts -> ${SRC}/ai/inference/model.ts [context, type-only: ai spend -> inference]`

  it('places each file of the package in its context, and no other file in one', () => {
    expect(classifyFile(`${SRC}/ai/spend/budget.ts`, { map: ctxMap, domains: [] })).toMatchObject({
      group: 'ai',
      context: 'spend',
      contextRank: 0,
    })
    expect(classifyFile(`${SRC}/top/x.ts`, { map: ctxMap, domains: [] })).not.toHaveProperty(
      'context'
    )
  })

  it('allows an import of the same or an earlier context and flags a later one, with the kind', () => {
    const result = run()
    expect(result.problems).toEqual([])
    // Through the barrel, one line per name, type-only per name (`type Message`).
    expect(result.contextViolations.map(violationLine)).toEqual([
      `${SRC}/ai/inference/model.ts -> ${SRC}/ai/schema/index.ts#Message [context, type-only: ai inference -> chat]`,
      `${SRC}/ai/inference/model.ts -> ${SRC}/ai/schema/index.ts#messages [context: ai inference -> chat]`,
      UPWARD_TYPE,
    ])
    const legal = result.contextEdges.filter(e => !e.kind).map(e => `${e.from} -> ${e.to}`)
    expect(legal).toEqual(
      expect.arrayContaining([
        `${SRC}/ai/chat/turn.ts -> ${SRC}/ai/inference/model.ts`,
        `${SRC}/ai/inference/model.ts -> ${SRC}/ai/spend/budget.ts`,
        // Through the barrel, each name lands in the context of the file that declares it.
        `${SRC}/ai/spend/budget.ts -> ${SRC}/ai/schema/index.ts#usage`,
      ])
    )
  })

  it('leaves the package-level violations and matrix exactly as without contexts', () => {
    const plain = run(tree, compileMap({ packages: FLAT, shell: NO_SHELL }))
    const result = run()
    expect(result.violations).toEqual(plain.violations)
    expect(result.edges).toEqual(plain.edges)
    expect(buildMatrix(result, CTX_PACKAGES)).toEqual(buildMatrix(plain, FLAT))
    expect(plain.contextViolations).toEqual([])
  })

  it('fails a package file that no context claims, and one that two claim', () => {
    const result = run({ ...tree, [`${SRC}/ai/stray.ts`]: '' })
    expect(result.problems).toEqual([
      { file: `${SRC}/ai/stray.ts`, error: 'in no ai context', claims: [] },
    ])
    const twice = compileMap({
      packages: [
        {
          id: 'ai',
          files: [`${SRC}/ai/**`],
          contexts: [
            { id: 'a', folders: [''] },
            { id: 'b', folders: ['x.ts'] },
          ],
        },
      ],
      shell: NO_SHELL,
      roots: CTX_ROOTS,
    })
    expect(classifyFile(`${SRC}/ai/x.ts`, { map: twice, domains: [] })).toMatchObject({
      error: 'in two ai contexts',
      claims: [{ group: 'ai/a' }, { group: 'ai/b' }],
    })
  })

  it('ratchets in its own baseline: a new crossing fails, and so does a fixed one still recorded', () => {
    const baseline = parseBaseline(formatContextBaseline(run().contextViolations))
    expect(baseline).toHaveLength(3)
    expect(compareBaseline(run().contextViolations, baseline)).toEqual({ added: [], fixed: [] })
    const grown = run({
      ...tree,
      [`${SRC}/ai/spend/new.ts`]: "import { turn } from '../chat/turn'\nexport const n = turn",
    })
    expect(compareBaseline(grown.contextViolations, baseline)).toEqual({
      added: [`${SRC}/ai/spend/new.ts -> ${SRC}/ai/chat/turn.ts [context: ai spend -> chat]`],
      fixed: [],
    })
    const shrunk = run({
      ...tree,
      [`${SRC}/ai/spend/budget.ts`]:
        "import { usage } from '../schema'\nexport const budget = usage",
    })
    expect(compareBaseline(shrunk.contextViolations, baseline)).toEqual({
      added: [],
      fixed: [UPWARD_TYPE],
    })
  })

  it('reports each context’s size and the matrix between the contexts', () => {
    const report = buildReport(run(), { packages: CTX_PACKAGES, split: [] })
    expect(report.contexts).toHaveLength(1)
    const [ai] = report.contexts
    expect(ai).toMatchObject({ package: 'ai', crossings: 3, typeOnly: 2 })
    expect(ai.contexts.map(c => [c.id, c.files])).toEqual([
      ['spend', 2],
      ['inference', 1],
      ['chat', 3],
    ])
    expect(ai.matrix.cells[0][1]).toEqual({ count: 1, typeOnly: 1, illegal: true })
    // chat → spend: the turn's budget, and the barrel's own `export *` of the usage table.
    expect(ai.matrix.cells[2][0]).toMatchObject({ count: 2, illegal: false })
    expect(formatReport(report)).toContain('Contexts inside ai, lowest first')
  })
})

describe('a file that lives in packages/kit-* or packages/plugin-*', () => {
  // The same rules as for a file classified in place: the folder is the claim. `kit-low` sits
  // below the platform package and `kit-high` above it; `kit-ai` has two contexts, by package path.
  const PKG_PACKAGES = [
    { id: 'kit-low', files: [`${SRC}/low/**`] },
    {
      id: 'kit-ai',
      files: [`${SRC}/ai/**`],
      contexts: [
        { id: 'spend', folders: ['spend/'] },
        { id: 'chat', folders: ['chat/'] },
      ],
    },
    { id: 'kit-platform-cloudflare', files: [`${SRC}/platform/**`] },
    { id: 'kit-high', files: [] },
  ]
  const pkgMap = compileMap({
    packages: PKG_PACKAGES,
    shell: { id: 'shell', files: [`${SRC}/app.ts`, `${SRC}/db/**`] },
  })
  const BASE = {
    [`${SRC}/app.ts`]: "import { high } from '@rocketflare/kit-high'\nexport const app = high",
    [`${SRC}/db/client.ts`]: 'export const db = 1',
    'packages/kit-low/src/index.ts': 'export const low = 1',
    'packages/kit-high/src/index.ts':
      "import { low } from '@rocketflare/kit-low'\nexport const high = low",
    'packages/kit-ai/src/spend/budget.ts': 'export const budget = 1',
    'packages/kit-ai/src/chat/turn.ts':
      "import { budget } from '../spend/budget'\nexport const t = budget",
  }
  const run = (extra: Record<string, string> = {}) => {
    const root = repo({ ...BASE, ...extra })
    return analyse(
      root,
      options({
        map: pkgMap,
        scope: checkoutScope(root, [`${SRC}/`]),
        bindingNames: new Set(['JOBS_QUEUE']),
      })
    )
  }

  it('is read: the scope grows by every package folder present, and by none without them', () => {
    const root = repo(BASE)
    expect(checkoutScope(root, [`${SRC}/`])).toEqual([
      `${SRC}/`,
      'packages/kit-ai/',
      'packages/kit-high/',
      'packages/kit-low/',
    ])
    expect(checkoutScope(repo({ [`${SRC}/app.ts`]: '' }), [`${SRC}/`])).toEqual([`${SRC}/`])
  })

  it('is classified as its package, its plugin, or an error for a package the map lacks', () => {
    const at = (file: string) => classifyFile(file, { map: pkgMap, domains: [] })
    expect(at('packages/kit-low/src/index.ts')).toMatchObject({ group: 'kit-low', kind: 'package' })
    expect(at('packages/kit-ai/src/chat/turn.ts')).toMatchObject({
      group: 'kit-ai',
      context: 'chat',
    })
    expect(at('packages/plugin-orders/src/index.ts')).toMatchObject({
      group: 'plugin:orders',
      kind: 'plugin',
    })
    expect(at('packages/kit-nope/src/x.ts')).toMatchObject({ error: expect.stringMatching(/map/) })
    expect(at('packages/kit-ai/src/other/x.ts')).toMatchObject({ error: 'in no kit-ai context' })
  })

  it('passes a clean tree: package-name imports resolve and allowed edges are not crossings', () => {
    const result = run()
    expect(result.problems).toEqual([])
    expect(result.escapes).toEqual([])
    expect(result.unresolved).toEqual([])
    expect(result.violations).toEqual([])
    expect(result.edges.map(e => `${e.from} -> ${e.to}`)).toEqual(
      expect.arrayContaining([
        `${SRC}/app.ts -> packages/kit-high/src/index.ts`,
        'packages/kit-high/src/index.ts -> packages/kit-low/src/index.ts',
      ])
    )
  })

  it('applies the edge rules: upward by package name, and into a plugin package', () => {
    const result = run({
      'packages/kit-low/src/up.ts':
        "import { high } from '@rocketflare/kit-high'\nexport const u = high",
      'packages/plugin-orders/src/index.ts': 'export const orders = 1',
      'packages/kit-low/src/plug.ts':
        "import { orders } from '@rocketflare/plugin-orders'\nexport const p = orders",
    })
    expect(lines(result.violations)).toEqual([
      'packages/kit-low/src/plug.ts -> packages/plugin-orders/src/index.ts [plugin: kit-low -> plugin:orders]',
      'packages/kit-low/src/up.ts -> packages/kit-high/src/index.ts [upward: kit-low -> kit-high]',
    ])
  })

  it('applies the Cloudflare rule and the binding-read rule', () => {
    const result = run({
      'packages/kit-low/src/cf.ts': [
        "import { DurableObject } from 'cloudflare:workers'",
        'export const b: R2Bucket | null = null',
        'export { DurableObject }',
      ].join('\n'),
      'packages/kit-low/src/reads.ts':
        'export const q = (env: { JOBS_QUEUE: unknown }) => env.JOBS_QUEUE',
    })
    expect(lines(result.violations)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^packages\/kit-low\/src\/cf\.ts -> cloudflare:workers \[cloudflare/),
        expect.stringMatching(/^packages\/kit-low\/src\/cf\.ts -> global R2Bucket \[cloudflare/),
      ])
    )
    expect(result.bindingReads.map(bindingReadLine)).toEqual([
      'packages/kit-low/src/reads.ts -> JOBS_QUEUE [binding-read: kit-low]',
    ])
  })

  it('applies the context rule inside kit-ai', () => {
    const result = run({
      'packages/kit-ai/src/spend/late.ts': "import { t } from '../chat/turn'\nexport const l = t",
    })
    expect(result.contextViolations.map(violationLine)).toEqual([
      'packages/kit-ai/src/spend/late.ts -> packages/kit-ai/src/chat/turn.ts [context: kit-ai spend -> chat]',
    ])
  })

  it('fails the app alias and a relative path out of the package, never as a baseline line', () => {
    const result = run({
      'packages/kit-low/src/alias.ts': "import { db } from '@/db/client'\nexport const a = db",
      'packages/kit-low/src/climb.ts':
        "import { db } from '../../../apps/web/src/db/client'\nexport const c = db",
      'packages/kit-low/src/sibling.ts':
        "import { high } from '../../kit-high/src/index'\nexport const s = high",
      'packages/kit-low/src/testkit.ts':
        "import type { X } from '@testkit/unit'\nexport type T = X",
    })
    expect(result.escapes.map(e => `${e.file}:${e.line} ${e.specifier}`)).toEqual([
      'packages/kit-low/src/alias.ts:1 @/db/client',
      'packages/kit-low/src/climb.ts:1 ../../../apps/web/src/db/client',
      'packages/kit-low/src/sibling.ts:1 ../../kit-high/src/index',
      'packages/kit-low/src/testkit.ts:1 @testkit/unit',
    ])
    // Not an edge as well: `--update` writes `ratcheted`, which cannot hold one.
    expect(result.ratcheted.filter(v => v.from.startsWith('packages/'))).toEqual([])
  })
})

describe('internal imports: a package file that is not one of its public modules', () => {
  // `ui` lists two public modules: a barrel (its `index.ts`) and a hook. Its other files are its
  // own business; the shell, another package and a plugin reach it through the two alone.
  const UI_PACKAGES = [
    { id: 'ui', files: [`${SRC}/ui/kit/**`] },
    { id: 'low', files: [`${SRC}/low/**`] },
    { id: 'sdk', files: [`${SRC}/sdk/**`] },
  ]
  const uiMap = compileMap({
    packages: UI_PACKAGES,
    shell: { id: 'shell', files: [`${SRC}/ui/pages/**`] },
  })
  const ROOTS = {
    ui: [[`${SRC}/ui/kit/`, '']],
    low: [[`${SRC}/low/`, '']],
    sdk: [[`${SRC}/sdk/`, '']],
  } as const
  const ENTRIES = { ui: ['components/shared', 'hooks/useThing'], low: [], sdk: ['entry'] }
  const tree: Record<string, string> = {
    [`${SRC}/ui/kit/components/shared/index.ts`]: "export { Panel } from './Panel'",
    [`${SRC}/ui/kit/components/shared/Panel.tsx`]: 'export const Panel = 1',
    [`${SRC}/ui/kit/components/shared/helpers.ts`]: 'export const help = 1',
    [`${SRC}/ui/kit/hooks/useThing.ts`]:
      "import { help } from '../components/shared/helpers'\nexport const useThing = help",
    [`${SRC}/ui/pages/Good.tsx`]: [
      "import { Panel } from '@/ui/kit/components/shared'",
      "import { useThing } from '@/ui/kit/hooks/useThing'",
      'export const Good = [Panel, useThing]',
    ].join('\n'),
    [`${SRC}/sdk/entry.ts`]: "export { Panel } from '../ui/kit/components/shared'",
  }
  const run = (files: Record<string, string>, extra: Partial<AnalyseOptions> = {}) =>
    analyse(
      repo(files),
      options({
        map: uiMap,
        scope: [`${SRC}/`],
        entries: ENTRIES,
        internal: {},
        roots: ROOTS,
        pluginMayImport: () => true,
        pluginCrossings: [],
        ...extra,
      })
    )

  it('names a module by its future subpath, an area barrel by its folder', () => {
    const lists = { entries: ENTRIES, internal: {}, roots: ROOTS }
    expect(entryTier('ui', `${SRC}/ui/kit/components/shared/index.ts`, lists)).toBe('public')
    expect(entryTier('ui', `${SRC}/ui/kit/hooks/useThing.ts`, lists)).toBe('public')
    expect(entryTier('ui', `${SRC}/ui/kit/components/shared/Panel.tsx`, lists)).toBe(null)
    expect(entryTier('ui', `${SRC}/ui/kit/hooks/useThingy.ts`, lists)).toBe(null)
    expect(entryTier('ui', `${SRC}/elsewhere/hooks/useThing.ts`, lists)).toBe(null)
  })

  it('lets the outside reach the listed modules and the package reach its own files', () => {
    const result = run(tree)
    expect(result.problems).toEqual([])
    expect(result.internalViolations).toEqual([])
    // The hook's import of a private helper is inside the package: not an internal import.
    expect(result.edges.map(e => `${e.from} -> ${e.to}`)).toContain(
      `${SRC}/ui/kit/hooks/useThing.ts -> ${SRC}/ui/kit/components/shared/helpers.ts`
    )
  })

  it('flags a page, another package and a plugin reaching past the list, type-only included', () => {
    const result = run({
      ...tree,
      [`${SRC}/ui/pages/Deep.tsx`]: [
        "import { Panel } from '@/ui/kit/components/shared/Panel'",
        "import type { X } from '../kit/components/shared/helpers'",
        'export const Deep = Panel',
      ].join('\n'),
      [`${SRC}/low/reach.ts`]:
        "import { help } from '@/ui/kit/components/shared/helpers'\nexport const r = help",
      [`${SRC}/plugins/demo/ui.ts`]:
        "import { Panel } from '@/ui/kit/components/shared/Panel'\nexport const d = Panel",
    })
    expect(result.internalViolations.map(violationLine)).toEqual([
      `${SRC}/low/reach.ts -> ${SRC}/ui/kit/components/shared/helpers.ts [internal: low -> ui]`,
      `${SRC}/plugins/demo/ui.ts -> ${SRC}/ui/kit/components/shared/Panel.tsx [internal: plugin:demo -> ui]`,
      `${SRC}/ui/pages/Deep.tsx -> ${SRC}/ui/kit/components/shared/helpers.ts [internal, type-only: shell -> ui]`,
      `${SRC}/ui/pages/Deep.tsx -> ${SRC}/ui/kit/components/shared/Panel.tsx [internal: shell -> ui]`,
    ])
    expect(new Set(result.internalViolations.map(v => v.tier))).toEqual(new Set(['private']))
    // Its own kind and list: the package-level violations do not move (`low` sits above `ui`).
    expect(result.violations.filter(v => v.toGroup === 'ui')).toEqual([])
    // A plugin installed on top is its own repository's business; a vendored one is the kit's.
    expect(result.internalRatcheted.map(v => v.from)).not.toContain(`${SRC}/plugins/demo/ui.ts`)
    expect(
      run(
        {
          ...tree,
          [`${SRC}/plugins/demo/ui.ts`]:
            "import { Panel } from '@/ui/kit/components/shared/Panel'\nexport const d = Panel",
        },
        { vendored: ['demo'] }
      ).internalRatcheted.map(v => v.from)
    ).toEqual([`${SRC}/plugins/demo/ui.ts`])
  })

  it('ratchets in its own baseline: --update writes it, a new line and a fixed one both fail', () => {
    const deep = {
      ...tree,
      [`${SRC}/ui/pages/Deep.tsx`]:
        "import { Panel } from '@/ui/kit/components/shared/Panel'\nexport const D = Panel",
    }
    const written = formatInternalBaseline(run(deep).internalRatcheted)
    expect(written.startsWith('# Kit internal-import baseline')).toBe(true)
    const baseline = parseBaseline(written)
    expect(baseline).toEqual([
      `${SRC}/ui/pages/Deep.tsx -> ${SRC}/ui/kit/components/shared/Panel.tsx [internal: shell -> ui]`,
    ])
    expect(compareBaseline(run(deep).internalRatcheted, baseline)).toEqual({ added: [], fixed: [] })
    // The page fixed to the public barrel: the recorded line must go, so the file only shrinks.
    expect(compareBaseline(run(tree).internalRatcheted, baseline)).toEqual({
      added: [],
      fixed: baseline,
    })
    // A second page reaching in: a new line.
    const more = run({
      ...deep,
      [`${SRC}/ui/pages/More.tsx`]:
        "import { help } from '@/ui/kit/components/shared/helpers'\nexport const M = help",
    })
    expect(compareBaseline(more.internalRatcheted, baseline).added).toEqual([
      `${SRC}/ui/pages/More.tsx -> ${SRC}/ui/kit/components/shared/helpers.ts [internal: shell -> ui]`,
    ])
  })

  it('applies to no package without a list', () => {
    const result = run(
      {
        ...tree,
        [`${SRC}/ui/pages/Deep.tsx`]:
          "import { Panel } from '@/ui/kit/components/shared/Panel'\nexport const D = Panel",
      },
      { entries: {} }
    )
    expect(result.internalViolations).toEqual([])
  })
})

describe('internal imports: public, kit-internal and private modules of a server package', () => {
  // `core` holds a public service, a kit-internal helper and a private file, today under
  // `src/core/` and, for one file already moved, under `packages/kit-core/src/`. `feature` is a
  // later kit package; the shell is the app's routes; `plugins/demo` an installed plugin.
  const PACKAGES = [
    { id: 'kit-core', files: [`${SRC}/core/**`] },
    { id: 'feature', files: [`${SRC}/feature/**`] },
  ]
  const coreMap = compileMap({
    packages: PACKAGES,
    shell: { id: 'shell', files: [`${SRC}/routes/**`] },
  })
  const ROOTS = { 'kit-core': [[`${SRC}/core/`, '']], feature: [[`${SRC}/feature/`, '']] } as const
  const ENTRIES = { 'kit-core': ['services/public'], feature: [] }
  const INTERNAL_LIST = { 'kit-core': ['services/inner'], feature: [] }
  const tree: Record<string, string> = {
    [`${SRC}/core/services/public.ts`]: "import { inner } from './inner'\nexport const pub = inner",
    [`${SRC}/core/services/inner.ts`]:
      "import { hidden } from './hidden'\nexport const inner = hidden",
    [`${SRC}/core/services/hidden.ts`]: 'export const hidden = 1',
    [`${SRC}/routes/ok.ts`]: "import { pub } from '@/core/services/public'\nexport const ok = pub",
    // Another kit package may import a kit-internal module.
    [`${SRC}/feature/uses.ts`]:
      "import { inner } from '@/core/services/inner'\nexport const uses = inner",
    // A package's own test, in its package folder, imports a private module of it.
    'packages/kit-core/src/moved.ts': 'export const moved = 1',
    'packages/kit-core/tests/own.test.ts':
      "import { moved } from '../src/moved'\nexport const own = moved",
  }
  const run = (files: Record<string, string>, extra: Partial<AnalyseOptions> = {}) =>
    analyse(
      repo(files),
      options({
        map: coreMap,
        scope: [`${SRC}/`, 'packages/kit-core/'],
        entries: ENTRIES,
        internal: INTERNAL_LIST,
        roots: ROOTS,
        pluginMayImport: file => file.endsWith('/public.ts'),
        pluginCrossings: [],
        ...extra,
      })
    )
  const lines = (result: ReturnType<typeof run>) =>
    result.internalViolations.map(v => `${violationLine(v)} (${v.tier})`)

  it("allows the app's public import, a kit package's kit-internal one and a package's own test", () => {
    const result = run(tree)
    expect(result.problems).toEqual([])
    expect(result.escapes).toEqual([])
    expect(lines(result)).toEqual([])
    // A package's tests are not the package's code: the scan leaves them to their own rule
    // (tests/kit-only/test-imports.test.ts), so the own test's private import is no edge here.
    expect(result.edges.find(e => e.from === 'packages/kit-core/tests/own.test.ts')).toBeUndefined()
  })

  it('fails the app importing a private module, and a kit-internal one', () => {
    const result = run({
      ...tree,
      [`${SRC}/routes/private.ts`]:
        "import { hidden } from '@/core/services/hidden'\nexport const p = hidden",
      [`${SRC}/routes/inner.ts`]:
        "import type { inner } from '@/core/services/inner'\nexport type I = typeof inner",
    })
    expect(lines(result)).toEqual([
      `${SRC}/routes/inner.ts -> ${SRC}/core/services/inner.ts [internal, type-only: shell -> kit-core] (kit-internal)`,
      `${SRC}/routes/private.ts -> ${SRC}/core/services/hidden.ts [internal: shell -> kit-core] (private)`,
    ])
  })

  it('fails a kit package importing a private module of another', () => {
    const result = run({
      ...tree,
      [`${SRC}/feature/deep.ts`]:
        "import { hidden } from '@/core/services/hidden'\nexport const d = hidden",
    })
    expect(lines(result)).toEqual([
      `${SRC}/feature/deep.ts -> ${SRC}/core/services/hidden.ts [internal: feature -> kit-core] (private)`,
    ])
  })

  it('holds a plugin to the declared entries, and records its crossings by plugin and module', () => {
    const files = {
      ...tree,
      [`${SRC}/plugins/demo/a.ts`]:
        "import { pub } from '@/core/services/public'\nexport const a = pub",
      [`${SRC}/plugins/demo/b.ts`]:
        "import { inner } from '@/core/services/inner'\nexport const b = inner",
      [`${SRC}/plugins/demo/c.ts`]:
        "import { inner } from '@/core/services/inner'\nexport const c = inner",
    }
    const recorded = [
      {
        plugin: 'demo',
        target: `${SRC}/core/services/inner.ts`,
        reason: 'fixture',
        through: '1.0.0',
      },
      {
        plugin: 'demo',
        target: `${SRC}/core/services/hidden.ts`,
        reason: 'gone',
        through: '1.0.0',
      },
      {
        plugin: 'other',
        target: `${SRC}/core/services/hidden.ts`,
        reason: 'not installed',
        through: '1.0.0',
      },
    ]
    const result = run(files, { pluginCrossings: recorded })
    expect(lines(result)).toEqual([
      `${SRC}/plugins/demo/b.ts -> ${SRC}/core/services/inner.ts [internal: plugin:demo -> kit-core] (kit-internal)`,
      `${SRC}/plugins/demo/c.ts -> ${SRC}/core/services/inner.ts [internal: plugin:demo -> kit-core] (kit-internal)`,
    ])
    // Never ratcheted: the kit's baseline holds no line of a plugin installed on top.
    expect(result.internalRatcheted).toEqual([])
    expect(result.pluginCrossings).toEqual([
      {
        plugin: 'demo',
        target: `${SRC}/core/services/inner.ts`,
        tier: 'kit-internal',
        importers: [`${SRC}/plugins/demo/b.ts`, `${SRC}/plugins/demo/c.ts`],
        recorded: true,
        reason: 'fixture',
      },
    ])
    // A recorded crossing an installed plugin no longer makes is reported; one of a plugin that
    // is not installed is not.
    expect(result.stalePluginCrossings).toEqual([recorded[1]])
    // A public module that is not a declared plugin entry is a crossing for a plugin alone.
    const undeclared = run(files, { pluginMayImport: () => false })
    expect(undeclared.pluginCrossings.map(c => [c.target, c.tier, c.recorded])).toEqual([
      [`${SRC}/core/services/inner.ts`, 'kit-internal', false],
      [`${SRC}/core/services/public.ts`, 'public', false],
    ])
    expect(lines(run(tree, { pluginMayImport: () => false }))).toEqual([])
  })

  it('reads a `declare module` augmentation as a type-only import of the module it augments', () => {
    const result = run({
      ...tree,
      [`${SRC}/routes/env.ts`]: "declare module '../core/services/hidden' {\n  interface X {}\n}",
    })
    expect(lines(result)).toEqual([
      `${SRC}/routes/env.ts -> ${SRC}/core/services/hidden.ts [internal, type-only: shell -> kit-core] (private)`,
    ])
  })
})

describe('the subpath of a file (`LAYOUT`, `PACKAGE_ROOTS`)', () => {
  it('places every package by the layout, internal/ by tier, commands beside src/; no extension or index', () => {
    const cases: [string, string, string | null][] = [
      // The layout: an area per capability, a kit-internal module in its area's internal/.
      ['kit-core', `${SRC}/api/services/jobs.ts`, './jobs/internal/producer'],
      ['kit-core', `${SRC}/api/services/members.ts`, './org/members'],
      ['kit-core', `${SRC}/api/middleware/auth.ts`, './http/middleware/auth'],
      ['kit-core', `${SRC}/db/client.ts`, './db/client'],
      ['kit-core', `${SRC}/db/schema/groups.ts`, './org/internal/tables/groups'],
      ['kit-core', `${SRC}/api/kit-unit.ts`, './unit'],
      ['kit-core', `${SRC}/permissions/index.ts`, './permissions/internal'],
      ['kit-core', 'apps/web/tests/mocks/storage.ts', './testing/internal/storage'],
      ['kit-ai', `${SRC}/db/schema/pkg/ai-database.ts`, './internal/database'],
      ['kit-contracts', 'packages/shared/src/ai/chat.ts', './ai/chat'],
      ['kit-contracts', 'packages/shared/src/kit/jobs.ts', './registry/jobs'],
      ['kit-contracts', 'packages/shared/src/tenants.ts', './org/tenants'],
      ['kit-ui', `${SRC}/ui/components/shared/index.ts`, './components/shared'],
      ['kit-ui', `${SRC}/ui/hooks/useAuth.tsx`, './hooks/useAuth'],
      ['kit-ui', `${SRC}/ui/lib/kit-ui.tsx`, './kit-ui'],
      ['kit-sdk', `${SRC}/plugins/api/ai.ts`, './ai'],
      ['kit-sdk', `${SRC}/plugins/api/types.ts`, './types'],
      ['kit-sdk', `${SRC}/plugins/types.ts`, './plugin-types'],
      ['kit-sdk', `${SRC}/db/schema/kit.ts`, './schema-symbols'],
      ['kit-platform-cloudflare', `${SRC}/platform/cloudflare/platform.ts`, './platform'],
      ['kit-platform-cloudflare', `${SRC}/api/workflows/agent-run.ts`, './agent-run'],
      [
        'kit-platform-cloudflare',
        'apps/web/tests/mocks/bindings.ts',
        './testing/internal/bindings',
      ],
      ['kit-cli', 'apps/cli/src/commands/agents.ts', './commands/agents'],
      // kit-tools, kit-testkit and kit-evals: the layout too; a module's types share its subpath.
      [
        'kit-tools',
        'packages/kit-tools/src/plugins/internal/surface.mjs',
        './plugins/internal/surface',
      ],
      [
        'kit-tools',
        'packages/kit-tools/src/plugins/internal/surface.d.mts',
        './plugins/internal/surface',
      ],
      ['kit-tools', 'packages/kit-tools/src/database/migrate.ts', './database/migrate'],
      ['kit-testkit', 'packages/kit-testkit/src/unit.ts', './unit'],
      ['kit-testkit', 'packages/kit-testkit/src/fixtures/db.ts', './fixtures/db'],
      ['kit-testkit', 'packages/kit-testkit/src/internal/oauth.ts', './internal/oauth'],
      // A command sits beside `src/` (`bin/`): run by path, it has no subpath.
      ['kit-tools', 'packages/kit-tools/bin/guard.mjs', null],
      ['kit-tools', 'packages/kit-tools/bin/dev-db.mjs', null],
      // The package root.
      ['kit-evals', 'packages/kit-evals/src/index.ts', '.'],
      // A file already moved is at its subpath in its package folder.
      ['kit-core', 'packages/kit-core/src/org/members.ts', './org/members'],
      ['kit-core', 'packages/kit-core/src/index.ts', '.'],
      // No rule or root of the package holds it.
      ['kit-cli', `${SRC}/api/services/jobs.ts`, null],
      ['kit-nope', `${SRC}/api/services/jobs.ts`, null],
    ]
    for (const [id, file, want] of cases) expect(subpathOf(id, file), `${id} ${file}`).toBe(want)
  })

  it('writes a listed entry as its subpath', () => {
    expect(entrySubpath('hooks/useAuth')).toBe('./hooks/useAuth')
    expect(entrySubpath('.')).toBe('.')
  })

  it('reads back each listed module with its tier and file, and stops on one that names no file', () => {
    const rows = packageEntries('kit-evals')
    expect(rows.map(r => [r.subpath, r.tier, r.file])).toEqual([
      ['.', 'public', 'packages/kit-evals/src/index.ts'],
      ['./conflict-chat', 'public', 'packages/kit-evals/src/conflict-chat.ts'],
      ['./decisions', 'public', 'packages/kit-evals/src/decisions.ts'],
      ['./facts', 'public', 'packages/kit-evals/src/facts.ts'],
    ])
    // A moved package's entries are read from its folder.
    expect(packageEntries('kit-mcp').find(r => r.subpath === './internal/tokens')).toEqual({
      subpath: './internal/tokens',
      tier: 'kit-internal',
      file: 'packages/kit-mcp/src/internal/tokens.ts',
    })
    // In a repository without the files, every entry names none.
    expect(() => packageEntries('kit-evals', { repoRoot: repo({ 'x.ts': '' }) })).toThrow(
      /kit-evals entry \. names no file/
    )
    expect(() => packageEntries('kit-nope')).toThrow(/no package kit-nope/)
  })
})

describe('pluginBindings', () => {
  // Each installed plugin's own bindings, from its manifest wherever its shape keeps it: a tree
  // plugin's server tree, a plugin package's root. A kit package is no plugin.
  it('reads a tree plugin and a plugin package alike, and no kit package', () => {
    const root = repo({
      [`${SRC}/plugins/sites/plugin.json`]: JSON.stringify({
        id: 'sites',
        bindings: [{ type: 'r2', binding: 'SITES_MEDIA' }],
      }),
      'packages/plugin-media/plugin.json': JSON.stringify({
        id: 'media',
        bindings: [{ type: 'r2', binding: 'MEDIA_FILES' }],
      }),
      'packages/kit-core/plugin.json': JSON.stringify({ bindings: [{ binding: 'NOT_A_PLUGIN' }] }),
    })
    expect(
      Object.fromEntries([...pluginBindings(root)].map(([id, names]) => [id, [...names]]))
    ).toEqual({ sites: ['SITES_MEDIA'], media: ['MEDIA_FILES'] })
  })
})
