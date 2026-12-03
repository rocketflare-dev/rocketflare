/**
 * The pure half of Phase B1's codemod (`scripts/codemod/b1-lib.mjs`,
 * docs/plans/hybrid-kit-1-0-phase-b1.md): where a file goes, what a specifier pointing at a moved
 * file becomes (same package: relative; another package: by name through an entry; a module the
 * package does not export: refused), the package graph's cycles and order, and the files the move
 * writes. The run over this checkout is `node scripts/codemod/b1.mjs --graph`.
 */
import { describe, expect, it } from 'vitest'
import {
  applyReplacements,
  companionOf,
  dependencyOrder,
  destinationClashes,
  destinationOf,
  exportsMap,
  externalName,
  findCycles,
  packageGraph,
  packageJson,
  programName,
  relativeSpecifier,
  requote,
  rewriteImport,
  stubSource,
  typecheckScript,
  withoutPrograms,
} from '../../../../scripts/codemod/b1-lib.mjs'

const ROOTS = {
  'kit-core': [
    ['apps/web/src/api/', ''],
    ['apps/web/src/', ''],
    ['apps/web/tests/mocks/', 'testing/'],
  ],
  'kit-contracts': [['packages/shared/src/', '']],
} as const

describe('destinationOf', () => {
  it('takes the longest root and keeps the layout and the extension', () => {
    expect(destinationOf('kit-core', 'apps/web/src/api/services/jobs.ts', ROOTS)).toBe(
      'packages/kit-core/src/services/jobs.ts'
    )
    expect(destinationOf('kit-core', 'apps/web/src/db/client.ts', ROOTS)).toBe(
      'packages/kit-core/src/db/client.ts'
    )
    expect(destinationOf('kit-core', 'apps/web/tests/mocks/storage.ts', ROOTS)).toBe(
      'packages/kit-core/src/testing/storage.ts'
    )
  })
  it('is null when no root of the package holds the file', () => {
    expect(destinationOf('kit-core', 'apps/cli/src/api.ts', ROOTS)).toBeNull()
  })
  it('reports two files folded onto one destination', () => {
    const clashes = destinationClashes([
      { file: 'a/x.ts', dest: 'p/x.ts' },
      { file: 'b/x.ts', dest: 'p/x.ts' },
      { file: 'c/y.ts', dest: 'p/y.ts' },
    ])
    expect(clashes).toEqual([['p/x.ts', ['a/x.ts', 'b/x.ts']]])
  })
})

describe('companions: files outside the map that move with a package', () => {
  it('places kit-contracts’ type tests and programs beside its src/, layout kept', () => {
    expect(companionOf('packages/shared/type-tests/kit-alone/alone.ts')).toEqual({
      pkg: 'kit-contracts',
      dest: 'packages/kit-contracts/type-tests/kit-alone/alone.ts',
    })
    expect(companionOf('packages/shared/tsconfig.kit-fixture.json')).toEqual({
      pkg: 'kit-contracts',
      dest: 'packages/kit-contracts/tsconfig.kit-fixture.json',
    })
    expect(companionOf('packages/shared/tsconfig.json')).toBeNull()
    expect(companionOf('packages/shared/src/kit/agents.ts')).toBeNull()
  })
  it('keeps a type test’s import of its package relative, unchanged when the layout holds', () => {
    const importer = {
      file: 'packages/shared/type-tests/kit-alone/alone.ts',
      dest: 'packages/kit-contracts/type-tests/kit-alone/alone.ts',
      pkg: 'kit-contracts',
    }
    const target = {
      file: 'packages/shared/src/kit/agents.ts',
      dest: 'packages/kit-contracts/src/kit/agents.ts',
      pkg: 'kit-contracts',
    }
    const tierOf = () => null
    const subpathOf = () => './kit/agents'
    expect(
      rewriteImport({ importer, target, specifier: '../../src/kit/agents', tierOf, subpathOf })
    ).toEqual({ specifier: '../../src/kit/agents', kind: 'unchanged' })
    // A layout that renames the folder rewrites it between the new places, never by name.
    const renamed = { ...target, dest: 'packages/kit-contracts/src/registry/agents.ts' }
    expect(
      rewriteImport({
        importer,
        target: renamed,
        specifier: '../../src/kit/agents',
        tierOf,
        subpathOf,
      })
    ).toEqual({ specifier: '../../src/registry/agents', kind: 'relative' })
  })
  it('runs the programs that moved in, and the package they left stops running them', () => {
    expect(programName('packages/kit-contracts/tsconfig.kit.json', 'packages/kit-contracts')).toBe(
      'tsconfig.kit.json'
    )
    expect(
      programName('packages/kit-contracts/type-tests/equal.ts', 'packages/kit-contracts')
    ).toBeNull()
    expect(typecheckScript(['tsconfig.kit.json', 'tsconfig.kit-fixture.json'])).toBe(
      'tsc --noEmit && tsc --noEmit -p tsconfig.kit.json && tsc --noEmit -p tsconfig.kit-fixture.json'
    )
    expect(
      withoutPrograms(
        'tsc --noEmit && tsc --noEmit -p tsconfig.kit.json && tsc --noEmit -p tsconfig.kit-fixture.json',
        ['tsconfig.kit.json', 'tsconfig.kit-fixture.json']
      )
    ).toBe('tsc --noEmit')
  })
})

describe('relativeSpecifier', () => {
  it('writes the path the way the original was written', () => {
    expect(relativeSpecifier('p/src/a/b.ts', 'p/src/c/d.ts', '../c/d')).toBe('../c/d')
    // A module beside a folder of its own name, from inside the folder: never the folder itself.
    expect(relativeSpecifier('p/src/config/registry.ts', 'p/src/config.ts', './core')).toBe(
      '../config'
    )
    expect(relativeSpecifier('p/src/a/b/c.ts', 'p/src/a.ts', './x')).toBe('../../a')
    expect(relativeSpecifier('p/src/a/b.ts', 'p/src/a/d.ts', './old/d')).toBe('./d')
    expect(relativeSpecifier('s/x.mjs', 's/lib/y.mjs', './lib/y.mjs')).toBe('./lib/y.mjs')
    expect(relativeSpecifier('p/a.ts', 'p/lib/index.ts', './lib')).toBe('./lib')
    expect(relativeSpecifier('p/a.ts', 'p/lib/index.ts', './lib/index')).toBe('./lib/index')
    expect(relativeSpecifier('p/a.ts', 'p/b.ts', './b.js')).toBe('./b.js')
    expect(relativeSpecifier('p/a.ts', 'p/s.css', './s.css?inline')).toBe('./s.css?inline')
  })
})

describe('rewriteImport', () => {
  const tiers: Record<string, 'public' | 'kit-internal' | null> = {
    'apps/web/src/api/services/jobs.ts': 'kit-internal',
    'apps/web/src/api/services/members.ts': 'public',
    'apps/web/src/api/services/secret.ts': null,
  }
  const tierOf = (_pkg: string, file: string) => tiers[file] ?? null
  const subpathOf = (_pkg: string, file: string) =>
    `./${file.replace('apps/web/src/api/', '').replace(/\.ts$/, '')}`
  const core = (file: string, moved = true) => ({
    file,
    dest: moved ? file.replace('apps/web/src/api/', 'packages/kit-core/src/') : file,
    pkg: 'kit-core',
  })
  const shell = (file: string) => ({ file, dest: file, pkg: null })

  it('inside one package: relative between the new places', () => {
    const out = rewriteImport({
      importer: core('apps/web/src/api/services/members.ts'),
      target: core('apps/web/src/api/services/jobs.ts'),
      specifier: '@/api/services/jobs',
      tierOf,
      subpathOf,
    })
    expect(out).toEqual({ specifier: './jobs', kind: 'relative' })
  })
  it('from the shell into a package: by name, through an entry of either tier', () => {
    for (const [target, spec] of [
      ['apps/web/src/api/services/members.ts', '@rocketflare/kit-core/services/members'],
      ['apps/web/src/api/services/jobs.ts', '@rocketflare/kit-core/services/jobs'],
    ]) {
      expect(
        rewriteImport({
          importer: shell('apps/web/src/api/routes/members.ts'),
          target: core(target),
          specifier: '../services/x',
          tierOf,
          subpathOf,
        })
      ).toEqual({ specifier: spec, kind: 'package' })
    }
  })
  it('a module the package does not export is refused, not rewritten to something that fails', () => {
    const out = rewriteImport({
      importer: shell('apps/web/tests/api/x.test.ts'),
      target: core('apps/web/src/api/services/secret.ts'),
      specifier: '@/api/services/secret',
      tierOf,
      subpathOf,
    })
    expect(out.kind).toBe('private')
  })
  it('a moved package file reaching the shell is an escape', () => {
    const out = rewriteImport({
      importer: core('apps/web/src/api/services/members.ts'),
      target: shell('apps/web/src/units/sso.ts'),
      specifier: '@/units/sso',
      tierOf,
      subpathOf,
    })
    expect(out).toEqual({ specifier: '@/units/sso', kind: 'escape' })
  })
  it('a relative import between two files that stay is left alone', () => {
    const out = rewriteImport({
      importer: shell('apps/web/src/api/routes/a.ts'),
      target: shell('apps/web/src/api/routes/b.ts'),
      specifier: './b',
      tierOf,
      subpathOf,
    })
    expect(out.kind).toBe('unchanged')
  })
  it('a file that moves keeps its relative import to a file that stays working', () => {
    const out = rewriteImport({
      importer: { file: 'scripts/a.mjs', dest: 'packages/kit-tools/src/a.mjs', pkg: null },
      target: shell('scripts/data.json'),
      specifier: './data.json',
      tierOf,
      subpathOf,
    })
    expect(out).toEqual({ specifier: '../../../scripts/data.json', kind: 'relative' })
  })
})

describe('the package graph', () => {
  it('finds every cycle, and none in a layered graph', () => {
    const layered = packageGraph([
      { from: 'b', to: 'a' },
      { from: 'c', to: 'a' },
      { from: 'c', to: 'b' },
    ])
    expect(findCycles(layered)).toEqual([])
    expect(dependencyOrder(layered)).toEqual(['a', 'b', 'c'])
    const cyclic = packageGraph([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
      { from: 'd', to: 'a' },
    ])
    expect(findCycles(cyclic)).toEqual([['a', 'b', 'c']])
    expect(() => dependencyOrder(cyclic)).toThrow(/cycle/)
  })
})

describe('what the move writes', () => {
  it('replaces spans from the end, keeping quotes', () => {
    const src = `import a from './a'\nimport b from "./b"\n`
    const lit = src.slice(14, 19)
    expect(
      applyReplacements(src, [
        { start: 14, end: 19, text: requote(lit, '@x/a') },
        { start: 34, end: 39, text: requote(src.slice(34, 39), '@x/b') },
      ])
    ).toBe(`import a from '@x/a'\nimport b from "@x/b"\n`)
    expect(() =>
      applyReplacements(src, [
        { start: 1, end: 5, text: '' },
        { start: 3, end: 8, text: '' },
      ])
    ).toThrow(/overlapping/)
  })
  it('names a bare specifier by its package', () => {
    expect(externalName('@tanstack/react-query/devtools')).toBe('@tanstack/react-query')
    expect(externalName('zod/v4')).toBe('zod')
    expect(externalName('node:fs')).toBeNull()
  })
  it('lists each entry once, no wildcard, the root first', () => {
    const map = exportsMap(
      [
        { subpath: './services/jobs', file: 'packages/kit-core/src/services/jobs.ts' },
        { subpath: '.', file: 'packages/kit-core/src/index.ts' },
      ],
      'packages/kit-core',
      { './styles.css': './src/styles/kit.css' }
    )
    expect(map).toEqual({
      '.': './src/index.ts',
      './services/jobs': './src/services/jobs.ts',
      './styles.css': './src/styles/kit.css',
    })
    expect(Object.keys(map).some(k => k.includes('*'))).toBe(false)
  })
  it('makes a shared library a peer and a dev dependency, never a dependency', () => {
    const pj = packageJson({
      id: 'kit-ui',
      version: '1.0.0',
      exports: {},
      deps: ['kit-contracts'],
      external: { react: '^19.3.1', 'date-fns': '^4.4.0' },
      peers: ['react'],
      sideEffects: ['**/*.css'],
      node: false,
    })
    expect(pj.dependencies).toEqual({
      '@rocketflare/kit-contracts': 'workspace:*',
      'date-fns': '^4.4.0',
    })
    expect(pj.peerDependencies).toEqual({ react: '^19.3.1' })
    expect(pj.devDependencies).toMatchObject({ react: '^19.3.1' })
    expect(pj.scripts).toEqual({ typecheck: 'tsc --noEmit' })
  })
  it('writes a stub that re-exports the package module, default included when there is one', () => {
    const text = stubSource('@rocketflare/kit-sdk/ui-wiring', { hasDefault: true, reason: 'r.' })
    expect(text).toContain(`export * from '@rocketflare/kit-sdk/ui-wiring'`)
    expect(text).toContain(`export { default } from '@rocketflare/kit-sdk/ui-wiring'`)
  })
})
