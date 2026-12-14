/**
 * Where source lives: the app's `apps/web/src`, and each workspace package the kit and its plugins
 * are built as (`packages/kit-<name>/`, `packages/plugin-<id>/`). Every guard that scans source by
 * path reads this module, so a guard written against `apps/web/src` alone cannot miss a file that
 * moved into a package. Moving code into packages changes this one list, not each guard.
 *
 * A package keeps its source in `<dir>/src/` and its entries follow one rule, which the resolvers
 * here and in `./surface.mjs` rely on: `@rocketflare/kit-core` is `packages/kit-core/src/index.ts`
 * and `@rocketflare/kit-core/x` is `packages/kit-core/src/x.ts` (or `x/index.ts`).
 *
 * **A package stands alone.** It is compiled by its own `tsconfig.json`, which knows nothing of the
 * app, so a file in a package may not import the app's aliases (`@/…`, `@testkit/…`, `@rf/…`)
 * nor a relative path that leaves its package; it imports another package by name only.
 * `packageImportProblem` states the rule, and the guards that apply it say which.
 *
 * A checkout with no `packages/kit-*` (every app made before the packages exist) gets the app's
 * source alone from every function here, so the guards behave as they always did.
 *
 * Pure but for reading directory listings (and the parser, loaded at first use).
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

// The parser loads at first use, so the path functions work in a checkout with no node_modules.
const require = createRequire(import.meta.url)

/** The app's source tree, repo-relative. */
export const APP_SOURCE = 'apps/web/src'

/** The workspace folder that holds the packages. */
export const PACKAGES_DIR = 'packages'

/** The two kinds of package, by folder prefix: the kit's blocks and published plugins. */
export const PACKAGE_KINDS = Object.freeze({ kit: 'kit-', plugin: 'plugin-' })

/**
 * The subpaths a plugin package exports (`PLUGIN_SUBPATHS`, `plugins/internal/surface.mjs`) that
 * are Node programs, never loaded by the Worker or the UI bundle: its build tooling and its CLI
 * commands. A module only these reach is Node code (`packages/kit-testkit/checks/config/node-apis.test.ts` leaves it
 * alone); one any other entry also reaches is not.
 */
export const PLUGIN_NODE_SUBPATHS = Object.freeze(['build', 'cli'])

/** The npm scope every workspace package is named under. */
export const PACKAGE_SCOPE = '@rocketflare/'

/** Repo-relative globs over every package's files, for glob-based guards (gate-changed style). */
export const PACKAGE_GLOBS = Object.freeze(
  Object.values(PACKAGE_KINDS).map(prefix => `${PACKAGES_DIR}/${prefix}*/**`)
)

/** The kit packages whose contracts must bundle for the browser and load in the CLI. */
export const CONTRACT_PACKAGES = Object.freeze(['kit-contracts'])

/** The kit packages that hold UI (the design lint reads all of their files). */
export const UI_PACKAGES = Object.freeze(['kit-ui'])

/**
 * The libraries the app and its UI packages share, which must be ONE installed copy: each holds
 * state or identity a second copy would split (React's hooks and contexts, the router's and the
 * query client's contexts, a store, a schema's or an ability's class), or is large enough that a
 * second copy is a real cost (the icons). What kit-ui imports, plus what reaches the UI through
 * the contracts (`@ag-ui/core`). A package declares each as a `peerDependency` (and a dev
 * dependency, for its own typecheck), never a `dependency`. `packages/kit-testkit/checks/config/ui-single-copy.test.ts`
 * holds resolution to one folder; `check-ui-bundle.mjs` counts copies in the built bundle as a
 * second net, because Vite's `resolve.dedupe` hides a second React there.
 */
export const UI_SHARED_LIBRARIES = Object.freeze([
  'react',
  'react-dom',
  'react-router',
  '@tanstack/react-query',
  'zustand',
  'zod',
  '@heroicons/react',
  '@casl/ability',
  '@ag-ui/core',
])

/**
 * The aliases the app configures (`apps/web/tsconfig.json`, `vite.config.ts`, `vitest.config.ts`)
 * and a plugin's surface aliases. None of them exists for a package compiled on its own.
 */
export const APP_ALIASES = Object.freeze(['@/', '@testkit', '@rf'])

const NAME = /^[a-z][a-z0-9-]*$/

/**
 * The package a repo-relative path belongs to: `{ kind, name, id, dir, packageName }`, where `name`
 * is the folder (`kit-core`, `plugin-orders`) and `id` the plugin id for a plugin package
 * (`orders`), or null when the path is not inside one.
 */
export function packageOfPath(rel) {
  if (typeof rel !== 'string') return null
  const p = rel.replaceAll('\\', '/').replace(/^\.\//, '')
  const parts = p.split('/')
  if (parts[0] !== PACKAGES_DIR || parts.length < 2) return null
  const name = parts[1]
  for (const [kind, prefix] of Object.entries(PACKAGE_KINDS)) {
    if (!name.startsWith(prefix)) continue
    const id = name.slice(prefix.length)
    if (!NAME.test(id)) return null
    return {
      kind,
      name,
      id: kind === 'plugin' ? id : name,
      dir: `${PACKAGES_DIR}/${name}`,
      packageName: `${PACKAGE_SCOPE}${name}`,
    }
  }
  return null
}

/**
 * The packages present in a checkout, sorted by folder: `[{ kind, name, id, dir, packageName }]`.
 * `kinds` narrows to `['kit']` or `['plugin']`. A folder without a `package.json` is still listed:
 * a half-made package is exactly what a guard must see.
 */
export function listPackages(repoRoot, { kinds = Object.keys(PACKAGE_KINDS) } = {}) {
  const abs = path.join(repoRoot, PACKAGES_DIR)
  if (!fs.existsSync(abs)) return []
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => packageOfPath(`${PACKAGES_DIR}/${e.name}/x`))
    .filter(p => p && kinds.includes(p.kind))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The source roots every source scan walks, repo-relative: `apps/web/src`, then each package's
 * `src/`. `kinds` as `listPackages`.
 */
export function sourceRoots(repoRoot, { kinds } = {}) {
  return [APP_SOURCE, ...listPackages(repoRoot, { kinds }).map(p => `${p.dir}/src`)]
}

/**
 * The repo path (no extension) a package-name specifier names, by the entry rule above, or null
 * for any other specifier. `@rocketflare/shared` is not a kit package and is left to its own
 * `exports` map.
 */
export function packageSpecifierTarget(specifier) {
  if (typeof specifier !== 'string' || !specifier.startsWith(PACKAGE_SCOPE)) return null
  const [name, ...rest] = specifier.slice(PACKAGE_SCOPE.length).split('/')
  const pkg = packageOfPath(`${PACKAGES_DIR}/${name}/x`)
  if (!pkg) return null
  return `${pkg.dir}/src/${rest.length > 0 ? rest.join('/') : 'index'}`
}

/** True when `specifier` is one of the app's aliases (`@/x`, `@testkit/x`, `@rf`, `@rf/x`). */
export function isAppAlias(specifier) {
  if (typeof specifier !== 'string') return false
  return APP_ALIASES.some(a =>
    a.endsWith('/') ? specifier.startsWith(a) : specifier === a || specifier.startsWith(`${a}/`)
  )
}

/**
 * True when a repo-relative path is one of a package's tests (`packages/<name>/tests/…`). A
 * package's tests are compiled and run by the app that collects them (their host), not by the
 * package's own `tsconfig.json`.
 */
export function isPackageTest(rel) {
  const pkg = packageOfPath(rel)
  return (
    Boolean(pkg) && rel.replaceAll('\\', '/').replace(/^\.\//, '').startsWith(`${pkg.dir}/tests/`)
  )
}

/**
 * Why `importer` (repo-relative, inside a package) may not import `specifier`, or null when it
 * may. Two rules: no app alias, and no relative path that leaves the importer's package. A
 * package's test may name the app it runs in (`@/…`), its host, and no other alias of the app
 * (the test kit by its package name). A file outside every package is never this rule's business.
 */
export function packageImportProblem(importer, specifier) {
  const pkg = packageOfPath(importer)
  if (!pkg || typeof specifier !== 'string') return null
  if (specifier.startsWith('@/') && isPackageTest(importer)) return null
  if (isAppAlias(specifier)) {
    return (
      `imports '${specifier}', an alias of the app: a package is compiled without the app, ` +
      `so import another package by its name (${PACKAGE_SCOPE}kit-…), never the app`
    )
  }
  if (specifier.startsWith('.')) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
    if (target !== pkg.dir && !target.startsWith(`${pkg.dir}/`)) {
      return (
        `imports '${specifier}', which leaves ${pkg.dir}/ (${target}): import another package ` +
        `by its name (${PACKAGE_SCOPE}kit-…), never by a relative path`
      )
    }
  }
  return null
}

/**
 * Every module specifier a source names, with its line: static imports and re-exports (type-only
 * ones included: a package compiled alone fails on those too) and `import()` of a literal.
 */
export function importSpecifiers(code, fileName = 'x.ts') {
  const { parseSync } = require('oxc-parser')
  const result = parseSync(fileName, code, { sourceType: 'module' })
  const lineOf = offset => code.slice(0, offset).split('\n').length
  const out = []
  for (const i of result.module.staticImports) out.push(i.moduleRequest)
  for (const e of result.module.staticExports) {
    for (const entry of e.entries) if (entry.moduleRequest) out.push(entry.moduleRequest)
  }
  for (const d of result.module.dynamicImports) {
    const text = code.slice(d.moduleRequest.start, d.moduleRequest.end)
    const literal = /^(['"`])([^'"`$]*)\1$/.exec(text)
    if (literal) out.push({ value: literal[2], start: d.moduleRequest.start })
  }
  return out.map(r => ({ specifier: r.value, line: lineOf(r.start) }))
}

/**
 * A Vite (and so vitest) plugin that fails the build, the dev server's load and a test's import
 * when a file in a package names the app's alias or a relative path out of its package. It reads
 * the file's own specifiers before any alias applies: Vite resolves `resolve.alias` natively, so
 * a resolve hook never sees `@/x`. `repoRoot` is absolute. A checkout with no packages never
 * reaches the check.
 */
export function packageBoundaryPlugin(repoRoot) {
  // Both spellings: a bundler reports real paths (`/private/var/…` for `/var/…` on macOS).
  const roots = [...new Set([path.resolve(repoRoot), fs.realpathSync(path.resolve(repoRoot))])]
  const relOf = file =>
    roots
      .map(r => path.relative(r, file).split(path.sep).join('/'))
      .find(rel => !rel.startsWith('..')) ?? null
  return {
    name: 'rocketflare:package-boundary',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replace(/[?#].*$/, '')
      if (id.startsWith('\0') || !/\.[cm]?[jt]sx?$/.test(file)) return null
      const rel = relOf(file)
      if (!rel || rel.split('/').includes('node_modules')) return null
      if (!packageOfPath(rel)) return null
      const problems = importSpecifiers(code, file)
        .map(s => ({ ...s, problem: packageImportProblem(rel, s.specifier) }))
        .filter(s => s.problem)
      if (problems.length === 0) return null
      throw new Error(problems.map(p => `${rel}:${p.line} ${p.problem}`).join('\n'))
    },
  }
}

// ---------------------------------------------------------------- each package's own typecheck

/** The command each package's `typecheck` script starts with: its own `tsconfig.json`. */
const OWN_TYPECHECK = /^tsc --noEmit(?: -p tsconfig\.json)?(?:\s*&&|$)/

/** `tsconfig.json` text as JSON: comments and trailing commas allowed, as `tsc` allows them. */
function readJsonc(text) {
  const stripped = text
    .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, str) => str ?? '')
    .replace(/,(\s*[}\]])/g, '$1')
  return JSON.parse(stripped)
}

const leavesDir = p => typeof p === 'string' && (p.startsWith('..') || path.isAbsolute(p))

/**
 * Why the gate's `typecheck` step (`pnpm -r typecheck`, which runs each workspace package's
 * `typecheck` script and silently skips a package without one) would not typecheck a package on
 * its own, or would typecheck it with the app's help. One line per problem, `[]` when it stands
 * alone:
 *
 * - its `package.json` `typecheck` script starts with `tsc --noEmit` over its own `tsconfig.json`;
 * - its `tsconfig.json` has no `paths` and no `baseUrl` (no alias, so `@/x` cannot resolve), an
 *   explicit `types` list (no ambient types arrive from the app's `@types`), every `include`,
 *   `files` and `references` entry inside the package, and an `extends` that is not the app's.
 */
export function packageTypecheckProblems(repoRoot, pkg) {
  const out = []
  const at = rel => path.join(repoRoot, pkg.dir, rel)
  if (!fs.existsSync(at('package.json'))) return [`${pkg.dir}: no package.json`]
  const manifest = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'))
  const script = manifest.scripts?.typecheck
  if (typeof script !== 'string' || !OWN_TYPECHECK.test(script.trim())) {
    out.push(
      `${pkg.dir}/package.json: scripts.typecheck must start with \`tsc --noEmit\` over its own ` +
        `tsconfig.json (it is ${script === undefined ? 'missing' : `'${script}'`}), or ` +
        '`pnpm -r typecheck` skips the package'
    )
  }
  if (!fs.existsSync(at('tsconfig.json'))) return [...out, `${pkg.dir}: no tsconfig.json`]
  const config = readJsonc(fs.readFileSync(at('tsconfig.json'), 'utf8'))
  const options = config.compilerOptions ?? {}
  const file = `${pkg.dir}/tsconfig.json`
  if (options.paths) out.push(`${file}: compilerOptions.paths is an alias a package may not have`)
  if (options.baseUrl) out.push(`${file}: compilerOptions.baseUrl resolves bare names in a folder`)
  if (!Array.isArray(options.types)) {
    out.push(`${file}: compilerOptions.types must be an explicit list ([] for a neutral package)`)
  }
  for (const key of ['include', 'files']) {
    for (const entry of config[key] ?? []) {
      if (leavesDir(entry)) out.push(`${file}: ${key} '${entry}' is outside the package`)
    }
  }
  for (const ref of config.references ?? []) {
    if (leavesDir(ref?.path)) out.push(`${file}: references '${ref.path}' is outside the package`)
  }
  for (const base of [config.extends ?? []].flat()) {
    const target = path.posix.normalize(path.posix.join(pkg.dir, base))
    if (target.startsWith('apps/')) out.push(`${file}: extends '${base}', the app's own config`)
  }
  return out
}

/** `packageTypecheckProblems` over every package in the checkout. */
export function allPackageTypecheckProblems(repoRoot) {
  return listPackages(repoRoot).flatMap(pkg => packageTypecheckProblems(repoRoot, pkg))
}

/**
 * The folder `name` is installed in as seen from `fromDir` — Node's walk up the `node_modules`
 * folders, ignoring `exports` — as a real path (pnpm links resolved), or null when none has it.
 */
export function installedCopy(fromDir, name) {
  let dir = path.resolve(fromDir)
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate)
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

/**
 * Why a shared library would load twice in the app's UI: for every workspace package under
 * `packages/` that declares one of `libraries` (any dependency field), where it resolves from the
 * package's folder must be where it resolves from the app's (`apps/web`); and a UI package
 * (`UI_PACKAGES`) declares it as a peer, never a `dependency`. One line per problem, `[]` when
 * every library has one copy. A checkout with no package has nothing to check.
 */
export function singleCopyProblems(repoRoot, { libraries = UI_SHARED_LIBRARIES, appDir } = {}) {
  const app = appDir ?? path.join(repoRoot, path.dirname(APP_SOURCE))
  const root = path.join(repoRoot, PACKAGES_DIR)
  if (!fs.existsSync(root)) return []
  const out = []
  const dirs = fs
    .readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(root, e.name, 'package.json')))
    .map(e => e.name)
    .sort()
  for (const name of dirs) {
    const dir = path.join(root, name)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const fields = ['dependencies', 'peerDependencies', 'devDependencies', 'optionalDependencies']
    const declared = libraries.filter(lib => fields.some(f => manifest[f]?.[lib] !== undefined))
    const rel = `${PACKAGES_DIR}/${name}`
    for (const lib of declared) {
      const fromApp = installedCopy(app, lib)
      const fromPackage = installedCopy(dir, lib)
      if (fromPackage !== fromApp) {
        const where = p => (p ? path.relative(fs.realpathSync(repoRoot), p) || '.' : 'nowhere')
        out.push(
          `${rel}: ${lib} resolves to ${where(fromPackage)}, the app's to ${where(fromApp)} — two copies in the UI`
        )
      }
      if (UI_PACKAGES.includes(name) && manifest.dependencies?.[lib] !== undefined) {
        out.push(`${rel}/package.json: ${lib} is a dependency; make it a peerDependency`)
      }
    }
  }
  return out
}
