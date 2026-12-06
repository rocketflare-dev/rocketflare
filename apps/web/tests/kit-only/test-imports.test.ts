/**
 * What a test may import of the kit's packages, now that each package's tests live in it
 * (`packages/<id>/tests/`) and the app keeps only its own (conformance, scaffold, examples):
 *
 * - a package's test reaches its own package by a relative path, private modules included, and
 *   never leaves the package by one: another package is named by its package name;
 * - no test reaches another package's private module (one its `exports` do not list), nor another
 *   package's tests: a module a test elsewhere needs is a kit-internal entry
 *   (`INTERNAL_ENTRIES`), never a public one made for a test;
 * - an app's test reaches the test kit only through its public entries (`@testkit/integration`,
 *   `@testkit/unit`, the conformance suites, `fixtures/`, the setup files), never `internal/`;
 * - no file under `apps/` (an app's source, scripts and tests, its plugins' included) imports a
 *   kit-internal module of any package: an upgrade may change those freely. A test that needs one
 *   uses a public entry, moves to the package it really tests, or gets a public test kit fixture.
 *   The files that still do are the shrinking baseline
 *   (`fixtures/app-internal-imports-baseline.json`), each named with its reason: it never grows,
 *   and an entry no longer needed fails until it is removed.
 *
 * Every import is read: static, dynamic and `vi.mock`-style. The kit repository's own white-box
 * tests (`apps/web/tests/kit-only/`) are not held to it: a copy never has them.
 *
 * Kit-only: it judges this checkout's tests and the kit's package map.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { importTarget } from '@rocketflare/kit-tools/repository/kit-files'
import { importSpecifiers } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

/** A package's test or a helper beside it, and every file of an app: what this rule reads. */
const IN_SCOPE = [/^packages\/kit-[a-z-]+\/tests\//, /^apps\//]
const isScanned = (f: string) =>
  IN_SCOPE.some(re => re.test(f)) &&
  !f.startsWith('apps/web/tests/kit-only/') &&
  /\.(?:ts|tsx|mts|mjs)$/.test(f)

/**
 * An import the rule allows by name, with the reason. Shrink this list; never grow it to make a
 * red check green.
 */
const EXCEPTIONS: Record<string, string> = {}

/**
 * The app files that still import a kit-internal module, `<file> -> <module>`: the remainder when
 * the rule was written. It only shrinks (a fixed import is deleted from it, never added).
 */
const BASELINE_FILE = path.join(import.meta.dirname, 'fixtures/app-internal-imports-baseline.json')
const SURVIVORS = (
  JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as {
    survivors: Record<string, { reason: string; imports: string[] }>
  }
).survivors
const BASELINE = new Set<string>(
  Object.entries(SURVIVORS).flatMap(([file, s]) => s.imports.map(target => `${file} -> ${target}`))
)

const MOCKS = /vi\.(?:mock|doMock|unmock|importActual|importMock)\(\s*['"]([^'"]+)['"]/g

interface Problem {
  file: string
  specifier: string
  target: string | null
  why: string
}

/** The tier of a kit package's file: `public`, `kit-internal` or `private`, from its `exports`. */
function tierOf(repoRoot: string, file: string, cache: Map<string, Record<string, string>>) {
  const pkg = /^packages\/(kit-[a-z-]+)\//.exec(file)?.[1] as string
  let byFile = cache.get(pkg)
  if (!byFile) {
    const manifest = JSON.parse(
      readFileSync(path.join(repoRoot, 'packages', pkg, 'package.json'), 'utf8')
    ) as { exports?: Record<string, unknown> }
    byFile = {}
    for (const [key, value] of Object.entries(manifest.exports ?? {}))
      if (typeof value === 'string') byFile[path.posix.join('packages', pkg, value)] = key
    cache.set(pkg, byFile)
  }
  const key = byFile[file]
  return key === undefined ? 'private' : key.includes('internal') ? 'kit-internal' : 'public'
}

/** Every import of every scanned file in `files`, judged; `checked` counts the kit imports read. */
function testImportProblems(
  repoRoot: string,
  files: readonly string[],
  exceptions: Record<string, string> = {},
  baseline: ReadonlySet<string> = new Set()
): { problems: Problem[]; checked: number; scanned: number } {
  const problems: Problem[] = []
  const tiers = new Map<string, Record<string, string>>()
  let checked = 0
  const scanned = files.filter(isScanned)
  for (const file of scanned) {
    const code = readFileSync(path.join(repoRoot, file), 'utf8')
    const specifiers = new Set([
      ...importSpecifiers(code, file).map(s => s.specifier),
      ...[...code.matchAll(MOCKS)].map(m => m[1] as string),
    ])
    const own = /^packages\/(kit-[a-z-]+)\//.exec(file)?.[1] ?? null
    for (const specifier of specifiers) {
      const target = importTarget(file, specifier, { repoRoot })
      const into = target ? (/^packages\/(kit-[a-z-]+)\//.exec(target)?.[1] ?? null) : null
      const push = (why: string) => {
        if (!exceptions[`${file} -> ${target}`]) problems.push({ file, specifier, target, why })
      }
      if (own && specifier.startsWith('.') && target && !target.startsWith(`packages/${own}/`)) {
        push('leaves its package by a relative path: name the other package')
        continue
      }
      if (!target || !into || into === own) continue
      checked++
      if (target.startsWith(`packages/${into}/tests/`)) {
        push(`imports a test file of ${into}`)
        continue
      }
      const tier = tierOf(repoRoot, target, tiers)
      if (tier === 'private') push(`imports a private module of ${into}`)
      else if (!own && into === 'kit-testkit' && tier !== 'public')
        push('an app test imports a kit-internal test kit module: only its public entries')
      else if (!own && tier === 'kit-internal' && !baseline.has(`${file} -> ${target}`))
        push(
          `an app file imports a kit-internal module of ${into}: use a public entry, move the ` +
            'test to that package, or add a public test kit fixture'
        )
    }
  }
  return { problems, checked, scanned: scanned.length }
}

const tracked = () =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')

describe('what a test may import of the kit packages', () => {
  it('holds every test in this checkout to it, over a floor of files and imports', () => {
    const { problems, checked, scanned } = testImportProblems(
      REPO_ROOT,
      tracked(),
      EXCEPTIONS,
      BASELINE
    )
    expect(problems).toEqual([])
    // The floor: the package tests and the app's are all read (when this was written, 588 files
    // and 2,390 imports of another kit package).
    expect(scanned).toBeGreaterThan(550)
    expect(checked).toBeGreaterThan(2000)
  })

  it('names only exceptions that are still needed', () => {
    const { problems } = testImportProblems(REPO_ROOT, tracked())
    const seen = new Set(problems.map(p => `${p.file} -> ${p.target}`))
    for (const key of Object.keys(EXCEPTIONS)) expect(seen.has(key), key).toBe(true)
  })

  it('keeps a baseline of app kit-internal imports that only shrinks', () => {
    const { problems } = testImportProblems(REPO_ROOT, tracked())
    const seen = new Set(problems.map(p => `${p.file} -> ${p.target}`))
    const stale = [...BASELINE].filter(key => !seen.has(key))
    expect(stale, 'fixed: delete these lines from the baseline').toEqual([])
    // Each survivor says why it is still there.
    for (const [file, { reason }] of Object.entries(SURVIVORS))
      expect(reason.length, `${file}: a reason`).toBeGreaterThan(40)
    // 148 imports in 41 files when it was written, 17 in 7 when the app's tests were moved to
    // their packages or given public fixtures, 10 in 4 once the manifest and guard checks moved to
    // kit-tools and the theme names were read from source; it may only be lower.
    expect(BASELINE.size).toBeLessThanOrEqual(10)
    expect(Object.keys(SURVIVORS).length).toBeLessThanOrEqual(4)
  })

  it('finds each planted violation, and only those', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rf-test-imports-'))
    try {
      const write = (rel: string, text: string) => {
        mkdirSync(path.join(root, path.dirname(rel)), { recursive: true })
        writeFileSync(path.join(root, rel), text)
      }
      const manifest = (id: string, exports: Record<string, string>) =>
        write(
          `packages/${id}/package.json`,
          JSON.stringify({ name: `@rocketflare/${id}`, exports })
        )
      manifest('kit-core', { './db': './src/db.ts', './internal/rules': './src/internal/rules.ts' })
      manifest('kit-ai', { './chat': './src/chat.ts' })
      manifest('kit-testkit', {
        './integration': './src/integration.ts',
        './internal/pins': './src/internal/pins.ts',
      })
      for (const f of [
        'packages/kit-core/src/db.ts',
        'packages/kit-core/src/hidden.ts',
        'packages/kit-core/src/internal/rules.ts',
        'packages/kit-ai/src/chat.ts',
        'packages/kit-ai/src/secret.ts',
        'packages/kit-testkit/src/integration.ts',
        'packages/kit-testkit/src/internal/pins.ts',
        'packages/kit-core/tests/api/helper.ts',
      ])
        write(f, 'export const x = 1\n')
      const files = {
        // Allowed: its own private module, another's public and kit-internal ones, the app.
        'packages/kit-ai/tests/api/ok.test.ts': [
          "import { x } from '../../src/secret'",
          "import { x as d } from '@rocketflare/kit-core/db'",
          "import { x as r } from '@rocketflare/kit-core/internal/rules'",
          "import { x as p } from '@rocketflare/kit-testkit/internal/pins'",
        ].join('\n'),
        // Planted: another package's private module, by name, by a relative path, by a mock.
        'packages/kit-ai/tests/api/bad.test.ts': [
          "import { x } from '../../../kit-core/src/hidden'",
          "vi.mock('../../../kit-core/src/db')",
          "import { x as h } from '../../../kit-core/tests/api/helper'",
        ].join('\n'),
        // An app test: no kit-internal module, the test kit's or another package's.
        'apps/web/tests/api/app.test.ts': [
          "import { x } from '@rocketflare/kit-core/internal/rules'",
          "import { x as i } from '@rocketflare/kit-testkit/integration'",
          "import { x as p } from '@rocketflare/kit-testkit/internal/pins'",
          "const s = await import('../../../../packages/kit-ai/src/secret')",
        ].join('\n'),
        // App source is held to it too; a baselined import is let through.
        'apps/web/src/feature.ts': "import { x } from '@rocketflare/kit-core/internal/rules'",
        'apps/web/tests/api/baselined.test.ts':
          "import { x } from '@rocketflare/kit-core/internal/rules'",
        // Never read: the kit repository's own white-box tests.
        'apps/web/tests/kit-only/white-box.test.ts':
          "import { x } from '../../../../packages/kit-ai/src/secret'",
      }
      for (const [f, text] of Object.entries(files)) write(f, `${text}\n`)
      const { problems, scanned } = testImportProblems(
        root,
        [...Object.keys(files), 'packages/kit-core/tests/api/helper.ts'],
        {},
        new Set(['apps/web/tests/api/baselined.test.ts -> packages/kit-core/src/internal/rules.ts'])
      )
      expect(scanned).toBe(6)
      const internal =
        'an app file imports a kit-internal module of kit-core: use a public entry, move the test to that package, or add a public test kit fixture'
      expect(problems.map(p => `${p.file} ${p.specifier}: ${p.why}`).sort()).toEqual([
        `apps/web/src/feature.ts @rocketflare/kit-core/internal/rules: ${internal}`,
        'apps/web/tests/api/app.test.ts ../../../../packages/kit-ai/src/secret: imports a private module of kit-ai',
        `apps/web/tests/api/app.test.ts @rocketflare/kit-core/internal/rules: ${internal}`,
        'apps/web/tests/api/app.test.ts @rocketflare/kit-testkit/internal/pins: an app test imports a kit-internal test kit module: only its public entries',
        'packages/kit-ai/tests/api/bad.test.ts ../../../kit-core/src/db: leaves its package by a relative path: name the other package',
        'packages/kit-ai/tests/api/bad.test.ts ../../../kit-core/src/hidden: leaves its package by a relative path: name the other package',
        'packages/kit-ai/tests/api/bad.test.ts ../../../kit-core/tests/api/helper: leaves its package by a relative path: name the other package',
      ])
      // By name, a module the package does not export is still refused for what it is.
      write(
        'packages/kit-ai/tests/api/named.test.ts',
        "import { x } from '@rocketflare/kit-core/hidden'\n"
      )
      expect(
        testImportProblems(root, ['packages/kit-ai/tests/api/named.test.ts']).problems.map(
          p => p.why
        )
      ).toEqual(['imports a private module of kit-core'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
