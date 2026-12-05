/**
 * One copy of each library the app and its UI packages share (`UI_SHARED_LIBRARIES` in
 * `packages/kit-tools/src/repository/source-roots.mjs`): for every workspace package that declares one, it resolves from
 * the package's folder to the same installed folder as from the app's, and a UI package declares it
 * as a peer. Over this checkout (the contracts package declares `zod`, `@casl/ability` and
 * `@ag-ui/core` today; a UI package joins when one exists), and over fixture trees laid out as pnpm
 * lays them out: a real folder per version under `node_modules/.pnpm`, linked from each importer.
 *
 * The bundle is not the check: with `resolve.dedupe: ['react']`, as `vite.config.ts` has it, a
 * package that brings its own React still builds ONE React into the bundle (the app's), so the
 * second copy goes unseen until a library `dedupe` does not name splits a context. The last case
 * builds such a fixture with Vite to show it, and this check failing on it.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  installedCopy,
  PACKAGES_DIR,
  singleCopyProblems,
  UI_SHARED_LIBRARIES,
} from '@rocketflare/kit-tools/repository/source-roots'
import { build, type Rolldown } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'

const REPO = path.resolve(import.meta.dirname, '../../../..')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A store folder `.pnpm/<name>@<version>/node_modules/<name>` whose module says its version. */
function storeCopy(root: string, name: string, version: string): string {
  const dir = path.join(root, 'node_modules/.pnpm', `${name}@${version}`, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name, version, type: 'module', main: 'index.js' })
  )
  writeFileSync(path.join(dir, 'index.js'), `export const version = 'copy-${version}'\n`)
  return dir
}

function link(target: string, from: string, name: string) {
  const at = path.join(from, 'node_modules', name)
  mkdirSync(path.dirname(at), { recursive: true })
  symlinkSync(target, at, 'dir')
}

/**
 * The app (`apps/web`, React 19) and a UI package (`packages/kit-ui`) declaring React as `field`,
 * linked to the app's copy, or to a copy of its own when `ownVersion` is given.
 */
function fixture({
  field = 'peerDependencies',
  ownVersion,
}: {
  field?: string
  ownVersion?: string
} = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'ui-single-copy-'))
  made.push(root)
  const app = path.join(root, 'apps/web')
  const pkg = path.join(root, PACKAGES_DIR, 'kit-ui')
  mkdirSync(app, { recursive: true })
  mkdirSync(pkg, { recursive: true })
  const appReact = storeCopy(root, 'react', '19.0.0')
  link(appReact, app, 'react')
  link(ownVersion ? storeCopy(root, 'react', ownVersion) : appReact, pkg, 'react')
  writeFileSync(
    path.join(pkg, 'package.json'),
    JSON.stringify({ name: '@rocketflare/kit-ui', [field]: { react: '^19.0.0' } })
  )
  writeFileSync(
    path.join(pkg, 'index.js'),
    "import { version } from 'react'\nexport const kitReact = version\n"
  )
  writeFileSync(
    path.join(app, 'main.js'),
    [
      "import { version } from 'react'",
      "import { kitReact } from '../../packages/kit-ui/index.js'",
      'console.log(version, kitReact)',
    ].join('\n')
  )
  return { root, app, pkg }
}

describe('one copy of each shared library', () => {
  it('holds in this checkout', () => {
    expect(singleCopyProblems(REPO)).toEqual([])
  })

  it('names what kit-ui imports that holds state or identity', () => {
    // The list is checked against kit-ui's own imports by hand when it changes; these must be in it.
    for (const lib of ['react', 'react-dom', 'react-router', '@tanstack/react-query', 'zustand']) {
      expect(UI_SHARED_LIBRARIES).toContain(lib)
    }
    expect(installedCopy(path.join(REPO, 'apps/web'), 'react')).toMatch(/node_modules/)
  })

  it('holds when the package is linked to the app’s copy', () => {
    const { root } = fixture()
    expect(singleCopyProblems(root)).toEqual([])
  })

  it('fails when the package resolves a React of its own', () => {
    const { root } = fixture({ ownVersion: '18.3.1' })
    expect(singleCopyProblems(root)).toEqual([
      "packages/kit-ui: react resolves to node_modules/.pnpm/react@18.3.1/node_modules/react, the app's to node_modules/.pnpm/react@19.0.0/node_modules/react — two copies in the UI",
    ])
  })

  it('fails a UI package declaring a shared library as a dependency, even on the same copy', () => {
    const { root } = fixture({ field: 'dependencies' })
    expect(singleCopyProblems(root)).toEqual([
      'packages/kit-ui/package.json: react is a dependency; make it a peerDependency',
    ])
  })

  it('fails where the bundle hides it: dedupe builds one React, the check still sees two', async () => {
    const { root, app } = fixture({ ownVersion: '18.3.1' })
    const bundle = async (dedupe: string[]) => {
      const out = (await build({
        configFile: false,
        logLevel: 'silent',
        root: app,
        resolve: { dedupe },
        build: { write: false, minify: false, rolldownOptions: { input: 'main.js' } },
      })) as Rolldown.RolldownOutput
      const code = out.output.flatMap(o => (o.type === 'chunk' ? [o.code] : [])).join('\n')
      return [...new Set(code.match(/copy-\d+\.\d+\.\d+/g))].sort()
    }
    expect(await bundle(['react'])).toEqual(['copy-19.0.0'])
    expect(await bundle([])).toEqual(['copy-18.3.1', 'copy-19.0.0'])
    expect(singleCopyProblems(root)).toHaveLength(1)
    expect(readdirSync(path.join(root, 'node_modules/.pnpm'))).toEqual([
      'react@18.3.1',
      'react@19.0.0',
    ])
  })
})
