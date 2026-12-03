/**
 * The package map (`scripts/lib/kit-packages.mjs`) and its classifier (`scripts/lib/kit-boundaries.mjs`)
 * across the move, on fixture trees and on this checkout's own files: a package whose folder holds
 * a `package.json` is claimed by that folder alone, its globs ignored; its entries are read from
 * the folder under the same subpaths, so the ledger's keys do not change; its `exports` is held
 * equal to its lists; a stub left at an old path is shell, recognised by one rule, never a package
 * file or a crossing, and refused for a module that is not public; a stray file at an old path is
 * refused; and the map reads only the tree it is handed. The unmoved checkout is
 * `kit-boundaries.test.ts`; the rest of the classifier is `kit-boundaries-lib.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type AnalyseOptions,
  analyse,
  buildMatrix,
  classifyFile,
  compileMap,
  entriesReport,
  scopeFiles,
  stubTarget,
  violationLine,
} from '../../../../scripts/lib/kit-boundaries.mjs'
import {
  expectedExports,
  exportsDrift,
  isMoved,
  KIT_PACKAGES,
  movedPackages,
  movedPathOf,
  packageEntries,
  SCOPE,
  subpathOf,
} from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

/** A repository with `files` (repo-relative path → text). */
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'kit-packages-moved-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

const SRC = 'apps/web/src'
const MANIFEST = (id: string, exports: Record<string, string>) =>
  JSON.stringify({ name: `@rocketflare/${id}`, exports })

/**
 * Two kit packages and a shell, as in the real map: `kit-low` today under `src/low/`, `kit-ai`
 * under `src/ai/` with two contexts claiming folders of its tree after the move. `kit-high` claims
 * a folder of `kit-low`'s package by glob, which the folder claim must overrule. A plugin sits on
 * top.
 */
const PACKAGES = [
  { id: 'kit-low', files: [`${SRC}/low/**`] },
  {
    id: 'kit-ai',
    files: [`${SRC}/ai/**`],
    contexts: [
      { id: 'spend', folders: ['spend/'] },
      { id: 'chat', folders: ['chat/'] },
    ],
  },
  { id: 'kit-high', files: [`${SRC}/high/**`, 'packages/kit-low/src/shared/**'] },
]
const SHELL = { id: 'shell', files: [`${SRC}/app.ts`, `${SRC}/routes/**`] }
const ROOTS = {
  'kit-low': [[`${SRC}/low/`, '']],
  'kit-ai': [[`${SRC}/ai/`, '']],
  'kit-high': [[`${SRC}/high/`, '']],
} as const
const ENTRIES = { 'kit-low': ['.', 'api'], 'kit-ai': ['chat/turn'], 'kit-high': [] }
const INTERNAL = { 'kit-low': ['inner'], 'kit-ai': [], 'kit-high': [] }
const LISTS = { packages: PACKAGES, entries: ENTRIES, internal: INTERNAL, roots: ROOTS }

/** The tree before any move. */
const UNMOVED = {
  [`${SRC}/app.ts`]: "import { api } from '@/low/api'\nexport const app = api",
  [`${SRC}/low/index.ts`]: 'export const low = 1',
  [`${SRC}/low/api.ts`]: "import { inner } from './inner'\nexport const api = inner",
  [`${SRC}/low/inner.ts`]: 'export const inner = 1',
  [`${SRC}/low/private.ts`]: 'export const hidden = 1',
  [`${SRC}/ai/spend/budget.ts`]: 'export const budget = 1',
  [`${SRC}/ai/chat/turn.ts`]: "import { budget } from '../spend/budget'\nexport const t = budget",
  [`${SRC}/high/index.ts`]: "import { inner } from '@/low/inner'\nexport const high = inner",
}

/** `kit-low` moved by the codemod: its files under its folder, a `package.json`, a public stub. */
const LOW_MOVED = {
  [`${SRC}/app.ts`]: "import { api } from '@rocketflare/kit-low/api'\nexport const app = api",
  'packages/kit-low/package.json': MANIFEST('kit-low', {
    '.': './src/index.ts',
    './api': './src/api.ts',
    './inner': './src/inner.ts',
  }),
  'packages/kit-low/src/index.ts': 'export const low = 1',
  'packages/kit-low/src/api.ts': "import { inner } from './inner'\nexport const api = inner",
  'packages/kit-low/src/inner.ts': 'export const inner = 1',
  'packages/kit-low/src/private.ts': 'export const hidden = 1',
  // The stub a published plugin still imports, as the codemod writes it.
  [`${SRC}/low/api.ts`]:
    "// Moved to @rocketflare/kit-low/api. Kept for published plugins.\nexport * from '@rocketflare/kit-low/api'\n",
  [`${SRC}/ai/spend/budget.ts`]: 'export const budget = 1',
  [`${SRC}/ai/chat/turn.ts`]: "import { budget } from '../spend/budget'\nexport const t = budget",
  [`${SRC}/high/index.ts`]:
    "import { inner } from '@rocketflare/kit-low/inner'\nexport const high = inner",
}

/** Every package moved. */
const ALL_MOVED = {
  ...Object.fromEntries(Object.entries(LOW_MOVED).filter(([f]) => !f.startsWith(`${SRC}/ai/`))),
  'packages/kit-ai/package.json': MANIFEST('kit-ai', { './chat/turn': './src/chat/turn.ts' }),
  'packages/kit-ai/src/spend/budget.ts': 'export const budget = 1',
  'packages/kit-ai/src/chat/turn.ts':
    "import { budget } from '../spend/budget'\nexport const t = budget",
  [`${SRC}/high/index.ts`]: undefined,
  'packages/kit-high/package.json': MANIFEST('kit-high', {}),
  'packages/kit-high/src/index.ts':
    "import { inner } from '@rocketflare/kit-low/inner'\nexport const high = inner",
} as Record<string, string | undefined>
const defined = (files: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(files).filter(([, t]) => t !== undefined)) as Record<
    string,
    string
  >

const options = (root: string, extra: Partial<AnalyseOptions> = {}): AnalyseOptions => ({
  map: compileMap({ packages: PACKAGES, shell: SHELL, repoRoot: root, roots: ROOTS }),
  domains: [],
  cfNames: new Set(),
  scope: [`${SRC}/`, 'packages/kit-low/', 'packages/kit-ai/', 'packages/kit-high/'],
  vendored: [],
  bindingNames: new Set(),
  pluginBindings: new Map(),
  entries: ENTRIES,
  internal: INTERNAL,
  roots: ROOTS,
  pluginMayImport: file => file === `${SRC}/low/api.ts`,
  pluginCrossings: [],
  ...extra,
})

const placed = (root: string) =>
  Object.fromEntries(
    analyse(root, options(root)).files.map(f => [
      f.file,
      [f.group, f.context, f.stub?.specifier].filter(Boolean).join(' '),
    ])
  )

describe('a package that has moved', () => {
  it('is moved only when its folder holds a package.json, read from the tree handed in', () => {
    const half = repo({ ...UNMOVED, 'packages/kit-high/src/x.ts': 'export const x = 1' })
    const low = repo(LOW_MOVED)
    expect(movedPackages(repo(UNMOVED), PACKAGES)).toEqual(new Set())
    // A folder without a manifest is half-made: its files are its own, its globs still claim.
    expect(movedPackages(half, PACKAGES)).toEqual(new Set())
    expect(movedPackages(low, PACKAGES)).toEqual(new Set(['kit-low']))
    expect(isMoved('kit-low', low)).toBe(true)
    expect(() => isMoved('kit-low', undefined as unknown as string)).toThrow(/repoRoot/)
    // No root, no reading: the compiled map moves nothing, whatever the process's own tree holds.
    const plain = compileMap({ packages: PACKAGES, shell: SHELL })
    expect(plain.some(g => g.moved)).toBe(false)
    expect(
      compileMap({ packages: PACKAGES, shell: SHELL, repoRoot: low }).filter(g => g.moved)
    ).toMatchObject([{ id: 'kit-low', include: [], exclude: [] }])
  })

  it('is read by the analysis from the root it is handed, with the real map by default', () => {
    // kit-cli moved in a fixture: a file left at its old path is refused there. Over this
    // checkout, where nothing has moved, the same path is kit-cli's.
    const root = repo({
      'packages/kit-cli/package.json': '{}',
      'packages/kit-cli/src/api.ts': 'export const api = 1',
      'apps/cli/src/commands/stray.ts': 'export const stray = 1',
    })
    const { map: _map, entries: _e, internal: _i, roots: _r, ...rest } = options(root)
    const result = analyse(root, { ...rest, scope: ['apps/cli/src/', 'packages/kit-cli/'] })
    expect(result.files.find(f => f.file === 'packages/kit-cli/src/api.ts')).toMatchObject({
      group: 'kit-cli',
    })
    expect(result.problems.filter(p => !p.file.endsWith('package.json'))).toEqual([
      {
        file: 'apps/cli/src/commands/stray.ts',
        error:
          'at an old path of kit-cli, which has moved: move it into the package or make it a stub',
        claims: ['kit-cli'],
      },
    ])
    // Its exports are held to the real lists, from the fixture's files.
    expect(result.problems.find(p => p.file === 'packages/kit-cli/package.json')).toMatchObject({
      error: expect.stringMatching(/^exports: packageEntries: kit-cli entry .* names no file$/),
    })
  })

  it('unmoved: every file by its globs, its context by today’s path', () => {
    const root = repo(UNMOVED)
    expect(placed(root)).toEqual({
      [`${SRC}/app.ts`]: 'shell',
      [`${SRC}/ai/chat/turn.ts`]: 'kit-ai chat',
      [`${SRC}/ai/spend/budget.ts`]: 'kit-ai spend',
      [`${SRC}/high/index.ts`]: 'kit-high',
      [`${SRC}/low/api.ts`]: 'kit-low',
      [`${SRC}/low/index.ts`]: 'kit-low',
      [`${SRC}/low/inner.ts`]: 'kit-low',
      [`${SRC}/low/private.ts`]: 'kit-low',
    })
    expect(analyse(root, options(root)).problems).toEqual([])
  })

  it('one moved: its folder is the claim, the old path holds a stub, the rest is unchanged', () => {
    const root = repo(LOW_MOVED)
    const result = analyse(root, options(root))
    expect(result.problems).toEqual([])
    expect(placed(root)).toEqual({
      [`${SRC}/app.ts`]: 'shell',
      [`${SRC}/ai/chat/turn.ts`]: 'kit-ai chat',
      [`${SRC}/ai/spend/budget.ts`]: 'kit-ai spend',
      [`${SRC}/high/index.ts`]: 'kit-high',
      [`${SRC}/low/api.ts`]: 'shell @rocketflare/kit-low/api',
      'packages/kit-low/package.json': 'kit-low',
      'packages/kit-low/src/api.ts': 'kit-low',
      'packages/kit-low/src/index.ts': 'kit-low',
      'packages/kit-low/src/inner.ts': 'kit-low',
      'packages/kit-low/src/private.ts': 'kit-low',
    })
    // kit-high reaching kit-low's kit-internal module by name is allowed, as it was by path.
    expect(result.violations).toEqual([])
    expect(result.internalViolations).toEqual([])
  })

  it('all moved: each package by its folder, kit-ai’s contexts relocated with it', () => {
    const root = repo(defined(ALL_MOVED))
    const result = analyse(root, options(root))
    expect(result.problems).toEqual([])
    expect(placed(root)).toEqual({
      [`${SRC}/app.ts`]: 'shell',
      [`${SRC}/low/api.ts`]: 'shell @rocketflare/kit-low/api',
      'packages/kit-ai/package.json': 'kit-ai',
      'packages/kit-ai/src/chat/turn.ts': 'kit-ai chat',
      'packages/kit-ai/src/spend/budget.ts': 'kit-ai spend',
      'packages/kit-high/package.json': 'kit-high',
      'packages/kit-high/src/index.ts': 'kit-high',
      'packages/kit-low/package.json': 'kit-low',
      'packages/kit-low/src/api.ts': 'kit-low',
      'packages/kit-low/src/index.ts': 'kit-low',
      'packages/kit-low/src/inner.ts': 'kit-low',
      'packages/kit-low/src/private.ts': 'kit-low',
    })
    // The context rule still bites inside the moved package.
    const late = repo({
      ...defined(ALL_MOVED),
      'packages/kit-ai/src/spend/late.ts': "import { t } from '../chat/turn'\nexport const l = t",
    })
    expect(analyse(late, options(late)).contextViolations.map(violationLine)).toEqual([
      'packages/kit-ai/src/spend/late.ts -> packages/kit-ai/src/chat/turn.ts [context: kit-ai spend -> chat]',
    ])
  })

  it('gives a file under a moved package’s folder to that package, whatever another glob says', () => {
    const map = compileMap({ packages: PACKAGES, shell: SHELL, moved: new Set(['kit-low']) })
    expect(classifyFile('packages/kit-low/src/shared/util.ts', { map, domains: [] })).toMatchObject(
      { group: 'kit-low', kind: 'package' }
    )
    // Unmoved, the same: the folder is the claim, never a second one.
    const unmoved = compileMap({ packages: PACKAGES, shell: SHELL })
    expect(
      classifyFile('packages/kit-low/src/shared/util.ts', { map: unmoved, domains: [] })
    ).toMatchObject({ group: 'kit-low', kind: 'package' })
  })

  it('reads its entries from its folder under the same subpaths, so ledger keys do not move', () => {
    const before = packageEntries('kit-low', { repoRoot: repo(UNMOVED), ...LISTS })
    const after = packageEntries('kit-low', { repoRoot: repo(LOW_MOVED), ...LISTS })
    expect(before).toEqual([
      { subpath: '.', tier: 'public', file: `${SRC}/low/index.ts` },
      { subpath: './api', tier: 'public', file: `${SRC}/low/api.ts` },
      { subpath: './inner', tier: 'kit-internal', file: `${SRC}/low/inner.ts` },
    ])
    expect(after).toEqual(before.map(e => ({ ...e, file: movedPathOf('kit-low', e.file, ROOTS) })))
    // The stub left at the old path is never the module.
    expect(after.map(e => e.file)).not.toContain(`${SRC}/low/api.ts`)
    // A moved package without its file stops the reader, as an unmoved one does.
    const gone = repo({ ...LOW_MOVED, 'packages/kit-low/src/inner.ts': '' })
    rmSync(path.join(gone, 'packages/kit-low/src/inner.ts'))
    expect(() => packageEntries('kit-low', { repoRoot: gone, ...LISTS })).toThrow(
      /kit-low entry inner names no file/
    )
  })

  it('holds its exports equal to its lists, reported as a problem of the package', () => {
    const root = repo(LOW_MOVED)
    expect(expectedExports('kit-low', { repoRoot: root, ...LISTS })).toEqual({
      '.': './src/index.ts',
      './api': './src/api.ts',
      './inner': './src/inner.ts',
    })
    expect(exportsDrift('kit-low', { repoRoot: root, ...LISTS })).toEqual([])
    // Not moved: nothing to compare.
    expect(exportsDrift('kit-low', { repoRoot: repo(UNMOVED), ...LISTS })).toEqual([])
    const drifted = repo({
      ...LOW_MOVED,
      'packages/kit-low/package.json': MANIFEST('kit-low', {
        '.': './src/index.ts',
        './api': './src/private.ts',
        './private': './src/private.ts',
      }),
    })
    expect(exportsDrift('kit-low', { repoRoot: drifted, ...LISTS })).toEqual([
      './api → ./src/private.ts, expected ./src/api.ts',
      'missing ./inner',
      'unlisted ./private',
    ])
    expect(analyse(drifted, options(drifted)).problems).toEqual([
      {
        file: 'packages/kit-low/package.json',
        error: 'exports: ./api → ./src/private.ts, expected ./src/api.ts',
        claims: [],
      },
      { file: 'packages/kit-low/package.json', error: 'exports: missing ./inner', claims: [] },
      { file: 'packages/kit-low/package.json', error: 'exports: unlisted ./private', claims: [] },
    ])
    // A conditional target is read too; an extra key the package owns is expected.
    const ui = repo({
      'packages/kit-ui/package.json': MANIFEST('kit-ui', {
        './hooks/useX': { types: './src/hooks/useX.ts', default: './src/hooks/useX.ts' },
        './styles.css': './src/styles/kit.css',
      } as unknown as Record<string, string>),
      'packages/kit-ui/src/hooks/useX.ts': 'export const useX = 1',
    })
    const uiLists = {
      packages: [{ id: 'kit-ui', files: [] }],
      entries: { 'kit-ui': ['hooks/useX'] },
      internal: {},
      roots: {},
    }
    expect(exportsDrift('kit-ui', { repoRoot: ui, ...uiLists })).toEqual([])
    expect(exportsDrift('kit-ui', { repoRoot: ui, ...uiLists, extra: {} })).toEqual([
      'unlisted ./styles.css',
    ])
  })
})

describe('a stub at an old path', () => {
  it('is a stub by one rule: only re-exports, one `export *`, one kit package specifier', () => {
    const yes = [
      "export * from '@rocketflare/kit-low/api'",
      "// Moved.\nexport * from '@rocketflare/kit-low/api'\nexport { default } from '@rocketflare/kit-low/api'\n",
      "/** @deprecated */\nexport type * from '@rocketflare/kit-low'",
    ]
    expect(yes.map(t => stubTarget('x.ts', t))).toEqual([
      { specifier: '@rocketflare/kit-low/api', package: 'kit-low', subpath: './api' },
      { specifier: '@rocketflare/kit-low/api', package: 'kit-low', subpath: './api' },
      { specifier: '@rocketflare/kit-low', package: 'kit-low', subpath: '.' },
    ])
    const no = [
      '',
      '// only a comment',
      "export { api } from '@rocketflare/kit-low/api'",
      "export * as low from '@rocketflare/kit-low/api'",
      "export * from '@rocketflare/kit-low/api'\nexport const extra = 1",
      "export * from '@rocketflare/kit-low/api'\nexport * from '@rocketflare/kit-low/inner'",
      "import '@rocketflare/kit-low/api'\nexport * from '@rocketflare/kit-low/api'",
      "export * from './api'",
      "export * from '@rocketflare/shared/api'",
      "export * from '@rocketflare/plugin-orders'",
      'export * from',
    ]
    expect(no.map(t => stubTarget('x.ts', t))).toEqual(no.map(() => null))
    expect(stubTarget('x.css', "export * from '@rocketflare/kit-low/api'")).toBeNull()
  })

  it('is shell: never a package file, never an entry, never a crossing, never an importer', () => {
    const root = repo(LOW_MOVED)
    const result = analyse(root, options(root))
    expect(result.files.find(f => f.file === `${SRC}/low/api.ts`)).toMatchObject({
      group: 'shell',
      kind: 'shell',
      stub: { package: 'kit-low', subpath: './api' },
    })
    expect(result.files.filter(f => f.group === 'kit-low').map(f => f.file)).not.toContain(
      `${SRC}/low/api.ts`
    )
    expect(result.violations).toEqual([])
    expect(result.internalViolations).toEqual([])
    // The package's importers from the shell are the app file alone, not the stub.
    const low = entriesReport(result, LISTS).find(r => r.package === 'kit-low')
    expect(low).toMatchObject({ modules: 4, public: 2, 'kit-internal': 1, private: 1 })
    expect(low?.importers).toEqual({ shell: 1, domain: 0, plugin: 0, package: 1 })
  })

  it('is the declared entry it replaces for a plugin, and never a kit package’s import', () => {
    const root = repo({
      ...LOW_MOVED,
      // A published plugin keeps its old import, through the stub.
      [`${SRC}/plugins/orders/server.ts`]:
        "import { api } from '@/low/api'\nexport const orders = api",
      // A kit package never imports a stub.
      'packages/kit-low/src/back.ts': "import { api } from '@/low/api'\nexport const b = api",
    })
    const result = analyse(root, options(root, { vendored: ['orders'] }))
    expect(result.problems).toEqual([])
    expect(result.violations.map(violationLine)).toEqual([])
    // In the matrix, the plugin imports kit-low, legally; the stub itself imports nothing.
    const { groups, cells } = buildMatrix(result, PACKAGES)
    const cell = (from: string, to: string) => cells[groups.indexOf(from)][groups.indexOf(to)]
    expect(cell('plugin:orders', 'kit-low')).toEqual({ count: 1, typeOnly: 0, illegal: false })
    expect(cell('plugin:orders', 'shell').count).toBe(0)
    expect(cell('shell', 'kit-low').count).toBe(1)
    // The plugin still counts as kit-low's importer, through the stub.
    expect(entriesReport(result, LISTS).find(r => r.package === 'kit-low')?.importers.plugin).toBe(
      1
    )
    // The kit file reaching the app's alias is an escape, the stronger refusal.
    expect(result.escapes.map(e => `${e.file} ${e.specifier}`)).toEqual([
      'packages/kit-low/src/back.ts @/low/api',
    ])
    const other = repo({
      ...defined(ALL_MOVED),
      [`${SRC}/plugins/orders/server.ts`]:
        "import { budget } from '@/low/api'\nexport const orders = budget",
    })
    const blocked = analyse(
      other,
      options(other, { vendored: ['orders'], pluginMayImport: () => false })
    )
    expect(blocked.violations.map(violationLine)).toEqual([
      `${SRC}/plugins/orders/server.ts -> ${SRC}/low/api.ts [shell: plugin:orders -> shell]`,
    ])
  })

  it('is refused for a kit-internal or private module, for the wrong module, and a stray file is refused', () => {
    const at = (file: string, text: string) => {
      const root = repo({ ...LOW_MOVED, [file]: text })
      return analyse(root, options(root)).problems.filter(p => p.file === file)
    }
    expect(at(`${SRC}/low/inner.ts`, "export * from '@rocketflare/kit-low/inner'")).toEqual([
      {
        file: `${SRC}/low/inner.ts`,
        error:
          'a stub for a kit-internal module (@rocketflare/kit-low/inner): only a public module keeps a stub',
        claims: ['kit-low'],
      },
    ])
    expect(at(`${SRC}/low/private.ts`, "export * from '@rocketflare/kit-low/private'")).toEqual([
      expect.objectContaining({ error: expect.stringMatching(/stub for a private module/) }),
    ])
    expect(at(`${SRC}/low/index.ts`, "export * from '@rocketflare/kit-low/api'")).toEqual([
      expect.objectContaining({
        error: 'a stub naming @rocketflare/kit-low/api, but the module that moved from here is .',
      }),
    ])
    expect(at(`${SRC}/low/other.ts`, "export * from '@rocketflare/kit-ai/chat/turn'")).toEqual([
      expect.objectContaining({
        error: 'a stub at an old path of kit-low that names @rocketflare/kit-ai/chat/turn',
      }),
    ])
    expect(at(`${SRC}/low/new.ts`, 'export const n = 1')).toEqual([
      {
        file: `${SRC}/low/new.ts`,
        error:
          'at an old path of kit-low, which has moved: move it into the package or make it a stub',
        claims: ['kit-low'],
      },
    ])
    // Without a reader the classifier cannot tell a stub: it refuses rather than guess.
    const map = compileMap({ packages: PACKAGES, shell: SHELL, moved: new Set(['kit-low']) })
    expect(classifyFile(`${SRC}/low/api.ts`, { map, domains: [] })).toMatchObject({
      error: expect.stringMatching(/old path of kit-low/),
    })
  })
})

// ---------------------------------------------------------------- the real map

/** The nine packages Phase B1 moves. */
const NINE = [
  'kit-contracts',
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-ui',
  'kit-sdk',
  'kit-cli',
]

describe('the real map with the nine packages moved', () => {
  it('lists the nine', () => {
    expect(NINE.every(id => KIT_PACKAGES.some(p => p.id === id))).toBe(true)
  })

  it('places every file of the nine at its moved path in the same package, context and subpath', () => {
    const before = compileMap()
    const after = compileMap({ moved: new Set(NINE) })
    const files = scopeFiles(REPO_ROOT, SCOPE)
    let checked = 0
    for (const file of files) {
      const was = classifyFile(file, { map: before, domains: [] })
      if ('error' in was || !NINE.includes(was.group)) continue
      const moved = movedPathOf(was.group, file)
      expect(moved, file).not.toBeNull()
      const now = classifyFile(moved as string, { map: after, domains: [] })
      expect(now, file).toEqual(was)
      expect(subpathOf(was.group, moved as string), file).toBe(subpathOf(was.group, file))
      checked++
    }
    expect(checked).toBeGreaterThan(600)
  })

  it('reads every entry of the nine from the moved tree under the same subpath and tier', () => {
    // A fixture tree holding each listed module at its moved path, and a manifest per package.
    const rows = new Map(NINE.map(id => [id, packageEntries(id, { repoRoot: REPO_ROOT })]))
    const tree: Record<string, string> = {}
    for (const [id, list] of rows) {
      tree[`packages/${id}/package.json`] = '{}'
      for (const e of list) tree[movedPathOf(id, e.file) as string] = ''
    }
    const root = repo(tree)
    expect(movedPackages(root)).toEqual(new Set(NINE))
    for (const [id, list] of rows) {
      expect(packageEntries(id, { repoRoot: root }), id).toEqual(
        list.map(e => ({ ...e, file: movedPathOf(id, e.file) }))
      )
    }
    // Each moved package's exports, as the codemod writes them, agree with the lists.
    for (const id of NINE) {
      const want = expectedExports(id, { repoRoot: root })
      writeFileSync(path.join(root, `packages/${id}/package.json`), MANIFEST(id, want))
      expect(exportsDrift(id, { repoRoot: root }), id).toEqual([])
    }
  })
})
