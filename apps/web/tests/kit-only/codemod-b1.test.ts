/**
 * The pure half of Phase B1's codemod (`scripts/codemod/b1-lib.mjs`,
 * docs/plans/hybrid-kit-1-0-phase-b1.md): where a file goes, what a specifier pointing at a moved
 * file becomes (same package: relative; another package: by name through an entry; a module the
 * package does not export: refused), the package graph's cycles and order, and the files the move
 * writes. The run over this checkout is `node scripts/codemod/b1.mjs --graph`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  aloneRegistrationsOf,
  aloneRegistrySource,
  applyReplacements,
  companionOf,
  cssLiterals,
  dependencyOrder,
  destinationClashes,
  destinationOf,
  exportsMap,
  externalName,
  findCycles,
  gatheredFolder,
  isPluginTree,
  leavesStub,
  packageGraph,
  packageJson,
  packageSourceGlob,
  programName,
  relativeSpecifier,
  requote,
  rewriteImport,
  rewriteInclude,
  rewriteStylesheet,
  stubSource,
  typecheckScript,
  withoutPrograms,
} from '../../../../scripts/codemod/b1-lib.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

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

describe('the move leaves plugin trees alone', () => {
  it('knows a plugin tree in each workspace, and nothing else, as one', () => {
    for (const f of [
      'apps/web/src/plugins/example-feature/services/notes.ts',
      'apps/web/src/plugins/example-feature/tests/config/contracts.test.ts',
      'apps/cli/src/plugins/example-feature/index.ts',
      'packages/shared/src/plugins/example-feature/index.ts',
    ]) {
      expect(isPluginTree(f), f).toBe(true)
    }
    for (const f of [
      'apps/web/src/plugins/server.ts',
      'apps/web/src/plugins/api/ui-wiring.ts',
      'apps/cli/src/plugins/api.ts',
      'packages/shared/src/plugins/index.ts',
      'apps/web/src/host/example-feature/x.ts',
    ]) {
      expect(isPluginTree(f), f).toBe(false)
    }
  })
  it('stubs the public modules a plugin may import, and no kit-internal one', () => {
    expect(leavesStub('kit-contracts', 'packages/shared/src/pagination.ts')).toBe(true)
    expect(leavesStub('kit-sdk', 'apps/web/src/plugins/api/ui-wiring.ts')).toBe(true)
    expect(leavesStub('kit-contracts', 'packages/shared/src/ai/decisions.ts')).toBe(false)
    expect(leavesStub('kit-core', 'apps/web/src/db/client.ts')).toBe(false)
  })
  // The move kept the vendored plugin on the old import paths, which the stubs serve. Since then
  // it became a plugin package (`packages/plugin-example-feature`, its scaffold in the app): its
  // engine and scaffold name the kit only by its declared packages (kit-sdk, kit-contracts, the
  // test kit, the CLI's plugin API), never another kit package and never an old path. Its
  // registry file alone names the registry modules it augments (`PLUGIN_REGISTRY_MODULES`).
  it('left the vendored plugin, now a package, naming only the declared kit packages', () => {
    const roots = [
      'packages/plugin-example-feature/src',
      'packages/plugin-example-feature/tests',
      'apps/web/src/plugins/example-feature',
      'apps/cli/src/plugins/example-feature',
    ]
    const walk = (dir: string): string[] =>
      readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]
      )
    const files = roots.flatMap(walk).filter(f => /\.tsx?$/.test(f))
    expect(files.length).toBeGreaterThan(20)
    const undeclared = files.filter(
      f =>
        f !== 'packages/plugin-example-feature/src/registry.test-d.ts' &&
        /from '@rocketflare\/kit-(?!sdk\/|contracts\/|testkit\/|cli\/plugins\/)/.test(
          readFileSync(path.join(REPO_ROOT, f), 'utf8')
        )
    )
    expect(undeclared).toEqual([])
    const oldPaths = files.filter(f =>
      /from '(@\/|@rocketflare\/shared\/plugins\/)/.test(
        readFileSync(path.join(REPO_ROOT, f), 'utf8')
      )
    )
    expect(oldPaths).toEqual([])
  })
})

describe('stylesheets', () => {
  const css = [
    '/* the kit */',
    '@import "tailwindcss" source(none);',
    '@import "./styles/kit.css";',
    '@source "../components/**/*.{ts,tsx}";',
    '@source "../hooks/**/*.{ts,tsx}";',
    '@source inline("btn-{primary,error}");',
    '',
  ].join('\n')
  it('reads the paths of @import and @source, never an inline safelist', () => {
    expect(cssLiterals(css).map(l => l.value)).toEqual([
      'tailwindcss',
      './styles/kit.css',
      '../components/**/*.{ts,tsx}',
      '../hooks/**/*.{ts,tsx}',
    ])
  })
  it('rewrites each path, and drops a rewritten @source that repeats one kept', () => {
    const out = rewriteStylesheet(css, ({ value }) =>
      value === './styles/kit.css'
        ? '@rocketflare/kit-ui/styles.css'
        : value.endsWith('{ts,tsx}')
          ? '../**/*.{ts,tsx}'
          : null
    )
    expect(out).toBe(
      [
        '/* the kit */',
        '@import "tailwindcss" source(none);',
        '@import "@rocketflare/kit-ui/styles.css";',
        '@source "../**/*.{ts,tsx}";',
        '@source inline("btn-{primary,error}");',
        '',
      ].join('\n')
    )
  })
  it("scans a moved stylesheet's whole package with the glob's own file pattern", () => {
    expect(
      packageSourceGlob(
        'packages/kit-ui/src/styles/kit.css',
        'packages/kit-ui',
        '../lib/**/*.{ts,tsx}'
      )
    ).toBe('../**/*.{ts,tsx}')
    expect(packageSourceGlob('packages/kit-ui/src/kit.css', 'packages/kit-ui', './x/*.ts')).toBe(
      './**/*.ts'
    )
  })
})

describe("a moved program's include", () => {
  it('finds the one folder the moved files of a source folder share, internal/ included', () => {
    const files = [
      {
        file: 'packages/shared/src/kit/jobs.ts',
        dest: 'packages/kit-contracts/src/registry/jobs.ts',
      },
      {
        file: 'packages/shared/src/kit/name.ts',
        dest: 'packages/kit-contracts/src/registry/internal/name.ts',
      },
      { file: 'packages/shared/src/errors.ts', dest: 'packages/kit-contracts/src/errors.ts' },
    ]
    expect(gatheredFolder('packages/shared/src/kit', files)).toBe(
      'packages/kit-contracts/src/registry'
    )
    // Another file landing in that folder would widen the program: no folder.
    const wider = [
      ...files,
      { file: 'packages/shared/src/units.ts', dest: 'packages/kit-contracts/src/registry/x.ts' },
    ]
    expect(gatheredFolder('packages/shared/src/kit', wider)).toBeNull()
    expect(gatheredFolder('packages/shared/src/none', files)).toBeNull()
  })

  it('names the folder the layout gathered a source folder into, and keeps the rest', () => {
    const include = ['src/kit/**/*', 'type-tests/equal.ts', 'src/gone/**/*']
    const folderOf = (f: string) => (f === 'src/kit' ? 'src/registry' : null)
    expect(rewriteInclude(include, folderOf)).toEqual([
      'src/registry/**/*',
      'type-tests/equal.ts',
      'src/gone/**/*',
    ])
  })
})

describe("a package's own typecheck", () => {
  it('registers the highest server package its program reaches, and none below kit-ai', () => {
    expect(aloneRegistrationsOf('kit-contracts', [])).toBeNull()
    expect(aloneRegistrationsOf('kit-ui', ['kit-contracts'])).toBeNull()
    expect(aloneRegistrationsOf('kit-ai', ['kit-core'])?.schema).toEqual([
      ['kit-ai/internal/database', 'AiSchema'],
    ])
    expect(aloneRegistrationsOf('kit-sdk', ['kit-ai', 'kit-agents', 'kit-ui'])?.config).toEqual([
      ['kit-agents/config', 'AgentsConfig'],
    ])
    expect(aloneRegistrationsOf('kit-mcp', ['kit-agents'])?.config).toEqual([
      ['kit-mcp/config', 'McpConfig'],
      ['kit-agents/config', 'AgentsConfig'],
    ])
  })
  it('writes the two registrations, its own modules relative and others by name', () => {
    const text = aloneRegistrySource('kit-mcp', aloneRegistrationsOf('kit-mcp', []))
    expect(text).toContain("import type { AgentsConfig } from '@rocketflare/kit-agents/config'")
    expect(text).toContain("import type { McpSchema } from './internal/database'")
    expect(text).toContain("declare module '@rocketflare/kit-core/db/client'")
    expect(text).toContain('schema: McpSchema')
    expect(text).toContain("declare module '@rocketflare/kit-core/config/registry'")
    expect(text).toContain('config: McpConfig & AgentsConfig')
    expect(aloneRegistrySource('kit-ui', null)).toBeNull()
  })
  it("gives a package with JSX React's types for its own program", () => {
    const pj = packageJson({
      id: 'kit-sdk',
      version: '1.0.0',
      exports: {},
      deps: [],
      external: {},
      peers: [],
      sideEffects: false,
      node: false,
      reactTypes: { '@types/react': '^19.2.0', '@types/react-dom': '^19.2.0' },
    })
    expect(pj.devDependencies).toMatchObject({
      '@types/react': '^19.2.0',
      '@types/react-dom': '^19.2.0',
    })
  })
})
