/**
 * A package test reads only the test kit's fixture app (kit 1.6; `.claude/rules/kit/testing.md`,
 * "Package tests over the fixture app"; `.claude/rules/kit-maintainer.md`, "Package tests run over
 * the fixture app").
 *
 * A kit package's tests (`packages/kit-*\/tests/**`) prove the package over the fixture app
 * (`packages/kit-testkit/kit-app/`, a snapshot of the kit's scaffold), never over the
 * checkout's app: so they may be run against any app's edited package and still mean what they
 * meant in the kit. The rules, by file:
 *
 * 1. No package test names the checkout's app: no `@/…`, no `@rocketflare/shared…`, no
 *    `@testkit/…` (an import, a re-export, an `import()` or a `vi.mock` target). It names the
 *    fixture as `@kit-app/<module>` and the test kit by its package name.
 * 2. In a package that runs over the fixture app (`FIXTURE_APP_PACKAGES`), no file it reads or
 *    imports by a relative path leaves the package for anything but the test kit: a claim about
 *    the checkout is kit-only (`apps/web/tests/kit-only/`). A read is a path resolved against the
 *    file's own place: the string arguments of a call or `new` that also names `__dirname`,
 *    `__filename` or `import.meta` (`path.resolve(__dirname, '../../../..', 'apps/web')`,
 *    `new URL('../x', import.meta.url)`), joined in order; an import is a relative specifier (an
 *    import, a re-export, an `import()` or a `vi.mock` target). A relative path that is fixture
 *    text (a source written into a temporary tree, an argument to the function under test) is
 *    neither. What it cannot see: a path joined onto a root computed elsewhere.
 * 3. Every kit package runs over the fixture app (kit 1.6: `FIXTURE_APP_PACKAGES` names each but
 *    kit-evals, whose tests run in `apps/evals` and name no app module), and no kit package's test
 *    names the checkout's app. The baseline of files not yet moved is gone with the last of them.
 * 4. No package test and no test kit source calls the migrator without naming its folder:
 *    `runMigrations` falls back to `./migrations`, the app's own folder when the run's cwd is
 *    `apps/web`, so a package test would migrate the fixture's database with an app's migrations.
 *    The test kit's `runTestMigrations` names the run's folder (the fixture app's in a package run).
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'
import { FIXTURE_APP_PACKAGES } from '../../../../packages/kit-tools/src/gate/test-tiers.mjs'
import { importSpecifiers } from '../../../../packages/kit-tools/src/repository/source-roots.mjs'

const REPO = path.resolve(__dirname, '../../../..')

const APP_SPECIFIER = /^(@\/|@testkit\/|@rocketflare\/shared(\/|$))/
const MOCKED = /vi\.(?:mock|doMock|importActual|unmock|doUnmock)\(\s*(['"])([^'"]+)\1/g

const kitPackages = readdirSync(path.join(REPO, 'packages'), { withFileTypes: true })
  .filter(e => e.isDirectory() && e.name.startsWith('kit-'))
  .map(e => e.name)
  .sort()

function testFiles(id: string): string[] {
  const dir = path.join(REPO, 'packages', id, 'tests')
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter(e => e.isFile() && /\.(ts|tsx|mts)$/.test(e.name))
      .map(e => path.relative(REPO, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort()
  } catch {
    return []
  }
}

/** The app specifiers a test file names. */
function appSpecifiers(rel: string, text: string): string[] {
  let specs: string[] = []
  try {
    specs = importSpecifiers(text, rel).map(s => s.specifier)
  } catch {
    return []
  }
  for (const m of text.matchAll(MOCKED)) specs.push(m[2] as string)
  return [...new Set(specs.filter(s => APP_SPECIFIER.test(s)))]
}

type Node = { type: string; [key: string]: unknown }

/** True when `node` names the file's own place: `__dirname`, `__filename` or `import.meta`. */
function anchored(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const n = node as Node
  if (n.type === 'Identifier' && (n.name === '__dirname' || n.name === '__filename')) return true
  if (n.type === 'MetaProperty') return true
  return Object.values(n).some(v => (Array.isArray(v) ? v.some(anchored) : anchored(v)))
}

/** A string argument's text: a literal, or a template with no expression; else null. */
function stringOf(node: Node): string | null {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  const quasis = node.quasis as { value: { cooked: string } }[] | undefined
  if (node.type === 'TemplateLiteral' && quasis?.length === 1)
    return quasis[0]?.value.cooked ?? null
  return null
}

/** Each path a file resolves against its own place (see rule 2), as written. */
function anchoredPaths(rel: string, text: string): string[] {
  const out: string[] = []
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n)
      return
    }
    const n = node as Node
    if ((n.type === 'CallExpression' || n.type === 'NewExpression') && anchored(n.arguments)) {
      const parts = (n.arguments as Node[]).map(stringOf).filter((s): s is string => s !== null)
      if (parts[0]?.startsWith('../')) out.push(path.posix.join(...parts))
    }
    for (const v of Object.values(n)) if (v && typeof v === 'object') visit(v)
  }
  visit(parseSync(rel, text, { sourceType: 'module' }).program)
  return out
}

/** The relative paths `text` reads or imports (rule 2) that resolve outside its package and the test kit. */
function readsOutside(rel: string, text: string): string[] {
  const pkg = rel.split('/').slice(0, 2).join('/')
  const specifiers = [
    ...importSpecifiers(text, rel).map(s => s.specifier),
    ...[...text.matchAll(MOCKED)].map(m => m[2] as string),
  ].filter(s => s.startsWith('../'))
  const out: string[] = []
  for (const written of [...anchoredPaths(rel, text), ...specifiers]) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), written))
    if (target === pkg || target.startsWith(`${pkg}/`)) continue
    if (target.startsWith('packages/kit-testkit/')) continue
    out.push(written)
  }
  return [...new Set(out)]
}

const violators: Record<string, string[]> = {}
const outside: Record<string, string[]> = {}
for (const id of kitPackages) {
  for (const rel of testFiles(id)) {
    const text = readFileSync(path.join(REPO, rel), 'utf8')
    const specs = appSpecifiers(rel, text)
    if (specs.length) violators[id] = [...(violators[id] ?? []), rel]
    if (FIXTURE_APP_PACKAGES.includes(id)) {
      const reads = readsOutside(rel, text)
      if (reads.length) outside[rel] = reads
    }
  }
}

describe('package tests read only the fixture app', () => {
  it('no package over the fixture app names the checkout’s app', () => {
    const found = Object.fromEntries(
      FIXTURE_APP_PACKAGES.filter(id => violators[id]).map(id => [id, violators[id]])
    )
    expect(found).toEqual({})
  })

  it('no package over the fixture app reads a file outside its package and the test kit', () => {
    expect(outside).toEqual({})
  })

  it('rule 2 counts a path resolved against the file and a relative import, never fixture text', () => {
    const rel = 'packages/kit-x/tests/config/a.test.ts'
    const text = [
      "import { b } from '../../../kit-y/src/b'",
      "const ROOT = path.resolve(__dirname, '../../../..')",
      "const WEB = path.join(import.meta.dirname, '../../../..', 'apps/web')",
      "const own = path.resolve(__dirname, '../../src')",
      "const kit = new URL('../../../kit-testkit/kit-app', import.meta.url)",
      "write('a.ts', \"import { db } from '../../../apps/web/src/db/client'\")",
      "expect(problem(FILE, '../../../../apps/web/src/x')).toBe(null)",
      "write('b.ts', \"export const f = path.join(__dirname, '../../../../migrations/x.sql')\")",
    ].join('\n')
    expect(readsOutside(rel, text).sort()).toEqual(
      ['../../../kit-y/src/b', '../../../..', '../../../../apps/web'].sort()
    )
  })

  it('every kit package runs over the fixture app, kit-evals aside', () => {
    expect(
      kitPackages.filter(id => id !== 'kit-evals' && !FIXTURE_APP_PACKAGES.includes(id))
    ).toEqual([])
  })

  it('no kit package’s test names the checkout’s app', () => {
    expect(violators).toEqual({})
  })

  it('no package test or test kit source runs the migrator over the working directory', () => {
    const files = [
      ...kitPackages.flatMap(testFiles),
      ...readdirSync(path.join(REPO, 'packages/kit-testkit/src'), {
        recursive: true,
        withFileTypes: true,
      })
        .filter(e => e.isFile() && /\.(ts|tsx|mts)$/.test(e.name))
        .map(e => path.relative(REPO, path.join(e.parentPath, e.name)).split(path.sep).join('/')),
    ]
    const bare: string[] = []
    for (const rel of files) {
      for (const call of migratorCalls(readFileSync(path.join(REPO, rel), 'utf8'))) {
        if (!call.includes('migrationsFolder')) bare.push(rel)
      }
    }
    expect(bare).toEqual([])
  })

  it('rule 4 sees a call with no folder and passes one that names it', () => {
    expect(
      migratorCalls(
        'await runMigrations(url, { quiet: true })\nawait runMigrations(url, {\n  migrationsFolder: dir,\n})'
      )
    ).toEqual([
      'runMigrations(url, { quiet: true })',
      'runMigrations(url, {\n  migrationsFolder: dir,\n})',
    ])
  })
})

/** Each `runMigrations(…)` call's text, its arguments balanced by parentheses. */
function migratorCalls(text: string): string[] {
  const calls: string[] = []
  for (const m of text.matchAll(/\brunMigrations\(/g)) {
    let depth = 0
    let end = m.index
    for (let i = m.index + 'runMigrations'.length; i < text.length; i++) {
      if (text[i] === '(') depth++
      else if (text[i] === ')' && --depth === 0) {
        end = i + 1
        break
      }
    }
    const call = text.slice(m.index, end)
    // A definition or an import names the function without calling it.
    if (!/^runMigrations\(\s*(databaseUrl: string|\))/.test(call)) calls.push(call)
  }
  return calls
}
