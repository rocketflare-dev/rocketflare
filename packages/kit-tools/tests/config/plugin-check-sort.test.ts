/**
 * `pnpm plugin check` over the manifest's engine / scaffold sort (`sortProblems` in
 * `packages/kit-tools/src/plugins/plugin-sort.mjs`), on a fixture plugin. The TYPES of the two keys fail like any
 * manifest field; everything they claim only WARNS, so this pins what each check sees and what it
 * leaves alone. Kit tooling, so kit-only.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { pluginManifestProblems } from '../../src/plugins/internal/plugin-lib.mjs'
import {
  classify,
  isTestSupport,
  requestedPaths,
  SORT_KINDS,
  scaffoldHashes,
  sortManifestProblems,
  sortProblems,
  withScaffoldHashes,
} from '../../src/plugins/plugin-sort.mjs'

const P = 'apps/web/src/plugins/gamma'
const S = 'packages/shared/src/plugins/gamma'
const ANCHOR = `${P}/plugin.json`

const sorted = (over: Record<string, unknown> = {}) => ({
  id: 'gamma',
  paths: [`${P}/**`, `${S}/**`],
  scaffold: {
    files: [`${P}/api/**`, `${P}/ui/pages/**`, `${P}/ui/routes.ts`],
    tests: [`${P}/tests/api/routes/**`],
    mounts: { server: `${P}/api/mount.ts`, ui: `${P}/ui/routes.ts` },
  },
  entries: { server: `${P}/public.ts`, ui: `${P}/ui/public.ts`, contracts: `${S}/index.ts` },
  ...over,
})

/** A plugin whose sort holds: every edge crosses at a mount or an entry. */
const tree = (): Record<string, string> => ({
  [`${P}/index.ts`]: `import { gammaRouter } from './api/mount'\nexport const gammaServer = { mounts: [['/api/gamma', gammaRouter]] }\n`,
  [`${P}/public.ts`]: `export { listGammaNotesAs } from './services/notes'\n`,
  [`${P}/services/notes.ts`]: `import type { RequestCtx } from '@/plugins/api'\nexport async function listGammaNotesAs(ctx: RequestCtx) { ctx.guard('read', 'GammaNote'); return [] }\n`,
  [`${P}/api/mount.ts`]: `export { gammaRouter } from './routes'\n`,
  [`${P}/api/routes.ts`]: `import { createRouter, requestCtx } from '@/plugins/api'\nimport { listGammaNotesAs } from '../public'\nexport const gammaRouter = createRouter()\ngammaRouter.get('/notes', async c => c.json(await listGammaNotesAs(requestCtx(c))))\n`,
  [`${P}/ui/index.ts`]: `import { gammaRoutes } from './routes'\nexport const gammaUi = { routes: gammaRoutes }\n`,
  [`${P}/ui/routes.ts`]: `import { lazy } from 'react'\nconst Page = lazy(() => import('./pages/GammaPage'))\nexport const gammaRoutes = [{ path: '/gamma', Component: Page }]\n`,
  [`${P}/ui/hooks/useGamma.ts`]: `export function useGamma() { return [] }\n`,
  [`${P}/ui/public.ts`]: `export { useGamma } from './hooks/useGamma'\n`,
  [`${P}/ui/pages/GammaPage.tsx`]: `import { useGamma } from '../public'\nexport default function GammaPage() { return useGamma().length }\n`,
  [`${S}/index.ts`]: `export const GAMMA = 'gamma'\n`,
  [`${P}/tests/api/routes/notes.test.ts`]: `import { request } from '@testkit/integration'\nimport { GAMMA } from '@rocketflare/shared/plugins/gamma/index'\nit('lists', async () => { await request('/api/gamma/notes'); GAMMA })\n`,
  [`${P}/tests/api/notes.test.ts`]: `import { request } from '@testkit/integration'\nimport { listGammaNotesAs } from '../../services/notes'\nit('lists', async () => { await request('/api/tenants'); listGammaNotesAs })\n`,
  [`${P}/plugin.json`]: '',
})

const sources = (files: Record<string, string>) =>
  Object.entries(files).map(([file, text]) => ({ file, text }))
const checkAll = (manifest: unknown, files = tree()) =>
  sortProblems('gamma', manifest, sources(files), { anchor: ANCHOR })
/**
 * The fixture is the shape before the assembly (its engine imports `mounts`), which always carries
 * one `no-assembly` warning; the cases below are about the other checks, so it is left out here
 * and pinned on its own.
 */
const check = (manifest: unknown, files = tree()) =>
  checkAll(manifest, files).filter(p => p.kind !== 'no-assembly')

describe('plugin check — the engine / scaffold sort', () => {
  it('names its checks in report order', () => {
    expect(SORT_KINDS).toEqual([
      'unsorted',
      'manifest-key',
      'scaffold-outside-paths',
      'scaffold-unmatched',
      'mount',
      'assembly',
      'no-assembly',
      'engine-imports-scaffold',
      'scaffold-imports-engine',
      'test-sort',
      'entry',
    ])
  })

  it('warns ONCE on a manifest that does not sort, on the manifest, never per file', () => {
    const problems = check({ id: 'gamma', paths: [`${P}/**`] })
    expect(problems).toEqual([
      expect.objectContaining({ kind: 'unsorted', file: ANCHOR, line: null }),
    ])
  })

  it('warns once on a plugin whose engine imports its mounts, naming the assembly to create', () => {
    // The shape every published plugin has at its current major: it loads as before, and this one
    // warning is the only finding.
    expect(check(sorted())).toEqual([])
    expect(checkAll(sorted())).toEqual([
      expect.objectContaining({
        kind: 'no-assembly',
        file: ANCHOR,
        problem: expect.stringContaining(`${P}/api/mount.ts, ${P}/ui/routes.ts`),
        fix: expect.stringContaining(`create ${P}/server.ts and ${P}/ui.ts`),
      }),
    ])
  })

  it('sorts every file under paths as engine unless the scaffold claims it', () => {
    const sort = classify(sorted(), Object.keys(tree()))
    expect(sort.get(`${P}/services/notes.ts`)).toBe('engine')
    expect(sort.get(`${P}/index.ts`)).toBe('engine')
    expect(sort.get(`${P}/api/routes.ts`)).toBe('scaffold')
    expect(sort.get(`${P}/ui/routes.ts`)).toBe('scaffold')
    expect(sort.get(`${P}/tests/api/routes/notes.test.ts`)).toBe('scaffold')
    expect(sort.get(`${P}/tests/api/notes.test.ts`)).toBe('engine')
  })

  it('accepts a manifest without the keys, and fails one whose keys are the wrong type', () => {
    expect(sortManifestProblems({ id: 'gamma' })).toEqual([])
    expect(sortManifestProblems(sorted())).toEqual([])
    const fields = sortManifestProblems({
      scaffold: {
        files: 'api/**',
        tests: [1],
        assembly: { server: 3 },
        mounts: { server: 2 },
        hashes: { a: 'xyz' },
      },
      entries: ['public.ts'],
    }).map(p => p.field)
    expect(fields).toEqual([
      'scaffold.files',
      'scaffold.tests',
      'scaffold.assembly',
      'scaffold.mounts',
      'scaffold.hashes',
      'entries',
    ])
    // The same problems reach the one list `plugin add` and `plugin check` fail on.
    expect(
      pluginManifestProblems({ ...sorted(), scaffold: [] }).map((p: { field: string }) => p.field)
    ).toContain('scaffold')
  })

  it('warns on a key inside scaffold, mounts or entries it does not read', () => {
    const m = sorted({
      scaffold: {
        ...sorted().scaffold,
        pages: [],
        mounts: { ...sorted().scaffold.mounts, cli: 'x' },
      },
      entries: { ...sorted().entries, tests: 'x' },
    })
    expect(check(m).map(p => [p.kind, p.problem.split(',')[0]])).toEqual([
      ['manifest-key', 'declares scaffold.pages'],
      ['manifest-key', 'declares entries.tests'],
      ['manifest-key', 'declares scaffold.mounts.cli'],
    ])
  })

  it('warns on a scaffold glob outside paths, and on one that matches nothing', () => {
    const m = sorted({
      scaffold: {
        ...sorted().scaffold,
        files: [...sorted().scaffold.files, 'apps/cli/src/plugins/gamma/**', `${P}/api/gone/**`],
      },
    })
    expect(check(m).map(p => [p.kind, p.file])).toEqual([
      ['scaffold-outside-paths', 'apps/cli/src/plugins/gamma/**'],
      ['scaffold-unmatched', `${P}/api/gone/**`],
    ])
  })

  it('warns on a mount that is missing, or sorted engine', () => {
    const m = sorted({
      scaffold: {
        ...sorted().scaffold,
        mounts: { server: `${P}/api/mount-gone.ts`, ui: `${P}/ui/index.ts` },
      },
    })
    const problems = check(m).filter(p => p.kind === 'mount')
    expect(problems.map(p => p.file)).toEqual([`${P}/api/mount-gone.ts`, `${P}/ui/index.ts`])
    expect(problems[1]?.problem).toMatch(/sorted engine/)
  })

  it('warns on an engine file that imports the scaffold past the mounts', () => {
    const files = tree()
    files[`${P}/jobs/ping.ts`] =
      `import { gammaRouter } from '../api/routes'\nexport const x = gammaRouter\n`
    expect(check(sorted(), files)).toEqual([
      expect.objectContaining({
        kind: 'engine-imports-scaffold',
        file: `${P}/jobs/ping.ts`,
        line: 1,
      }),
    ])
  })

  it('warns on a scaffold file that imports the engine past the entries, by alias or relatively', () => {
    const files = tree()
    files[`${P}/api/routes.ts`] =
      `import { listGammaNotesAs } from '@/plugins/gamma/services/notes'\nexport const r = listGammaNotesAs\n`
    files[`${P}/ui/pages/GammaPage.tsx`] =
      `import { useGamma } from '../hooks/useGamma'\nexport default function GammaPage() { return useGamma().length }\n`
    expect(check(sorted(), files).map(p => [p.kind, p.file])).toEqual([
      ['scaffold-imports-engine', `${P}/api/routes.ts`],
      ['scaffold-imports-engine', `${P}/ui/pages/GammaPage.tsx`],
    ])
  })

  it('warns on a test sorted where it will not run', () => {
    const files = tree()
    // A scaffold test that drives no route and imports no scaffold file.
    files[`${P}/tests/api/routes/notes.test.ts`] =
      `import { GAMMA } from '@rocketflare/shared/plugins/gamma/index'\nit('x', () => GAMMA)\n`
    // Engine tests that drive the plugin's own mount, or import the scaffold.
    files[`${P}/tests/api/drives.test.ts`] =
      "const BASE = '/api/gamma'\nit('x', () => request(BASE))\n"
    files[`${P}/tests/api/hooks.test.ts`] =
      "const HOOKS = `/api/hooks/gamma/sso`\nit('x', () => request(HOOKS))\n"
    files[`${P}/tests/api/imports.test.ts`] =
      "import { gammaRouter } from '../../api/routes'\nit('x', () => gammaRouter)\n"
    // A scaffold test reaching the engine past the entries.
    files[`${P}/tests/api/routes/deep.test.ts`] =
      "import { listGammaNotesAs } from '../../../services/notes'\nit('x', async () => { listGammaNotesAs; await request('/api/gamma') })\n"
    expect(check(sorted(), files).map(p => [p.kind, p.file])).toEqual([
      ['test-sort', `${P}/tests/api/routes/notes.test.ts`],
      ['test-sort', `${P}/tests/api/drives.test.ts`],
      ['test-sort', `${P}/tests/api/hooks.test.ts`],
      ['test-sort', `${P}/tests/api/imports.test.ts`],
      ['scaffold-imports-engine', `${P}/tests/api/routes/deep.test.ts`],
    ])
  })

  it('leaves alone an engine test that drives a KIT route, or another plugin whose id starts the same', () => {
    const files = tree()
    files[`${P}/tests/api/kit.test.ts`] = "it('x', () => ['/api/tenants', '/api/gamma-ray/x'])\n"
    expect(check(sorted(), files)).toEqual([])
  })

  it('warns on an entry that is missing, sorted scaffold, or re-exports the scaffold', () => {
    const files = tree()
    files[`${P}/public.ts`] = `export { gammaRouter } from './api/routes'\n`
    const m = sorted({
      entries: { server: `${P}/public.ts`, ui: `${P}/ui/routes.ts`, cli: `${P}/cli.ts` },
    })
    const entries = check(m, files).filter(p => p.kind === 'entry')
    expect(entries.map(p => [p.file, p.problem.split(',')[1]?.trim()])).toEqual([
      [`${P}/public.ts`, 'and imports the scaffold: ./api/routes'],
      [`${P}/ui/routes.ts`, 'and is sorted scaffold'],
      [`${P}/cli.ts`, 'and does not exist'],
    ])
  })

  it('hashes every scaffold file and nothing else, and keeps the manifest key order', () => {
    const files = tree()
    const hashes = scaffoldHashes(sorted(), Object.keys(files), f => files[f] ?? '')
    expect(Object.keys(hashes ?? {})).toEqual([
      `${P}/api/mount.ts`,
      `${P}/api/routes.ts`,
      `${P}/tests/api/routes/notes.test.ts`,
      `${P}/ui/pages/GammaPage.tsx`,
      `${P}/ui/routes.ts`,
    ])
    expect(hashes?.[`${P}/api/mount.ts`]).toBe(
      createHash('sha256')
        .update(files[`${P}/api/mount.ts`] ?? '')
        .digest('hex')
    )
    expect(scaffoldHashes({ id: 'gamma' }, Object.keys(files), () => '')).toBeNull()

    const written = withScaffoldHashes(sorted(), hashes)
    expect(Object.keys(written)).toEqual(Object.keys(sorted()))
    expect(Object.keys(written.scaffold)).toEqual(['files', 'tests', 'mounts', 'hashes'])
    expect(sortManifestProblems(written)).toEqual([])
  })
})

describe('plugin check — a test drives a route when it REQUESTS the path', () => {
  const HEAD = "import { request } from '@testkit/integration'\n"
  // Fixture source: `#{x}` stands for a template placeholder, swapped in by `src`.
  const src = (text: string) => text.replaceAll('#{', '$' + '{')
  // Each an engine test (under `tests/api/`, outside `scaffold.tests`) in one route-driving style
  // the kit's and the published plugins' tests use: every one must still be caught.
  const driving: Record<string, string> = {
    literal: "it('x', async () => { await request('/api/gamma/notes') })\n",
    'multi-line':
      "it('x', async () => {\n  await request(\n    '/api/gamma/notes',\n    { method: 'POST' }\n  )\n})\n",
    'BASE constant': "const BASE = '/api/gamma'\nit('x', () => request(`#{BASE}/notes`))\n",
    'template after the id':
      "const get = (path: string) => request(`/api/gamma#{path}`)\nit('x', () => get('/notes'))\n",
    'new URL': "it('x', () => app.request(new URL('/api/hooks/gamma/cb', 'http://x')))\n",
    'origin first': "it('x', () => fetch(`#{env.APP_URL}/api/hooks/gamma/cb?state=1`))\n",
    concatenation:
      "const call = (p: string) => request('/api/gamma' + p)\nit('x', () => call('/a'))\n",
    'for … of':
      "it('x', async () => {\n  for (const [m, p] of [['GET', '/api/gamma/a']]) await request(p, { method: m })\n})\n",
    'object constant':
      "const ROUTES = { list: '/api/gamma/notes' }\nit('x', () => request(ROUTES.list))\n",
    'absolute URL': "it('x', () => SELF.fetch('https://example.test/api/gamma'))\n",
  }
  // The path as DATA: none of these requests a route.
  const data: Record<string, string> = {
    'an assertion about the declaration':
      "import { gammaServer } from '../../index'\nit('x', () => expect(gammaServer.publicMounts[0][0]).toBe('/api/hooks/gamma/x'))\n",
    'test titles': "describe('GET /api/gamma/notes', () => { it('/api/gamma', () => 1) })\n",
    'a comment': "// drives `/api/gamma` elsewhere\nit('x', () => 1)\n",
    'a redirect assertion': "it('x', () => expect(loc).toBe(`#{origin}/api/hooks/gamma/cb`))\n",
    'a list assertion': "it('x', () => expect(paths).toEqual(['/api/gamma']))\n",
    'a constant never requested':
      "const BASE = '/api/gamma'\nit('x', () => expect(BASE).toMatch(/gamma/))\n",
    'a string method': "it('x', () => '/api/gamma/x'.startsWith(prefix))\n",
  }

  const engineTest = (body: string) => {
    const files = tree()
    files[`${P}/tests/api/style.test.ts`] = src(HEAD + body)
    return check(sorted(), files).filter(p => p.kind === 'test-sort')
  }

  it.each(Object.entries(driving))('catches an engine test that requests it: %s', (_, body) => {
    expect(engineTest(body)).toEqual([
      expect.objectContaining({ file: `${P}/tests/api/style.test.ts` }),
    ])
  })

  it.each(Object.entries(data))('leaves alone the path as data: %s', (_, body) => {
    expect(engineTest(body)).toEqual([])
  })

  it('names the requested path and its line', () => {
    expect(
      requestedPaths(
        src(
          "const BASE = '/api/gamma'\nit('x', async () => {\n  await request(`#{BASE}/notes?x=1`)\n})\n"
        )
      )
    ).toEqual([{ path: '/api/gamma/notes?x=1', line: 3 }])
    expect(requestedPaths('not ( valid')).toEqual([])
  })

  it('sorts a UI test by what it renders, never by the paths its fetch stub names', () => {
    const files = tree()
    // An engine component's test stubbing the route its engine hook calls: engine, no warning.
    files[`${P}/tests/ui/palette.test.tsx`] =
      "import { useGamma } from '../../ui/hooks/useGamma'\nit('x', () => { stubFetch({ '/api/gamma': [] }); mockFetch('/api/gamma/notes'); useGamma() })\n"
    // A scaffold UI test that renders the page: scaffold, no warning.
    files[`${P}/tests/ui/routes/page.test.tsx`] =
      "import GammaPage from '../../../ui/pages/GammaPage'\nit('x', () => GammaPage)\n"
    // A scaffold UI test that renders nothing of the scaffold, only stubs the route: warned.
    files[`${P}/tests/ui/routes/stub.test.tsx`] = "it('x', () => mockFetch('/api/gamma/notes'))\n"
    // An engine UI test that renders the page: warned.
    files[`${P}/tests/ui/page.test.tsx`] =
      "import GammaPage from '../../ui/pages/GammaPage'\nit('x', () => GammaPage)\n"
    const m = sorted({
      scaffold: {
        ...sorted().scaffold,
        tests: [...sorted().scaffold.tests, `${P}/tests/ui/routes/**`],
      },
    })
    expect(
      check(m, files)
        .filter(p => p.kind === 'test-sort')
        .map(p => p.file)
    ).toEqual([`${P}/tests/ui/routes/stub.test.tsx`, `${P}/tests/ui/page.test.tsx`])
  })
})

describe('plugin check — a route is scaffold when its ROUTER file is', () => {
  const HEAD = "import { request } from '@testkit/integration'\n"
  // An engine query surface the engine's index mounts itself (under an `apiPrefixes` entry and
  // under the plugin's own prefix), beside the scaffold routes it mounts through `api/mount.ts`.
  const withEngineRouters = () => {
    const files = tree()
    files[`${P}/index.ts`] = [
      "import { gammaRouter } from './api/mount'",
      "import { cubeRouter, queryRouter } from './query/router'",
      'export const gammaServer = {',
      '  mounts: [',
      "    ['/api/gamma', gammaRouter],",
      "    ['/api/gamma/query', queryRouter],",
      "    ['/cube-api', cubeRouter],",
      '  ],',
      '}',
      '',
    ].join('\n')
    files[`${P}/query/router.ts`] = 'export const cubeRouter = {}\nexport const queryRouter = {}\n'
    return files
  }
  const m = () => sorted({ apiPrefixes: ['/cube-api', '/gamma-pages'] })
  const engineTest = (files: Record<string, string>, body: string) => {
    files[`${P}/tests/api/style.test.ts`] = HEAD + body
    return check(m(), files)
      .filter(p => p.kind === 'test-sort')
      .map(p => p.problem)
  }

  it('leaves alone an engine test requesting an apiPrefixes route whose router is engine', () => {
    expect(
      engineTest(withEngineRouters(), "it('x', () => request('/cube-api/v1/load'))\n")
    ).toEqual([])
  })

  it('takes the longest mount: an engine router under the plugin’s own prefix is engine', () => {
    const files = withEngineRouters()
    expect(engineTest(files, "it('x', () => request('/api/gamma/query/run'))\n")).toEqual([])
    expect(engineTest(files, "it('x', () => request('/api/gamma/notes'))\n")).toEqual([
      expect.stringContaining('requests one of the plugin’s scaffold routes (/api/gamma/notes)'),
    ])
  })

  it('catches an engine test requesting an apiPrefixes route whose router is scaffold', () => {
    const files = withEngineRouters()
    files[`${P}/index.ts`] = files[`${P}/index.ts`]?.replace(
      "import { cubeRouter, queryRouter } from './query/router'",
      "import { gammaRouter as cubeRouter, gammaRouter as queryRouter } from './api/mount'"
    ) as string
    expect(engineTest(files, "it('x', () => request('/cube-api/v1/load'))\n")).toHaveLength(1)
  })

  it('takes an apiPrefixes entry no declaration mounts as scaffold, by default', () => {
    expect(
      engineTest(withEngineRouters(), "it('x', () => request('/gamma-pages/home'))\n")
    ).toHaveLength(1)
  })

  it('warns on a scaffold test that only requests an engine route', () => {
    const files = withEngineRouters()
    files[`${P}/tests/api/routes/notes.test.ts`] =
      `${HEAD}it('x', () => request('/cube-api/v1/load'))\n`
    expect(
      check(m(), files)
        .filter(p => p.kind === 'test-sort')
        .map(p => p.file)
    ).toEqual([`${P}/tests/api/routes/notes.test.ts`])
  })
})

describe('plugin check — an entry may be a list of files', () => {
  // A heavy UI engine (a charting library with CSS and module-init) behind its own door, so the
  // light page never loads it: two UI entries, each page importing through one.
  const withTwoUiEntries = () => {
    const files = tree()
    files[`${P}/ui/charts/Chart.tsx`] =
      "import 'chart-lib/styles.css'\nexport function Chart() { return null }\n"
    files[`${P}/ui/charts.ts`] = "export { Chart } from './charts/Chart'\n"
    files[`${P}/ui/pages/ChartsPage.tsx`] =
      "import { Chart } from '../charts'\nexport default function ChartsPage() { return Chart() }\n"
    return files
  }
  const twoUi = (ui: unknown) => sorted({ entries: { ...sorted().entries, ui } })

  it('accepts a string or a non-empty list of files, and fails anything else', () => {
    expect(sortManifestProblems(twoUi([`${P}/ui/public.ts`, `${P}/ui/charts.ts`]))).toEqual([])
    expect(sortManifestProblems(twoUi(`${P}/ui/public.ts`))).toEqual([])
    for (const bad of [[], [1], [''], 7]) {
      expect(sortManifestProblems(twoUi(bad)).map(p => p.field)).toEqual(['entries'])
    }
  })

  it('lets a scaffold file import the engine through any listed entry', () => {
    const files = withTwoUiEntries()
    expect(check(twoUi([`${P}/ui/public.ts`, `${P}/ui/charts.ts`]), files)).toEqual([])
    // With one entry, the heavy page imports past it.
    expect(check(sorted(), files).map(p => [p.kind, p.file])).toEqual([
      ['scaffold-imports-engine', `${P}/ui/pages/ChartsPage.tsx`],
    ])
  })

  it('checks each listed entry as it checks one', () => {
    const files = withTwoUiEntries()
    const problems = check(
      twoUi([`${P}/ui/charts.ts`, `${P}/ui/gone.ts`, `${P}/ui/routes.ts`]),
      files
    )
    expect(problems.filter(p => p.kind === 'entry').map(p => p.file)).toEqual([
      `${P}/ui/gone.ts`,
      `${P}/ui/routes.ts`,
    ])
  })
})

describe('plugin check — a mount prefix may be a constant', () => {
  const HEAD = "import { request } from '@testkit/integration'\n"
  // An engine query router the engine's index mounts under the plugin's own prefix: a test
  // requesting it is an engine test ONLY if the prefix is read, since `/api/gamma` is scaffold by
  // default. Each case writes the prefix another way: `head` lines go above the declaration.
  const withPrefix = (head: string, prefixExpr: string, more: Record<string, string> = {}) => {
    const files = { ...tree(), ...more }
    files[`${P}/index.ts`] = [
      "import { gammaRouter } from './api/mount'",
      "import { queryRouter } from './query/router'",
      head,
      `export const gammaServer = { mounts: [['/api/gamma', gammaRouter], [${prefixExpr}, queryRouter]] }`,
      '',
    ].join('\n')
    files[`${P}/query/router.ts`] = 'export const queryRouter = {}\n'
    files[`${P}/tests/api/query.test.ts`] =
      `${HEAD}it('x', () => request('/api/gamma/query/run'))\n`
    return check(sorted(), files).filter(p => p.kind === 'test-sort')
  }
  const SHARED_WITH_ROOT = {
    [`${S}/index.ts`]:
      "export const GAMMA = 'gamma'\nexport const GAMMA_QUERY_ROOT = '/api/gamma/query'\n",
  }

  const resolved: Record<string, [string, string, Record<string, string>]> = {
    'a const of the same file': ["const QUERY_ROOT = '/api/gamma/query'", 'QUERY_ROOT', {}],
    'imported from the shared contracts': [
      "import { GAMMA_QUERY_ROOT } from '@rocketflare/shared/plugins/gamma/index'",
      'GAMMA_QUERY_ROOT',
      SHARED_WITH_ROOT,
    ],
    'two hops: re-exported, renamed, by the file it is imported from': [
      "import { ROOT } from './public'",
      'ROOT',
      {
        [`${P}/public.ts`]:
          "export { listGammaNotesAs } from './services/notes'\nexport { QUERY_ROOT as ROOT } from './paths'\n",
        [`${P}/paths.ts`]: "export const QUERY_ROOT = '/api/gamma/query' as const\n",
      },
    ],
    'a template of constants': [
      "import { GAMMA } from '@rocketflare/shared/plugins/gamma/index'\nconst API = '/api'",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the fixture's source text
      '`${API}/${GAMMA}/query`',
      {},
    ],
    'a concatenation of constants': [
      "const BASE = '/api/gamma'\nconst QUERY = BASE + '/query'",
      'QUERY',
      {},
    ],
  }

  it.each(Object.entries(resolved))('reads the prefix: %s', (_, [head, expr, more]) => {
    expect(withPrefix(head, expr, more)).toEqual([])
  })

  it('skips a prefix it cannot resolve, as before (the default sorts it scaffold)', () => {
    // A call, and a name three hops away: neither is read, so `/api/gamma` claims the path.
    expect(withPrefix('const QUERY = rootOf()', 'QUERY')).toHaveLength(1)
    expect(
      withPrefix("import { ROOT } from './public'", 'ROOT', {
        [`${P}/public.ts`]: "export { ROOT } from './a'\n",
        [`${P}/a.ts`]: "export { ROOT } from './b'\n",
        [`${P}/b.ts`]: "export const ROOT = '/api/gamma/query'\n",
      })
    ).toHaveLength(1)
  })
})

describe('plugin check — a test-support file takes the class of the tests that reach it', () => {
  const SCAFFOLD_TEST = `${P}/tests/api/routes/notes.test.ts`
  const ENGINE_TEST = `${P}/tests/api/notes.test.ts`
  const SCAFFOLD_TEST_TEXT =
    "import { request } from '@testkit/integration'\nimport { seedNotes } from './support/notes'\nit('lists', async () => { await seedNotes(); await request('/api/gamma/notes') })\n"
  const ENGINE_TEST_TEXT =
    "import { listGammaNotesAs } from '../../services/notes'\nimport { seedNotes } from './fixtures'\nit('lists', () => { seedNotes(); listGammaNotesAs })\n"
  // A support file that only feeds scaffold tests, requests nothing and imports only another
  // support file: the case the largest plugin had to work around.
  const chain = (dir: string): Record<string, string> => ({
    [`${dir}/notes.ts`]:
      "import { gammaRow } from './rows'\nexport const seedNotes = () => gammaRow\n",
    [`${dir}/rows.ts`]: 'export const gammaRow = { title: "x" }\n',
  })
  const files = (over: Record<string, string>): Record<string, string> => ({
    ...tree(),
    [SCAFFOLD_TEST]: SCAFFOLD_TEST_TEXT,
    ...over,
  })
  const problems = (over: Record<string, string>) => check(sorted(), files(over))

  it('never flags a scaffold-only support file for requesting nothing, under either placement', () => {
    // Under `scaffold.tests` (tests/api/routes/support/…).
    expect(problems(chain(`${P}/tests/api/routes/support`))).toEqual([])
    // In the engine's tests tree, imported from there.
    const outside = files(chain(`${P}/tests/api/support`))
    outside[SCAFFOLD_TEST] = SCAFFOLD_TEST_TEXT.replace('./support/notes', '../support/notes')
    expect(check(sorted(), outside)).toEqual([])
  })

  it('holds a scaffold-only support file to the entries rule, like any scaffold file', () => {
    const deep = chain(`${P}/tests/api/support`)
    deep[`${P}/tests/api/support/rows.ts`] =
      "import { listGammaNotesAs } from '../../../services/notes'\nexport const gammaRow = listGammaNotesAs\n"
    const outside = files(deep)
    outside[SCAFFOLD_TEST] = SCAFFOLD_TEST_TEXT.replace('./support/notes', '../support/notes')
    expect(check(sorted(), outside).map(p => [p.kind, p.file])).toEqual([
      ['scaffold-imports-engine', `${P}/tests/api/support/rows.ts`],
    ])
    // Through the entry, it is fine.
    outside[`${P}/tests/api/support/rows.ts`] =
      "import { listGammaNotesAs } from '../../../public'\nexport const gammaRow = listGammaNotesAs\n"
    expect(check(sorted(), outside)).toEqual([])
  })

  it('sorts a support file an engine test also reaches as engine: the scaffold is off limits', () => {
    const shared: Record<string, string> = {
      [ENGINE_TEST]: ENGINE_TEST_TEXT,
      [`${P}/tests/api/fixtures.ts`]:
        "import { gammaRouter } from '../../api/routes'\nexport const seedNotes = () => gammaRouter\n",
    }
    const both = files(shared)
    both[SCAFFOLD_TEST] = SCAFFOLD_TEST_TEXT.replace('./support/notes', '../fixtures')
    expect(check(sorted(), both).map(p => [p.kind, p.file])).toEqual([
      ['test-sort', `${P}/tests/api/fixtures.ts`],
    ])
    // The same file reached by the scaffold test alone is scaffold, and may import the scaffold.
    const scaffoldOnly = { ...both }
    delete scaffoldOnly[ENGINE_TEST]
    expect(check(sorted(), scaffoldOnly)).toEqual([])
  })

  it('warns on an engine test that depends on a support file under scaffold.tests', () => {
    const over = {
      ...chain(`${P}/tests/api/routes/support`),
      [ENGINE_TEST]: ENGINE_TEST_TEXT.replace('./fixtures', './routes/support/notes'),
    }
    expect(problems(over).map(p => [p.kind, p.file, p.problem.split(':')[0]])).toEqual([
      [
        'test-sort',
        ENGINE_TEST,
        'is an engine test, and depends on test-support files under "scaffold.tests"',
      ],
    ])
  })

  it('takes a file that defines a test as a test, whatever its name, and a mention as nothing', () => {
    expect(isTestSupport(`${P}/tests/api/x.ts`, "describe('x', () => {})\n")).toBe(false)
    expect(isTestSupport(`${P}/tests/api/x.ts`, "it.each([1])('x', () => {})\n")).toBe(false)
    expect(isTestSupport(`${P}/tests/api/x.test.ts`, 'export const a = 1\n')).toBe(false)
    expect(
      isTestSupport(`${P}/tests/api/x.ts`, "// it('x')\nexport const d = 'describe(1)'\n")
    ).toBe(true)
    // A file under scaffold.tests defining a test that requests nothing is still flagged.
    expect(
      problems({ [`${P}/tests/api/routes/plain.ts`]: "it('x', () => 1)\n" }).map(p => p.file)
    ).toEqual([`${P}/tests/api/routes/plain.ts`])
  })

  it('leaves alone a support file no test imports (a fixture read from disk)', () => {
    expect(
      problems({ [`${P}/tests/api/routes/fixtures/page.ts`]: 'export default () => null\n' })
    ).toEqual([])
  })
})

describe('plugin check — a plugin put together by a scaffold assembly', () => {
  /** `sorted()`, turned around: the scaffold's `server.ts` and `ui.ts` import the engine. */
  const assembled = () =>
    sorted({
      scaffold: {
        files: [`${P}/api/**`, `${P}/ui/pages/**`],
        tests: [`${P}/tests/api/routes/**`],
        assembly: { server: `${P}/server.ts`, ui: `${P}/ui.ts` },
      },
    })
  const assembledTree = (): Record<string, string> => {
    const files = tree()
    delete files[`${P}/api/mount.ts`]
    delete files[`${P}/ui/routes.ts`]
    delete files[`${P}/ui/index.ts`]
    files[`${P}/index.ts`] = 'export const gammaEngine = { jobHandlers: {} }\n'
    files[`${P}/server.ts`] = [
      "import { withRoutes } from '@rocketflare/kit-sdk/assembly'",
      "import { gammaRouter } from './api/routes'",
      "import { gammaEngine } from './index'",
      "export const gammaServer = withRoutes(gammaEngine, { mounts: [['/api/gamma', gammaRouter]] })",
      '',
    ].join('\n')
    files[`${P}/ui/engine.ts`] = 'export const gammaUiEngine = { queryKeys: {} }\n'
    files[`${P}/ui.ts`] = [
      "import { withPages } from '@rocketflare/kit-sdk/ui-wiring'",
      "import { lazy } from 'react'",
      "import { gammaUiEngine } from './ui/engine'",
      "const Page = lazy(() => import('./ui/pages/GammaPage'))",
      "export const gammaUi = withPages(gammaUiEngine, { routes: [{ path: '/gamma', Component: Page }] })",
      '',
    ].join('\n')
    return files
  }

  it('finds nothing: the assembly imports both halves, and the engine imports no scaffold', () => {
    expect(check(assembled(), assembledTree())).toEqual([])
  })

  it('sorts the assembly files as scaffold without a glob, and hashes them', () => {
    const files = assembledTree()
    const sort = classify(assembled(), Object.keys(files))
    expect(sort.get(`${P}/server.ts`)).toBe('scaffold')
    expect(sort.get(`${P}/ui.ts`)).toBe('scaffold')
    expect(sort.get(`${P}/index.ts`)).toBe('engine')
    expect(sort.get(`${P}/ui/engine.ts`)).toBe('engine')
    const hashes = scaffoldHashes(assembled(), Object.keys(files), f => files[f] ?? '')
    expect(Object.keys(hashes ?? {})).toEqual(
      expect.arrayContaining([`${P}/server.ts`, `${P}/ui.ts`])
    )
  })

  it('reads the routes the assembly attaches, for the test sort', () => {
    const files = assembledTree()
    files[`${P}/tests/api/drive.test.ts`] =
      "import { request } from '@testkit/integration'\nit('x', () => request('/api/gamma/notes'))\n"
    expect(check(assembled(), files).map(p => [p.kind, p.file])).toEqual([
      ['test-sort', `${P}/tests/api/drive.test.ts`],
    ])
  })

  it('warns on an assembly file that is missing, and on mounts declared beside one', () => {
    const m = assembled()
    const withMounts = {
      ...m,
      scaffold: {
        ...m.scaffold,
        assembly: { server: `${P}/server-gone.ts` },
        mounts: { ui: `${P}/ui.ts` },
      },
    }
    expect(check(withMounts, assembledTree()).map(p => [p.kind, p.file])).toEqual([
      ['assembly', `${P}/server-gone.ts`],
      ['mount', `${P}/ui.ts`],
    ])
  })

  it('leaves the engine importing the scaffold to the boundary check, which fails it', () => {
    const files = assembledTree()
    files[`${P}/index.ts`] =
      "import { gammaRouter } from './api/routes'\nexport const gammaEngine = { gammaRouter }\n"
    expect(check(assembled(), files)).toEqual([])
  })

  it('still warns on a scaffold file other than the assembly reaching past the entries', () => {
    const files = assembledTree()
    files[`${P}/api/routes.ts`] =
      `import { listGammaNotesAs } from '../services/notes'\n${files[`${P}/api/routes.ts`]}`
    expect(check(assembled(), files).map(p => [p.kind, p.file])).toEqual([
      ['scaffold-imports-engine', `${P}/api/routes.ts`],
    ])
  })
})
