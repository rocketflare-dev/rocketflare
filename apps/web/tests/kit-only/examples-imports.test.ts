/**
 * Every import in kit-examples is one `pnpm examples add` can carry into an app: relative inside
 * the example root it sits in, a row of `EXAMPLE_SPECIFIER_TABLE` that root may use (which the copy
 * rewrites to the app's spelling), a kit package's public subpath, or a library the destination
 * workspace package depends on. Never the app's aliases or contracts package, which only exist once
 * copied, and never another root by a relative path, which the copy would break.
 *
 * Kit-only because it judges this checkout's package; the copy itself and the app's scanners over
 * it are the examples add test's.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { readKitNames } from '@rocketflare/kit-tools/plugins/internal/kit-names'
import { importSpecifiers } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'
import {
  appSpecifierFor,
  EXAMPLE_ROOTS,
  EXAMPLES_DIR,
  EXAMPLES_PACKAGE,
  exampleRootOf,
} from '../../../../packages/kit-tools/src/plugins/examples-copy.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const PKG = path.join(REPO_ROOT, EXAMPLES_DIR)
const CODE = /\.(ts|tsx|mts|mjs)$/
/** The package's own type registrations: in no example root, never copied. */
const OWN_TYPECHECK = 'src/registry.test-d.ts'

const files = ['src', 'tests']
  .filter(dir => existsSync(path.join(PKG, dir)))
  .flatMap(dir =>
    readdirSync(path.join(PKG, dir), { recursive: true, withFileTypes: true })
      .filter(e => e.isFile())
      .map(e => path.relative(PKG, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
  )
  .filter(f => CODE.test(f) && f !== OWN_TYPECHECK)
  .sort()

const kitNames = readKitNames(REPO_ROOT)?.names ?? new Map()
const exportsOf = (dir: string) =>
  JSON.parse(readFileSync(path.join(REPO_ROOT, dir, 'package.json'), 'utf8')) as {
    exports?: Record<string, string>
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
  }
const examplesExports = exportsOf(EXAMPLES_DIR).exports ?? {}

/** The libraries each root's destination workspace package installs. */
const DESTINATION_PACKAGE = {
  web: 'apps/web',
  tests: 'apps/web',
  shared: 'packages/shared',
  cli: 'apps/cli',
  evals: 'apps/evals',
}
const librariesOf = (root: keyof typeof DESTINATION_PACKAGE) => {
  const m = exportsOf(DESTINATION_PACKAGE[root])
  return new Set(Object.keys({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies }))
}

const PROBES = ['', '.ts', '.tsx', '.mts', '.mjs', '/index.ts', '/index.tsx']
const isFile = (abs: string) => statSync(abs, { throwIfNoEntry: false })?.isFile() ?? false
const libraryName = (s: string) =>
  s
    .split('/')
    .slice(0, s.startsWith('@') ? 2 : 1)
    .join('/')
const APP_ONLY = /^(?:@\/|@testkit\/|@kit-app\/|@rocketflare\/shared(?:\/|$))/

/** Why `specifier`, imported by `file` (relative to the package), is not carried, or null. */
function problemOf(file: string, specifier: string): string | null {
  const at = exampleRootOf(file)
  if (!at) return 'the file sits in no example root'
  if (specifier.startsWith('.')) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
    const there = exampleRootOf(target)
    if (!there || there.root !== at.root || there.id !== at.id) {
      return 'leaves its example root by a relative path: use a row of EXAMPLE_SPECIFIER_TABLE'
    }
    return PROBES.some(p => isFile(path.join(PKG, `${target}${p}`))) ? null : 'names no file'
  }
  if (APP_ONLY.test(specifier)) return 'names the app, which a package is compiled without'
  if (specifier.startsWith(`${EXAMPLES_PACKAGE}/`) || specifier === EXAMPLES_PACKAGE) {
    if (!appSpecifierFor(specifier, at.root)) {
      return `is no row of EXAMPLE_SPECIFIER_TABLE a ${at.root} file may use`
    }
    const sub = `.${specifier.slice(EXAMPLES_PACKAGE.length)}`
    return sub in examplesExports ? null : `is not in ${EXAMPLES_DIR}/package.json exports`
  }
  if (appSpecifierFor(specifier, at.root)) return null
  if (specifier.startsWith('@rocketflare/')) {
    return kitNames.has(specifier) ? null : 'is not a kit package public subpath'
  }
  return librariesOf(at.root).has(libraryName(specifier))
    ? null
    : `is a library ${DESTINATION_PACKAGE[at.root]} does not install`
}

describe("kit-examples' imports", () => {
  it('reads the package, and every file sits in an example root', () => {
    expect(files.length).toBeGreaterThan(0)
    expect(kitNames.size).toBeGreaterThan(0)
    expect(files.filter(f => !exampleRootOf(f))).toEqual([])
    expect(EXAMPLE_ROOTS.map(r => r.root).sort()).toEqual([
      'cli',
      'evals',
      'shared',
      'tests',
      'web',
    ])
  })

  it('crosses roots only through the table, and otherwise names the kit or an installed library', () => {
    const problems = files.flatMap(file =>
      importSpecifiers(readFileSync(path.join(PKG, file), 'utf8'), file)
        .map(({ specifier, line }) => ({ specifier, line, problem: problemOf(file, specifier) }))
        .filter(p => p.problem)
        .map(p => `${EXAMPLES_DIR}/${file}:${p.line} '${p.specifier}' ${p.problem}`)
    )
    expect(problems).toEqual([])
  })

  it('refuses what the copy could not carry (fixture)', () => {
    const web = 'src/example-hr/web/server/leave.ts'
    expect(problemOf(web, '../db/schema')).toBeNull()
    expect(problemOf(web, '../../shared/index')).toMatch(/relative path/)
    expect(problemOf(web, '@/example-hr/public')).toMatch(/names the app/)
    expect(problemOf(web, '@rocketflare/shared/example-hr/index')).toMatch(/names the app/)
    expect(problemOf(web, `${EXAMPLES_PACKAGE}/example-hr/shared`)).toBeNull()
    expect(problemOf(web, `${EXAMPLES_PACKAGE}/example-hr/web/server/tools`)).toMatch(/no row/)
    expect(
      problemOf('tests/example-hr/api/x.test.ts', `${EXAMPLES_PACKAGE}/example-hr/web/server/tools`)
    ).toBeNull()
    expect(problemOf(web, '@rocketflare/kit-core/internal/nothing')).toMatch(/public subpath/)
    expect(problemOf(web, 'left-pad')).toMatch(/does not install/)
  })
})
