/**
 * Where source lives (`packages/kit-tools/src/repository/source-roots.mjs`) and the rule that keeps a workspace package
 * standing alone: no app alias (`@/…`, `@testkit/…`, `@rf/…`) and no relative path out of the
 * package. Proven on fixture trees in the OS temp directory, the resolution half by a real Vite
 * build with the plugin `vite.config.ts` and `vitest.config.ts` install. A checkout with no
 * `packages/kit-*` (every app so far) is the last case: the roots are the app's alone.
 * The `config` project: no database.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import {
  isAppAlias,
  listPackages,
  packageBoundaryPlugin,
  packageImportProblem,
  packageOfPath,
  packageSpecifierTarget,
  sourceRoots,
} from '../../src/repository/source-roots.mjs'

const WEB = path.resolve(__dirname, '../../../../apps/web')
const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

/** A repository with `files` (repo-relative path → text), in the OS temp directory. */
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'package-boundary-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

describe('where source lives', () => {
  it('places a path in a kit or plugin package by its folder, and nothing else', () => {
    expect(packageOfPath('packages/kit-core/src/db/client.ts')).toEqual({
      kind: 'kit',
      name: 'kit-core',
      id: 'kit-core',
      dir: 'packages/kit-core',
      packageName: '@rocketflare/kit-core',
    })
    expect(packageOfPath('packages/plugin-orders/src/index.ts')).toMatchObject({
      kind: 'plugin',
      id: 'orders',
      dir: 'packages/plugin-orders',
    })
    expect(packageOfPath('packages/shared/src/index.ts')).toBeNull()
    expect(packageOfPath('apps/web/src/db/client.ts')).toBeNull()
    expect(packageOfPath('packages/kit-/x.ts')).toBeNull()
  })

  it('lists the packages present and their source roots after the app', () => {
    const root = fixture({
      'packages/kit-core/src/index.ts': '',
      'packages/plugin-orders/src/index.ts': '',
      'packages/shared/src/index.ts': '',
    })
    expect(listPackages(root).map(p => p.name)).toEqual(['kit-core', 'plugin-orders'])
    expect(listPackages(root, { kinds: ['kit'] }).map(p => p.name)).toEqual(['kit-core'])
    expect(sourceRoots(root)).toEqual([
      'apps/web/src',
      'packages/kit-core/src',
      'packages/plugin-orders/src',
    ])
  })

  it('is the app alone in a checkout with no packages', () => {
    const root = fixture({ 'apps/web/src/index.ts': '', 'packages/shared/src/index.ts': '' })
    expect(listPackages(root)).toEqual([])
    expect(sourceRoots(root)).toEqual(['apps/web/src'])
  })

  it('resolves a package name to its src/ by the one entry rule', () => {
    expect(packageSpecifierTarget('@rocketflare/kit-core')).toBe('packages/kit-core/src/index')
    expect(packageSpecifierTarget('@rocketflare/kit-core/tables/users')).toBe(
      'packages/kit-core/src/tables/users'
    )
    expect(packageSpecifierTarget('@rocketflare/shared/errors')).toBeNull()
    expect(packageSpecifierTarget('zod')).toBeNull()
  })
})

describe('a package imports no app alias and leaves itself by name only', () => {
  const FILE = 'packages/kit-core/src/members/list.ts'

  it('refuses the app aliases', () => {
    expect(isAppAlias('@/db/client')).toBe(true)
    expect(isAppAlias('@testkit/unit')).toBe(true)
    expect(isAppAlias('@rf')).toBe(true)
    expect(isAppAlias('@rocketflare/kit-core')).toBe(false)
    expect(isAppAlias('@radix-ui/x')).toBe(false)
    expect(packageImportProblem(FILE, '@/db/client')).toMatch(/alias of the app/)
    expect(packageImportProblem(FILE, '@testkit/unit')).toMatch(/alias of the app/)
  })

  it('refuses a relative path out of the package and allows one inside it', () => {
    expect(packageImportProblem(FILE, '../../../../apps/web/src/db/client')).toMatch(
      /leaves packages\/kit-core\//
    )
    expect(packageImportProblem(FILE, '../../../kit-ai/src/index')).toMatch(/leaves/)
    expect(packageImportProblem(FILE, '../tables/users')).toBeNull()
    expect(packageImportProblem(FILE, '@rocketflare/kit-contracts')).toBeNull()
    expect(packageImportProblem(FILE, 'drizzle-orm')).toBeNull()
  })

  it('is no business of a file outside every package', () => {
    expect(packageImportProblem('apps/web/src/api/index.ts', '@/db/client')).toBeNull()
    expect(packageImportProblem('packages/shared/src/x.ts', '../../../apps/web/src/x')).toBeNull()
  })
})

describe('at resolution: the Vite plugin the app config installs', () => {
  const tree = () =>
    fixture({
      'apps/web/src/db/client.ts': 'export const db = 1\n',
      'packages/kit-x/src/ok.ts': 'export const ok = 2\n',
      'packages/kit-x/src/clean.ts': "import { ok } from './ok'\nexport const z = ok\n",
      'packages/kit-x/src/aliased.ts': "import { db } from '@/db/client'\nexport const y = db\n",
      'packages/kit-x/src/escapes.ts':
        "import { db } from '../../../apps/web/src/db/client'\nexport const y = db\n",
      'apps/web/src/app.ts': "import { db } from '@/db/client'\nexport const a = db\n",
    })

  const bundle = (root: string, entry: string) =>
    build({
      root,
      logLevel: 'silent',
      configFile: false,
      plugins: [packageBoundaryPlugin(root)],
      resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
      build: { write: false, lib: { entry: path.join(root, entry), formats: ['es'] } },
    })

  it('fails a package file importing the app alias, and one escaping by a relative path', async () => {
    const root = tree()
    await expect(bundle(root, 'packages/kit-x/src/aliased.ts')).rejects.toThrow(
      /packages\/kit-x\/src\/aliased\.ts/
    )
    await expect(bundle(root, 'packages/kit-x/src/escapes.ts')).rejects.toThrow(
      /leaves packages\/kit-x\//
    )
  })

  it('builds a clean package file, and the app using its own alias', async () => {
    const root = tree()
    await expect(bundle(root, 'packages/kit-x/src/clean.ts')).resolves.toBeDefined()
    await expect(bundle(root, 'apps/web/src/app.ts')).resolves.toBeDefined()
  })

  it('is installed by both of the app’s configs', () => {
    for (const config of ['vite.config.ts', 'vitest.config.ts']) {
      expect(readFileSync(path.join(WEB, config), 'utf8'), config).toMatch(
        /packageBoundaryPlugin\(/
      )
    }
  })
})
