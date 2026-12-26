/**
 * `pnpm gate --changed` (packages/kit-tools/src/gate/gate-changed.mjs): which paths force the full gate, which
 * packages a change reaches, and which web test files run. The rule under test everywhere: when
 * the selection cannot see a dependency, it runs more, never less.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  affectedPackages,
  changedLint,
  coveredGlobs,
  globToRegExp,
  planChanged,
  readsFiles,
  selectTests,
} from '../../src/gate/gate-changed.mjs'
import { fsHelpers, resolveBase } from '../../src/gate/gate-changed-git.mjs'
import { parseGateArgs } from '../../src/gate/gate-lib.mjs'
import { planSelectedTests } from '../../src/gate/internal/test-plan.mjs'

const PACKAGES = [
  { dir: 'apps/cli', name: '@k/cli', deps: ['@k/shared'], scripts: ['build', 'typecheck', 'test'] },
  { dir: 'apps/evals', name: '@k/evals', deps: ['@k/shared'], scripts: ['typecheck', 'test'] },
  { dir: 'apps/web', name: '@k/web', deps: ['@k/shared'], scripts: ['build', 'typecheck', 'test'] },
  {
    dir: 'packages/shared',
    name: '@k/shared',
    deps: [],
    scripts: ['build', 'typecheck', 'test'],
  },
]

const plan = (changed: string[]) => planChanged({ changed, existing: changed, packages: PACKAGES })

describe('globs', () => {
  it('** spans segments (zero included), * stays inside one', () => {
    expect(globToRegExp('**/package.json').test('package.json')).toBe(true)
    expect(globToRegExp('**/package.json').test('apps/web/package.json')).toBe(true)
    expect(globToRegExp('apps/*/vitest*.config.ts').test('apps/web/vitest.config.ts')).toBe(true)
    expect(globToRegExp('apps/*/x.ts').test('apps/web/src/x.ts')).toBe(false)
    expect(globToRegExp('scripts/**').test('scripts/lib/a.mjs')).toBe(true)
    expect(globToRegExp('a.b').test('axb')).toBe(false)
  })
})

describe('the full-gate triggers', () => {
  it.each([
    'pnpm-lock.yaml',
    'apps/web/package.json',
    'apps/web/tsconfig.json',
    'biome.json',
    'apps/web/vitest.config.ts',
    'apps/web/wrangler.staging.toml',
    'apps/web/migrations/0042_x.sql',
    'packages/kit-testkit/src/fixtures/db.ts',
    'packages/kit-testkit/src/setup/setup.ts',
    'packages/kit-tools/src/gate/gate-changed.mjs',
    'packages/kit-tools/bin/test.mjs',
  ])('%s runs the full gate', file => {
    expect(plan(['apps/web/src/x.ts', file])).toEqual({ full: `${file} changed` })
  })

  it('an ordinary source file does not', () => {
    expect(plan(['apps/web/src/api/routes/x.ts'])).not.toHaveProperty('full')
  })
})

describe('the packages a change reaches', () => {
  it('shared reaches every package that depends on it', () => {
    expect(affectedPackages(['packages/shared/src/errors.ts'], PACKAGES)).toEqual([
      'apps/cli',
      'apps/evals',
      'apps/web',
      'packages/shared',
    ])
  })

  it('web reaches the eval kit too, through its alias — an edge package.json does not carry', () => {
    expect(affectedPackages(['apps/web/src/x.ts'], PACKAGES)).toEqual(['apps/evals', 'apps/web'])
  })

  it('the cli reaches only itself; root scripts are compiled by web', () => {
    expect(affectedPackages(['apps/cli/src/cli.ts'], PACKAGES)).toEqual(['apps/cli'])
    expect(affectedPackages(['scripts/release.mjs'], PACKAGES)).toEqual(['apps/evals', 'apps/web'])
  })

  it('docs reach no package', () => {
    expect(affectedPackages(['docs/CONCEPTS.md', 'CLAUDE.md'], PACKAGES)).toEqual([])
  })
})

describe('the steps over a change', () => {
  it('lints exactly the files still on disk', () => {
    const p = planChanged({
      changed: ['apps/web/src/a.ts', 'apps/web/src/gone.ts'],
      existing: ['apps/web/src/a.ts'],
      packages: PACKAGES,
    })
    expect(p).toMatchObject({ lint: ['apps/web/src/a.ts'] })
  })

  it('a test-only change typechecks and tests, and builds nothing', () => {
    expect(plan(['apps/web/tests/api/x.test.ts'])).toMatchObject({
      typecheck: ['apps/evals', 'apps/web'],
      build: [],
    })
  })

  it('a source change builds the package and its dependents', () => {
    expect(plan(['packages/shared/src/errors.ts'])).toMatchObject({
      build: ['apps/cli', 'apps/web', 'packages/shared'],
    })
    expect(plan(['apps/web/src/ui/App.tsx'])).toMatchObject({ build: ['apps/web'] })
  })

  it('a docs-only change still runs the web selection — the repository guards live there', () => {
    expect(plan(['docs/CONCEPTS.md'])).toMatchObject({
      typecheck: [],
      build: [],
      test: { web: true, packages: [] },
    })
  })
})

describe('which web tests run', () => {
  const FS = "import { readFileSync } from 'node:fs'\n"
  const all = [
    { file: 'apps/web/tests/api/a.test.ts', project: 'api' },
    { file: 'apps/web/tests/api/b.test.ts', project: 'api' },
    { file: 'apps/web/tests/config/guard.test.ts', project: 'config' },
    { file: 'apps/web/tests/config/helper-user.test.ts', project: 'config' },
  ]
  const sources = {
    'apps/web/tests/api/a.test.ts': "import x from '@/a'\n",
    'apps/web/tests/api/b.test.ts': "import y from '@/b'\n",
    'apps/web/tests/config/guard.test.ts': `/** Scans src. */\n${FS}`,
    'apps/web/tests/config/helper-user.test.ts':
      "import { sourceFiles } from '../helpers/source-files'\n",
  }
  const select = (changed: string[], related: typeof all = []) =>
    selectTests({ all, related, sources, changed, fsHelpers: ['helpers/source-files'] })

  it("runs vitest's import-graph answer", () => {
    const related = [{ file: 'apps/web/tests/api/a.test.ts', project: 'api' }]
    expect(select(['apps/web/src/a.ts'], related).api).toEqual(['apps/web/tests/api/a.test.ts'])
  })

  it('always runs an app test that reads files and declares no inputs, directly or through a helper', () => {
    const chosen = select(['apps/web/src/a.ts'])
    expect(chosen.config).toEqual([
      'apps/web/tests/config/guard.test.ts',
      'apps/web/tests/config/helper-user.test.ts',
    ])
  })

  it('runs a test that reads files by where it lives', () => {
    const files = {
      check: 'packages/kit-testkit/checks/config/node-apis.test.ts',
      tools: 'packages/kit-tools/tests/config/map-lib.test.ts',
      ui: 'packages/kit-ui/tests/config/look.test.ts',
      kitOnly: 'apps/web/tests/kit-only/doc-links.test.ts',
    }
    const chosen = (...changed: string[]) =>
      selectTests({
        all: Object.values(files).map(file => ({ file, project: 'config' })),
        related: [],
        sources: Object.fromEntries(Object.values(files).map(f => [f, FS])),
        changed,
      }).config
    // `pnpm kit:regen` rewrites the release manifest after any package edit.
    expect(chosen('packages/kit-ui/src/a.tsx', 'packages/kit-tools/release.json')).toEqual([
      files.check,
      files.ui,
    ])
    expect(chosen('packages/kit-tools/src/map/a.mjs')).toEqual([files.check, files.tools])
    expect(chosen('docs/CONCEPTS.md')).toEqual([files.check, files.kitOnly])
    expect(chosen('apps/web/src/a.ts')).toEqual([files.check])
  })

  it('runs a changed test file even when nothing imports it', () => {
    expect(select(['apps/web/tests/api/b.test.ts']).api).toEqual(['apps/web/tests/api/b.test.ts'])
  })

  it('counts the filesystem and child processes as reading files, and nothing else', () => {
    expect(readsFiles("import { spawnSync } from 'node:child_process'")).toBe(true)
    expect(readsFiles("import path from 'node:path'")).toBe(false)
  })
})

describe('pnpm test --changed: a test that says what it covers', () => {
  const file = 'packages/kit-tools/tests/config/upgrade.test.ts'
  const source =
    "// @covers packages/kit-tools/src/** scripts/**\nimport { spawnSync } from 'node:child_process'\n"
  const chosen = (changed: string[], related: { file: string; project: string }[] = []) =>
    selectTests({
      all: [{ file, project: 'pkg-config' }],
      related,
      sources: { [file]: source },
      changed,
    })['pkg-config'] ?? []

  it('runs when what it covers changes, not when anything else does', () => {
    expect(chosen(['packages/kit-tools/src/upgrade/a.mjs'])).toEqual([file])
    expect(chosen(['scripts/lib/a.mjs'])).toEqual([file])
    expect(chosen(['packages/kit-ui/src/a.tsx'])).toEqual([])
  })

  it('runs when it changed itself; the import graph, which the shared setup widens, has no say', () => {
    expect(chosen([file])).toEqual([file])
    expect(chosen(['packages/kit-ui/src/a.tsx'], [{ file, project: 'pkg-config' }])).toEqual([])
  })

  it('reads the line at the head of the file only, below a marker too', () => {
    expect(coveredGlobs('// @vitest-isolate\n// why\n// @covers a/** b/*.ts\n')).toEqual([
      'a/**',
      'b/*.ts',
    ])
    expect(coveredGlobs('// @covers\n')).toBeNull()
    expect(coveredGlobs(`${'\n'.repeat(9)}// @covers a/**`)).toBeNull()
  })
})

describe('pnpm test --changed: the modules a test reads the repository through', () => {
  const FS = "import { readFileSync } from 'node:fs'\n"

  it('names the test kit and test helpers that read files, and the tooling that reaches one', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fs-helpers-'))
    const file = (rel: string, text: string) => {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      writeFileSync(path.join(root, rel), text)
    }
    try {
      // The test kit and the helpers beside the tests: one level, as before.
      // The database fixture is left out: what it reads runs the full gate.
      file('packages/kit-testkit/src/fixtures/db.ts', FS)
      file('packages/kit-testkit/src/fixtures/source-files.ts', FS)
      file('packages/kit-testkit/src/integration.ts', "import { db } from './fixtures/db'\n")
      file('apps/web/tests/helpers/route-pins.ts', FS)
      file('apps/web/tests/helpers/pure.ts', "import path from 'node:path'\n")
      file('packages/kit-core/tests/api/fixtures/seed.ts', FS)
      file('apps/web/tests/config/guard.test.ts', FS)
      // The tooling: a reader, a module reaching one by a relative import (with or without its
      // extension), and one that reaches none.
      file('packages/kit-tools/src/repository/kit-files.mjs', FS)
      file('packages/kit-tools/src/repository/kit-files.d.mts', 'export const x: 1\n')
      file(
        'packages/kit-tools/src/plugins/internal/examples-lib.mjs',
        "import { x } from '../../repository/kit-files.mjs'\n"
      )
      file('packages/kit-tools/src/database/migrate.ts', "export * from './internal/sql'\n")
      file('packages/kit-tools/src/database/internal/sql.ts', FS)
      file('packages/kit-tools/src/gate/pure.mjs', "import path from 'node:path'\n")
      file(
        'packages/kit-tools/bin/release-check.mjs',
        "import '../src/plugins/internal/examples-lib.mjs'\n"
      )
      file('scripts/lib/kit-host-pairs.mjs', FS)
      file('scripts/kit-ledger.mjs', "import './lib/kit-host-pairs.mjs'\n")
      expect(fsHelpers(root)).toEqual([
        'bin/release-check',
        'database/internal/sql',
        'database/migrate',
        'fixtures/seed',
        'fixtures/source-files',
        'helpers/route-pins',
        'lib/kit-host-pairs',
        'plugins/internal/examples-lib',
        'repository/kit-files',
        'scripts/kit-ledger',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('a test importing one by package name or by path is run on every change', () => {
    const helpers = ['plugins/internal/examples-lib', 'lib/kit-host-pairs']
    expect(
      readsFiles(
        "import { x } from '@rocketflare/kit-tools/plugins/internal/examples-lib'",
        helpers
      )
    ).toBe(true)
    expect(
      readsFiles("import { x } from '../../../../scripts/lib/kit-host-pairs.mjs'", helpers)
    ).toBe(true)
    expect(readsFiles("import { x } from '@rocketflare/kit-tools/gate/pure'", helpers)).toBe(false)
  })
})

describe('pnpm test --changed: the plan', () => {
  const runs = (p: ReturnType<typeof planSelectedTests>) => {
    if ('error' in p) throw new Error(p.error)
    return p
  }

  it('starts no database when no chosen file needs one', () => {
    const p = runs(
      planSelectedTests({}, { projects: { ui: ['/w/tests/ui/a.test.tsx'] }, packages: [] })
    )
    expect(p.compose).toBe(false)
    expect(p.steps.map(s => s.label)).toEqual(['web: ui, 1 file(s) under postgres'])
  })

  it('keeps api on the shared registry, and the driver files under both drivers', () => {
    const p = runs(
      planSelectedTests(
        {},
        { projects: { api: ['/w/a.test.ts'], driver: ['/w/d.test.ts'] }, packages: ['apps/cli'] }
      )
    )
    expect(p.compose).toBe(true)
    expect(p.steps.map(s => s.env.DATABASE_DRIVER ?? '-')).toEqual([
      '-',
      'postgres',
      'postgres',
      'neon',
    ])
    expect(p.steps[1]?.command).toEqual(expect.arrayContaining(['--project', 'api']))
    expect(p.steps[1]?.command).not.toContain('api-isolated')
    expect(p.steps[0]?.command).toEqual(['pnpm', '--filter', './apps/cli', 'test'])
  })
})

describe('pnpm gate --changed: the flag', () => {
  it('is null for the full gate, empty for the default base, the ref when named', () => {
    expect(parseGateArgs([])).toMatchObject({ changed: null })
    expect(parseGateArgs(['--changed'])).toMatchObject({ changed: '' })
    expect(parseGateArgs(['--changed=HEAD~2', 'test'])).toMatchObject({
      changed: 'HEAD~2',
      steps: ['test'],
    })
    expect(parseGateArgs(['--changed='])).toMatchObject({ error: expect.any(String) })
    expect(parseGateArgs(['--list', '--changed'])).toMatchObject({ error: expect.any(String) })
  })
})

describe('pnpm gate --changed: the lint step', () => {
  const files = ['apps/web/src/a.ts', 'packages/shared/src/b.ts']

  it("takes the root `lint` script's own flags, never adding its own strictness", () => {
    expect(changedLint('biome check . --error-on-warnings', files)).toEqual({
      args: [
        'check',
        '--error-on-warnings',
        '--no-errors-on-unmatched',
        '--files-ignore-unknown=true',
        ...files,
      ],
    })
    // An app whose full lint is gentler is held to the same over its changed files.
    expect(changedLint('biome check .', files)).toEqual({
      args: ['check', '--no-errors-on-unmatched', '--files-ignore-unknown=true', ...files],
    })
    expect(changedLint('biome check --diagnostic-level=error ./', files)).toEqual({
      args: [
        'check',
        '--diagnostic-level=error',
        '--no-errors-on-unmatched',
        '--files-ignore-unknown=true',
        ...files,
      ],
    })
    // A flag the script already sets is not repeated.
    expect(changedLint('biome check . --no-errors-on-unmatched', files)).toEqual({
      args: ['check', '--no-errors-on-unmatched', '--files-ignore-unknown=true', ...files],
    })
  })

  it('runs the whole `pnpm lint` when it cannot read the script as one biome check over the tree', () => {
    for (const script of [
      undefined,
      'eslint .',
      'biome lint .',
      'biome check src',
      'biome check . && tsc',
      'biome check --max-diagnostics 50 .',
    ])
      expect(changedLint(script, files), String(script)).toEqual({ full: expect.any(String) })
  })
})

describe('the base --changed compares against', () => {
  const repo = (branch: string) => {
    const root = mkdtempSync(path.join(tmpdir(), 'gate-base-'))
    const git = (...args: string[]) =>
      spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim()
    git('init', '-q', '-b', branch)
    git(
      '-c',
      'user.email=t@example.test',
      '-c',
      'user.name=t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'one'
    )
    return { root, head: git('rev-parse', 'HEAD') }
  }

  it('is the last commit when there is no main, and HEAD by name says so too', () => {
    const { root, head } = repo('master')
    try {
      expect(resolveBase(root)).toEqual({
        base: head,
        label: 'the last commit (no main here)',
      })
      expect(resolveBase(root, 'HEAD')).toEqual({ base: head, label: 'the last commit' })
      expect(resolveBase(root, 'nope')).toEqual({
        error: "'nope' is not a commit this checkout has",
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('is the merge base with main when main exists', () => {
    const { root, head } = repo('main')
    try {
      expect(resolveBase(root)).toEqual({ base: head, label: 'merge base with main' })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
