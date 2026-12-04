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
 *   `@testkit/unit`, the conformance suites, `fixtures/`, the setup files), never `internal/`.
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

/** A test file, or a helper beside tests: what this rule reads. */
const IN_SCOPE = [
  /^packages\/kit-[a-z-]+\/tests\//,
  /^apps\/(?:web|cli|evals)\/tests\//,
  /^apps\/web\/src\/plugins\/[^/]+\/tests\//,
]
const isScanned = (f: string) =>
  IN_SCOPE.some(re => re.test(f)) &&
  !f.startsWith('apps/web/tests/kit-only/') &&
  /\.(?:ts|tsx|mts)$/.test(f)

/**
 * An import the rule allows by name, with the reason. Shrink this list; never grow it to make a
 * red check green.
 */
const EXCEPTIONS: Record<string, string> = {
  'apps/web/tests/api/schema-supplements.test.ts -> packages/kit-agents/src/supplements.ts':
    'the SQL supplements move to kit-tools in their own slice, which owns this test and the module',
}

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
export function testImportProblems(
  repoRoot: string,
  files: readonly string[],
  exceptions: Record<string, string> = {}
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
    const { problems, checked, scanned } = testImportProblems(REPO_ROOT, tracked(), EXCEPTIONS)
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
        // An app test: a kit-internal module of kit-core is allowed, the test kit's is not.
        'apps/web/tests/api/app.test.ts': [
          "import { x } from '@rocketflare/kit-core/internal/rules'",
          "import { x as i } from '@rocketflare/kit-testkit/integration'",
          "import { x as p } from '@rocketflare/kit-testkit/internal/pins'",
          "const s = await import('../../../../packages/kit-ai/src/secret')",
        ].join('\n'),
        // Never read: the kit repository's own white-box tests.
        'apps/web/tests/kit-only/white-box.test.ts':
          "import { x } from '../../../../packages/kit-ai/src/secret'",
      }
      for (const [f, text] of Object.entries(files)) write(f, `${text}\n`)
      const { problems, scanned } = testImportProblems(root, [
        ...Object.keys(files),
        'packages/kit-core/tests/api/helper.ts',
      ])
      expect(scanned).toBe(4)
      expect(problems.map(p => `${p.file} ${p.specifier}: ${p.why}`).sort()).toEqual([
        'apps/web/tests/api/app.test.ts ../../../../packages/kit-ai/src/secret: imports a private module of kit-ai',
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
