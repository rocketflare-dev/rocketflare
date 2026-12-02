/**
 * `pnpm plugin check` over the manifest's engine / scaffold sort (`sortProblems` in
 * `scripts/lib/plugin-sort.mjs`), on a fixture plugin. The TYPES of the two keys fail like any
 * manifest field; everything they claim only WARNS, so this pins what each check sees and what it
 * leaves alone. Kit tooling, so kit-only.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { pluginManifestProblems } from '../../../../scripts/lib/plugin-lib.mjs'
import {
  classify,
  SORT_KINDS,
  scaffoldHashes,
  sortManifestProblems,
  sortProblems,
  withScaffoldHashes,
} from '../../../../scripts/lib/plugin-sort.mjs'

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
const check = (manifest: unknown, files = tree()) =>
  sortProblems('gamma', manifest, sources(files), { anchor: ANCHOR })

describe('plugin check — the engine / scaffold sort', () => {
  it('names its checks in report order', () => {
    expect(SORT_KINDS).toEqual([
      'unsorted',
      'manifest-key',
      'scaffold-outside-paths',
      'scaffold-unmatched',
      'mount',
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

  it('finds nothing in a plugin whose every edge crosses at a mount or an entry', () => {
    expect(check(sorted())).toEqual([])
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
      scaffold: { files: 'api/**', tests: [1], mounts: { server: 2 }, hashes: { a: 'xyz' } },
      entries: ['public.ts'],
    }).map(p => p.field)
    expect(fields).toEqual([
      'scaffold.files',
      'scaffold.tests',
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
    files[`${P}/tests/api/drives.test.ts`] = "const BASE = '/api/gamma'\nit('x', () => BASE)\n"
    files[`${P}/tests/api/hooks.test.ts`] =
      "const HOOKS = `/api/hooks/gamma/sso`\nit('x', () => HOOKS)\n"
    files[`${P}/tests/api/imports.test.ts`] =
      "import { gammaRouter } from '../../api/routes'\nit('x', () => gammaRouter)\n"
    // A scaffold test reaching the engine past the entries.
    files[`${P}/tests/api/routes/deep.test.ts`] =
      "import { listGammaNotesAs } from '../../../services/notes'\nit('x', async () => { listGammaNotesAs; '/api/gamma' })\n"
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
