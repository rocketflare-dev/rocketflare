/**
 * The boundary lint over the future kit packages (docs/plans/hybrid-kit-1-0.md §18, Phase A step
 * 2). It reads every file in scope, places it with the package map (`./kit-packages.mjs`), parses
 * its imports with `oxc-parser`, resolves each one, and reports the edges the 1.0 layout forbids:
 *
 * - `shell`      a package importing the app's shell (routes, pages, assembly files, domains, the
 *                plugin barrels) — or a plugin's tree doing so;
 * - `upward`     a package importing a package later in `KIT_PACKAGES` (the order is lowest first);
 * - `plugin`     a package importing an installed plugin's tree, or one plugin importing another;
 * - `cloudflare` a `cloudflare:*` module, or a Cloudflare global type (`R2Bucket`, `Cloudflare.Env`,
 *                `Env`, `DurableObjectState`…), used outside `kit-platform-cloudflare` and outside
 *                the shell (plan §8.13);
 * - `cloudflare-alias` the same, reached by importing a type that carries a Cloudflare type
 *                (`AiEnv`, `JobsQueue`): it goes once the carrying type is made structural;
 * - `binding-read` not an import edge: a package file reading a binding off `env` (below). Its own
 *                baseline, so moving a carrier type onto the registry never hides the work.
 * - `internal`   an import from outside a package into a module of it the importer may not reach
 *                (`PACKAGE_ENTRIES` and `INTERNAL_ENTRIES` in `./kit-packages.mjs`): a private
 *                module (on neither list) from anywhere; a kit-internal one from the shell, a
 *                domain or a plugin; a public one from a plugin when it is not a declared plugin
 *                entry (`isDeclaredForPlugins`). Phase B exports only the listed modules, so such
 *                an import would not resolve after the move. Its own baseline, like `context`, so
 *                the package-level counts never move with it. An installed plugin's crossings are
 *                listed, never ratcheted (no published plugin's crossing is recorded since 1.0).
 *
 * **Type-only imports count.** A type import is still a dependency between packages: the move
 * gives each package its own `tsc --noEmit`, and a type from a later package or the shell will not
 * resolve there. Each edge says whether it is type-only, so the report can show how much of a
 * crossing is types alone (usually the cheapest kind to fix).
 *
 * **Cloudflare global types, soundly.** Bindings are ambient globals, so no import names them. The
 * set of Cloudflare-only names is DERIVED: every top-level name `worker-configuration.d.ts`
 * declares, minus every name the standard TypeScript libraries declare (`lib.*.d.ts`, read from
 * `typescript6`) and the names `@types/node` declares globally. A file references one when a type
 * reference, a `typeof`, a `new`, a call or a member access starts with that name and the file
 * neither imports nor declares it (any declaration of the name anywhere in the file counts as
 * shadowing it, which can only under-report). A Cloudflare type reached through an alias is
 * followed too: an exported type alias or interface whose body names a Cloudflare global, or
 * another such export, CARRIES it (`AppBindings`, which is `Cloudflare.Env`), and every file
 * importing or re-exporting a carrying name is flagged as `<file>#<name>` (`carriers`). What is
 * not followed: a carrying type reached through a value's inferred type, or through a namespace
 * import (`import * as t` then `t.AppBindings`).
 *
 * **Binding reads, a second ratchet.** Kit code types `env` with the registry's
 * `RegisteredBindings`, which names no Cloudflare type, so the alias rule stops seeing a file that
 * merely passes `env` along, rightly. What is still platform work is a package file that READS a
 * binding off it: `env.JOBS_QUEUE`, `c.env.FILES`, `const { AI } = env`, `Pick<AppBindings, 'AI'>`.
 * Each is recorded per file and binding (`bindingReads`) and ratcheted in its own baseline
 * (`BINDING_BASELINE_FILE`). Without a type checker this is a rule about NAMES, so it is stated
 * with its errors:
 *
 * - a binding is a non-string member of the generated `Env` (`worker-configuration.d.ts`) or of a
 *   type in the app's `src/env.ts` (`HYPERDRIVE`): a `[vars]` string read off `env` is config, not
 *   a binding, and is not counted;
 * - a bindings object is an identifier named `env` or `bindings` or ending in `Env`/`Bindings`, or
 *   a member named `env` (`c.env`, `ctx.env`, `this.env`), never `process.env`; casts, `!` and
 *   parentheses around it are seen through;
 * - a type test (`type-tests/`, `*.test-d.ts`) reads none: it is compiled, never run;
 * - a read is a member access of a binding name on such an object (optional chaining included), a
 *   destructuring of one from it (a declaration, an assignment, or a parameter whose type is a name
 *   ending in `Env`/`Bindings`), or, type-only, `Pick<X, 'NAME'>` / `X['NAME']` where X is such a
 *   name;
 * - a computed key off a `.env` member (`c.env[target.binding]`) is a read of any binding, recorded
 *   as `[computed]`; a bare `env[key]` is not (Node code indexes `process.env` copies that way).
 *
 * It misses a bindings object under another name (`const e = c.env; e.FILES`), a computed key off
 * a bare identifier, a binding supplied rather than read (`createTestEnv({ AI: stub })`), and a
 * structural parameter type (`env: { FILES?: R2Bucket }`: the `cloudflare` rule sees its
 * `R2Bucket`, this one its `env.FILES`); it flags a binding NAME read off an unrelated object
 * that happens to be named `env`, and a write (`env.FILES = x`). Shell files and
 * `kit-platform-cloudflare` may read bindings. A plugin may read the bindings its own
 * `plugin.json` declares (`bindings[].binding`), which reach it only through `ctx.env`, so those
 * are never counted; its reads of a kit binding are, and are ratcheted only when the kit vendors
 * it, like its edges.
 *
 * **The ratchet.** Existing violations are recorded in a committed baseline, one edge per line. A
 * violation not in it fails; a baseline line that no longer occurs also fails, so a PR that fixes
 * an edge records the fix and the file only ever shrinks. `--update` rewrites it. A file that no
 * glob classifies, or that two groups claim, always fails: it is never baselined. The binding
 * reads follow the same rules in their own file.
 *
 * Pure but for reading files; no type checker (`typescript` is never imported for its API).
 */

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'
import {
  bindingNames,
  pluginBindings,
  readBindings,
  WORKER_TYPES_FILE,
} from '../../packages/kit-tools/src/plugins/binding-reads.mjs'
import {
  isDeclaredForPlugins,
  PLUGIN_REGISTRY_FILE,
  PLUGIN_REGISTRY_MODULES,
  pluginIdOfPath,
  unalias,
} from '../../packages/kit-tools/src/plugins/internal/surface.mjs'
import { appDomainIds, DOMAIN_ROOTS } from '../../packages/kit-tools/src/plugins/internal/units.mjs'
import {
  pluginSurfaces,
  readManifest,
} from '../../packages/kit-tools/src/repository/internal/manifest.mjs'
import {
  listPackages,
  packageImportProblem,
  packageOfPath,
  packageSpecifierTarget,
} from '../../packages/kit-tools/src/repository/source-roots.mjs'
import { isVendored } from '../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import {
  entryTier,
  exportsDrift,
  IGNORED,
  INTERNAL_ENTRIES,
  isOwnHostFile,
  KIT_PACKAGES,
  movedPackages,
  PACKAGE_ENTRIES,
  PACKAGE_ROOTS,
  placeInPackage,
  SCOPE,
  SHELL,
  SPLIT,
  subpathOf,
  subpathTier,
} from './kit-packages.mjs'

// Binding names and reads live in `./binding-reads.mjs`, shared with `pnpm plugin check`.
export {
  APP_ENV_FILE,
  bindingNames,
  DYNAMIC_BINDING,
  pluginBindings,
  WORKER_TYPES_FILE,
} from '../../packages/kit-tools/src/plugins/binding-reads.mjs'

export const BASELINE_FILE = 'scripts/kit-boundaries-baseline.txt'
export const BINDING_BASELINE_FILE = 'scripts/kit-boundaries-bindings-baseline.txt'
/**
 * A type test: a file under a `type-tests/` folder or named `*.test-d.ts`, compiled by a program
 * and never run. Its imports are edges like any file's; what it "reads" off a bindings type is
 * an assertion about the registry, not a binding read.
 */
export const isTypeTest = file => /(^|\/)type-tests\//.test(file) || /\.test-d\.tsx?$/.test(file)

/** The kind of a binding-read line, kept out of `KINDS`: a read is not an import edge. */
export const BINDING_READ = 'binding-read'
export const PLATFORM_PACKAGE = 'kit-platform-cloudflare'

export const CONTEXT_BASELINE_FILE = 'scripts/kit-boundaries-contexts-baseline.txt'
/**
 * The kind of an import from one context of a package to a LATER context of the same package. Kept
 * out of `KINDS` and out of `violations`, like a binding read: it is ratcheted in its own baseline,
 * so the package-level counts never move when a package gains contexts.
 */
export const CONTEXT = 'context'

export const INTERNAL_BASELINE_FILE = 'scripts/kit-boundaries-internal-baseline.txt'
/**
 * The kind of an import from outside a package into a module of it the importer may not reach.
 * Kept out of `KINDS` and out of `violations`, like a context crossing: its own baseline.
 */
export const INTERNAL = 'internal'

/**
 * Whether a plugin may import `file`: the one rule, defined in `./surface.mjs` (it ships with
 * `pnpm plugin check`; this file is the kit's only) and re-exported here for the lint's readers.
 */
export { isDeclaredForPlugins } from '../../packages/kit-tools/src/plugins/internal/surface.mjs'

/** The violation kinds, in report order. */
export const KINDS = Object.freeze(['shell', 'upward', 'plugin', 'cloudflare', 'cloudflare-alias'])

const CODE_FILE = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/
/** Probed in TypeScript's order for a specifier written without an extension. */
const PROBES = [
  '',
  '.ts',
  '.tsx',
  '.d.ts',
  '.mts',
  '.mjs',
  '.js',
  '.jsx',
  '/index.ts',
  '/index.tsx',
  '/index.mts',
  '/index.mjs',
  '/index.js',
]

// ---------------------------------------------------------------- the map

/**
 * The map compiled for matching: `{ id, kind, rank, include, exclude }` per group. `kind` is
 * `package` or `shell`; `rank` is the package's index in `KIT_PACKAGES` (the shell has none).
 *
 * **A moved package** (`packages/<id>/package.json` exists in the checkout at `repoRoot`, or `id`
 * is in `moved`) is claimed by its folder alone: its globs claim nothing (`include` is empty) and
 * are kept as `old`, the paths its files left, where only a stub may stand (`classifyFile`).
 * Without `repoRoot` or `moved`, nothing has moved: the map never reads a tree it was not handed.
 *
 * **Contexts** claim folders of the package's tree after the move (`folders`, paths under `src/`),
 * so the same claim judges a moved file by where it sits and an unmoved one by where
 * `movedPathOf` (through `roots`) puts it.
 */
export function compileMap({
  packages = KIT_PACKAGES,
  shell = SHELL,
  repoRoot,
  moved,
  roots = PACKAGE_ROOTS,
} = {}) {
  const movedIds = moved ?? (repoRoot === undefined ? new Set() : movedPackages(repoRoot, packages))
  const globs = files => ({
    include: files.filter(g => !g.startsWith('!')).map(globToRegExp),
    exclude: files.filter(g => g.startsWith('!')).map(g => globToRegExp(g.slice(1))),
  })
  const compile = (group, kind, rank) => {
    const gone = kind === 'package' && movedIds.has(group.id)
    return {
      id: group.id,
      kind,
      rank,
      ...(gone
        ? { include: [], exclude: [], moved: true, old: globs(group.files) }
        : globs(group.files)),
      ...(group.contexts && {
        contexts: group.contexts.map((c, i) => ({ id: c.id, rank: i, folders: c.folders })),
        place: file => placeInPackage(group.id, file, roots),
      }),
    }
  }
  return [...packages.map((p, i) => compile(p, 'package', i)), compile(shell, 'shell', null)]
}

const matches = (g, file) =>
  g.include.some(re => re.test(file)) && !g.exclude.some(re => re.test(file))

/**
 * True when `rel` (a path under a package's `src/`) is in a context's claim: a folder (`chat/`, or
 * `''` for the whole tree) holds everything under it, a file only itself.
 */
const inFolders = (folders, rel) =>
  rel !== null && folders.some(f => (f === '' || f.endsWith('/') ? rel.startsWith(f) : rel === f))

/** The one context of a package with contexts that claims the file, or an error. */
function contextOf(group, file) {
  const rel = group.place(file)
  const hits = group.contexts.filter(c => inFolders(c.folders, rel))
  if (hits.length === 1) return { context: hits[0].id, contextRank: hits[0].rank }
  return {
    error: hits.length === 0 ? `in no ${group.id} context` : `in two ${group.id} contexts`,
    claims: hits.map(c => ({ group: `${group.id}/${c.id}` })),
  }
}

const inScope = (file, scope) =>
  scope.some(s => (s.endsWith('/') ? file.startsWith(s) : file === s))

/**
 * A stub left at an old path: a file whose whole content re-exports ONE kit package module by
 * name, `{ specifier, package, subpath }`, or null. The rule: it parses, it holds at least one
 * statement, every statement is `export * from` (or `export type * from`) or a re-export list
 * (`export { default } from`), at least one is `export *`, and all name the same specifier,
 * `@rocketflare/kit-<x>[/<subpath>]`. Comments are free. Anything else (a declaration, an import,
 * `export * as ns`, a second specifier, a relative path) is not a stub.
 */
export function stubTarget(file, text) {
  if (!CODE_FILE.test(file)) return null
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0 || program.body.length === 0) return null
  const sources = new Set()
  let star = false
  for (const st of program.body) {
    if (st.type === 'ExportAllDeclaration' && !st.exported) star = true
    else if (st.type !== 'ExportNamedDeclaration' || !st.source || st.declaration) return null
    sources.add(st.source.value)
  }
  if (!star || sources.size !== 1) return null
  const [specifier] = sources
  // A kit package by name (`./source-roots.mjs`): `packages/kit-<x>/src/<subpath>`.
  const target = packageSpecifierTarget(specifier)
  const pkg = target && packageOfPath(target)
  if (pkg?.kind !== 'kit') return null
  const rest = specifier.slice(pkg.packageName.length)
  return { specifier, package: pkg.name, subpath: rest === '' ? '.' : `.${rest}` }
}

/**
 * A file no group claims, at an old path of a moved package: a stub (shell, `stub` set) or an
 * error. Null when no moved package's old globs reach it.
 */
function leftBehind(file, map, read) {
  const owners = map.filter(g => g.moved && matches(g.old, file))
  if (owners.length === 0) return null
  const ids = owners.map(g => g.id).join(', ')
  const stub = read ? stubTarget(file, read(file)) : null
  if (stub && owners.some(g => g.id === stub.package)) {
    return { group: 'shell', kind: 'shell', rank: null, stub }
  }
  return {
    error: stub
      ? `a stub at an old path of ${ids} that names ${stub.specifier}`
      : `at an old path of ${ids}, which has moved: move it into the package or make it a stub`,
    claims: owners.map(g => ({ group: g.id })),
  }
}

/**
 * Where a file belongs: `{ group, kind, rank, unit?, stub? }`, or `{ error, claims }` when no
 * group or more than one claims it. Unit trees are discovered: a plugin's three trees
 * (`plugins/<id>/`) are `plugin:<id>`, and an app domain's trees (`<root><id>/`, ids from
 * `apps/web/src/app.ts`) are shell. A unit tree that a package glob also claims is two claims,
 * like any other.
 *
 * A file under `packages/kit-<x>/` is that package's and nobody else's: the folder is the claim
 * (`./source-roots.mjs`), whatever any glob says. A file left at an old path of a moved package
 * (`compileMap`) is a stub, classified as shell with `stub` set, or an error; telling them apart
 * reads the file, through `read` (repo path → text). Without `read`, such a file is an error.
 */
export function classifyFile(file, { map, domains, read }) {
  const pkg = packageOfPath(file)
  if (pkg?.kind === 'kit') {
    const g = map.find(m => m.kind === 'package' && m.id === pkg.name)
    if (!g) return { error: `in ${pkg.dir}/, a package the map does not list`, claims: [] }
    // Contexts divide its source; its manifest, tsconfig and tests sit beside them.
    const source = file.startsWith(`${pkg.dir}/src/`)
    return {
      group: g.id,
      kind: g.kind,
      rank: g.rank,
      ...(g.contexts && source && contextOf(g, file)),
    }
  }
  const claims = []
  for (const g of map) {
    if (!matches(g, file)) continue
    claims.push({ group: g.id, kind: g.kind, rank: g.rank, ...(g.contexts && contextOf(g, file)) })
  }
  const pluginId = pkg?.kind === 'plugin' ? pkg.id : pluginIdOfPath(file)
  if (pluginId) claims.push({ group: `plugin:${pluginId}`, kind: 'plugin', rank: null })
  for (const id of domains) {
    if (DOMAIN_ROOTS.some(root => file.startsWith(`${root}${id}/`))) {
      claims.push({ group: 'shell', kind: 'shell', rank: null, unit: `domain:${id}` })
    }
  }
  if (claims.length === 1) return claims[0]
  if (claims.length === 0) {
    const left = leftBehind(file, map, read)
    if (left) return left
  }
  return { error: claims.length === 0 ? 'unclassified' : 'claimed twice', claims }
}

/**
 * A stub's own rules, with the lists: it names a public module (a kit-internal or private one was
 * never an outsider's to import), and the very module that moved from its path. The placement, or
 * `{ error, claims }`.
 */
function checkStub(file, placement, lists) {
  const { package: id, subpath, specifier } = placement.stub
  const tier = subpathTier(id, subpath, lists)
  const own = subpathOf(id, file, lists.roots)
  if (tier !== 'public') {
    return {
      error: `a stub for a ${tier ?? 'private'} module (${specifier}): only a public module keeps a stub`,
      claims: [{ group: id }],
    }
  }
  if (own !== subpath) {
    return {
      error: `a stub naming ${specifier}, but the module that moved from here is ${own ?? 'none'}`,
      claims: [{ group: id }],
    }
  }
  return placement
}

// ---------------------------------------------------------------- files

/**
 * The scope over one checkout: `SCOPE`, plus every workspace package folder present
 * (`packages/kit-*`, `packages/plugin-*`; `./source-roots.mjs`), so a file moved into a package is
 * read, classified and held to the same rules as before the move.
 */
export function checkoutScope(repoRoot, scope = SCOPE) {
  return [...scope, ...listPackages(repoRoot).map(p => `${p.dir}/`)]
}

/**
 * Snapshots of the scaffold a package carries as test data: the test kit's fixture app
 * (`packages/kit-testkit/kit-app/`, the kit's server, UI assembly and harness as the package tests
 * run over them). It is the shell's code, held to the shell's rules where it was written, and no
 * module of the package: never classified here.
 */
export const SNAPSHOTS = Object.freeze(['packages/kit-testkit/kit-app/**'])

/** Every file under the scope, repo-relative and sorted, minus `IGNORED` and `SNAPSHOTS`. */
export function scopeFiles(repoRoot, scope = SCOPE, ignored = [...IGNORED, ...SNAPSHOTS]) {
  const ignore = ignored.map(globToRegExp)
  const out = []
  const walk = rel => {
    const abs = path.join(repoRoot, rel)
    if (!fs.existsSync(abs)) return
    const stat = fs.statSync(abs)
    if (stat.isFile()) {
      if (!ignore.some(re => re.test(rel))) out.push(rel)
      return
    }
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (!ignore.some(re => re.test(`${child}/x`))) walk(child)
      } else if (entry.isFile() && !ignore.some(re => re.test(child))) out.push(child)
    }
  }
  for (const s of scope) walk(s.replace(/\/$/, ''))
  return [...new Set(out)].sort()
}

// ---------------------------------------------------------------- Cloudflare global names

/** The top-level names a declaration file declares, including inside `declare global {}`. */
function declaredNames(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const out = new Set()
  const add = node => {
    if (!node) return
    switch (node.type) {
      case 'TSInterfaceDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'ClassDeclaration':
      case 'FunctionDeclaration':
      case 'TSEnumDeclaration':
        if (node.id?.name) out.add(node.id.name)
        break
      case 'TSModuleDeclaration':
        if (node.id?.type === 'Identifier') out.add(node.id.name)
        else if (node.kind === 'global') for (const s of node.body?.body ?? []) add(s)
        break
      case 'VariableDeclaration':
        for (const d of node.declarations) if (d.id.type === 'Identifier') out.add(d.id.name)
        break
      case 'ExportNamedDeclaration':
        add(node.declaration)
        break
    }
  }
  for (const s of program.body) add(s)
  return out
}

/**
 * The global names only Cloudflare's runtime types declare: the generated
 * `worker-configuration.d.ts`, minus the standard libraries and `@types/node`'s globals.
 */
export function cloudflareGlobalNames(repoRoot) {
  const workerTypes = path.join(repoRoot, WORKER_TYPES_FILE)
  if (!fs.existsSync(workerTypes)) {
    throw new Error(`${WORKER_TYPES_FILE} is missing: run \`pnpm types\` first`)
  }
  const cf = declaredNames(WORKER_TYPES_FILE, fs.readFileSync(workerTypes, 'utf8'))
  const require = createRequire(path.join(repoRoot, 'apps/web/package.json'))
  const standard = new Set()
  const libDir = path.dirname(require.resolve('typescript6/lib/lib.d.ts'))
  for (const f of fs.readdirSync(libDir)) {
    if (!/^lib\..*\.d\.ts$/.test(f)) continue
    for (const n of declaredNames(f, fs.readFileSync(path.join(libDir, f), 'utf8'))) standard.add(n)
  }
  const nodeDir = path.dirname(require.resolve('@types/node/package.json'))
  for (const f of fs.readdirSync(nodeDir)) {
    if (!f.endsWith('.d.ts')) continue
    const text = fs.readFileSync(path.join(nodeDir, f), 'utf8')
    for (const n of declaredNames(f, text)) standard.add(n)
  }
  return new Set([...cf].filter(n => !standard.has(n)))
}

// ---------------------------------------------------------------- reading one file

const SKIP_KEYS = new Set(['start', 'end', 'range', 'loc', 'parent'])

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node.type === 'string') visit(node)
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue
    const value = node[key]
    if (value && typeof value === 'object') walk(value, visit)
  }
}

/** Identifiers bound by a pattern (`a`, `{ a, b: [c] }`, `...d`, `e = 1`). */
function patternNames(node, out) {
  if (!node) return
  switch (node.type) {
    case 'Identifier':
      out.add(node.name)
      break
    case 'ObjectPattern':
      for (const p of node.properties) patternNames(p.type === 'RestElement' ? p : p.value, out)
      break
    case 'ArrayPattern':
      for (const e of node.elements) patternNames(e, out)
      break
    case 'RestElement':
      patternNames(node.argument, out)
      break
    case 'AssignmentPattern':
      patternNames(node.left, out)
      break
    case 'TSParameterProperty':
      patternNames(node.parameter, out)
      break
  }
}

/** The root identifier of `A`, `A.B.C` (qualified or member), or null. */
function rootName(node) {
  let n = node
  while (n && (n.type === 'TSQualifiedName' || n.type === 'MemberExpression')) {
    n = n.type === 'TSQualifiedName' ? n.left : n.object
  }
  return n?.type === 'Identifier' ? n.name : null
}

function lineIndex(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1)
  return offset => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
}

/** A literal module specifier, or null for a computed one (`import(name)`). */
function literalSpecifier(node) {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value?.cooked ?? null
  }
  if (node.type === 'TSLiteralType') return literalSpecifier(node.literal)
  return null
}

/**
 * What one source file depends on, and the bindings it reads (`bindingReads`, when `bindings` names
 * any — "Binding reads" in the header): `imports` — `{ specifier, typeOnly, line }`, static, re-export,
 * dynamic (literal only), `import x = require()` and `import('x')` types — and `globals`, the
 * Cloudflare-only global names it references (`{ name, typeOnly, line }`, first use each).
 * `computed` lists the lines of dynamic imports whose specifier is not a literal (not checked).
 */
export function readDependencies(file, text, cfNames = new Set(), bindings = new Set()) {
  const result = parseSync(file, text, { sourceType: 'module' })
  if (result.errors.length > 0) {
    throw new Error(`${file}: ${result.errors.map(e => e.message).join('; ')}`)
  }
  const lineOf = lineIndex(text)
  const imports = []
  for (const i of result.module.staticImports) {
    imports.push({
      specifier: i.moduleRequest.value,
      typeOnly: i.entries.length > 0 && i.entries.every(e => e.isType),
      line: lineOf(i.start),
    })
  }
  for (const e of result.module.staticExports) {
    const bySource = new Map()
    for (const entry of e.entries) {
      if (!entry.moduleRequest) continue
      const prev = bySource.get(entry.moduleRequest.value) ?? true
      bySource.set(entry.moduleRequest.value, prev && entry.isType)
    }
    for (const [specifier, typeOnly] of bySource) {
      imports.push({ specifier, typeOnly, line: lineOf(e.start) })
    }
  }
  const computed = []
  for (const d of result.module.dynamicImports) {
    const raw = text.slice(d.moduleRequest.start, d.moduleRequest.end).trim()
    const m = /^(['"`])([^'"`$]*)\1$/.exec(raw)
    if (m) imports.push({ specifier: m[2], typeOnly: false, line: lineOf(d.start) })
    else computed.push(lineOf(d.start))
  }

  const locals = new Set()
  const refs = []
  const ref = (name, typeOnly, node) => {
    if (name && cfNames.has(name)) refs.push({ name, typeOnly, line: lineOf(node.start) })
  }
  walk(result.program, node => {
    switch (node.type) {
      case 'TSImportType': {
        const specifier = literalSpecifier(node.source ?? node.argument)
        if (specifier) imports.push({ specifier, typeOnly: true, line: lineOf(node.start) })
        break
      }
      case 'TSImportEqualsDeclaration':
        locals.add(node.id?.name)
        if (node.moduleReference?.type === 'TSExternalModuleReference') {
          const specifier = literalSpecifier(node.moduleReference.expression)
          if (specifier) {
            imports.push({
              specifier,
              typeOnly: node.importKind === 'type',
              line: lineOf(node.start),
            })
          }
        }
        break
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
        locals.add(node.local?.name)
        break
      case 'VariableDeclarator':
        patternNames(node.id, locals)
        break
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (node.id) locals.add(node.id.name)
        for (const p of node.params ?? []) patternNames(p, locals)
        break
      case 'ClassDeclaration':
      case 'ClassExpression':
      case 'TSInterfaceDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'TSEnumDeclaration':
        if (node.id) locals.add(node.id.name)
        if (node.superClass) ref(rootName(node.superClass), false, node.superClass)
        break
      case 'TSModuleDeclaration':
        if (node.id?.type === 'Identifier') locals.add(node.id.name)
        // `declare module './kit/registry' { … }` augments that module: a type-only dependency on
        // it, and the module must stay importable by that name once it is a package's export.
        else if (node.id?.type === 'Literal' && typeof node.id.value === 'string') {
          imports.push({ specifier: node.id.value, typeOnly: true, line: lineOf(node.start) })
        }
        break
      case 'TSTypeParameter':
        locals.add(node.name?.name ?? node.name)
        break
      case 'CatchClause':
        patternNames(node.param, locals)
        break
      case 'TSTypeReference':
        ref(rootName(node.typeName), true, node)
        break
      case 'TSClassImplements':
      case 'TSInterfaceHeritage':
        ref(rootName(node.expression), true, node)
        break
      case 'TSTypeQuery':
        ref(rootName(node.exprName), true, node)
        break
      case 'NewExpression':
      case 'CallExpression':
        ref(rootName(node.callee), false, node)
        break
      case 'MemberExpression':
        if (node.object?.type === 'Identifier') ref(node.object.name, false, node)
        break
    }
  })
  const globals = new Map()
  for (const r of refs) {
    if (locals.has(r.name)) continue
    const seen = globals.get(r.name)
    if (!seen) globals.set(r.name, { ...r })
    else seen.typeOnly &&= r.typeOnly
  }
  return {
    imports,
    globals: [...globals.values()],
    computed,
    types: typeFacts(result, cfNames, locals, lineOf),
    bindingReads: bindings.size > 0 ? readBindings(result.program, bindings, lineOf) : [],
  }
}

/**
 * What `carriers` needs to follow a Cloudflare type through an alias: each top-level type alias
 * and interface with the names its body references (`decls`), which of them are Cloudflare
 * globals the file does not shadow (`direct`), the module's local exports (`exported`, exported
 * name → local name), and its named imports and re-exports.
 */
function typeFacts(result, cfNames, locals, lineOf) {
  const decls = new Map()
  const direct = new Set()
  for (const statement of result.program.body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (node?.type !== 'TSTypeAliasDeclaration' && node?.type !== 'TSInterfaceDeclaration') continue
    const refs = new Set()
    walk(node, n => {
      if (n.type === 'TSTypeReference') refs.add(rootName(n.typeName))
      else if (n.type === 'TSTypeQuery') refs.add(rootName(n.exprName))
      else if (n.type === 'TSInterfaceHeritage') refs.add(rootName(n.expression))
    })
    refs.delete(null)
    decls.set(node.id.name, refs)
    if ([...refs].some(r => cfNames.has(r) && !locals.has(r))) direct.add(node.id.name)
  }
  const exported = new Map()
  const reexports = []
  for (const e of result.module.staticExports) {
    for (const entry of e.entries) {
      const name = entry.exportName?.name
      if (!name) continue
      if (!entry.moduleRequest) {
        if (entry.localName?.name) exported.set(name, entry.localName.name)
      } else if (entry.importName?.kind === 'Name') {
        reexports.push({
          specifier: entry.moduleRequest.value,
          imported: entry.importName.name,
          exported: name,
        })
      }
    }
  }
  // `export * from` specifiers: a file holding only these is a barrel (`contextEdgesOf`).
  const stars = result.module.staticExports
    .flatMap(e => e.entries)
    .filter(entry => entry.moduleRequest && entry.importName?.kind === 'AllButDefault')
    .map(entry => entry.moduleRequest.value)
  const named = []
  for (const i of result.module.staticImports) {
    for (const entry of i.entries) {
      if (entry.importName?.kind !== 'Name') continue
      named.push({
        specifier: i.moduleRequest.value,
        imported: entry.importName.name,
        local: entry.localName.value,
        typeOnly: entry.isType === true,
        line: lineOf(i.start),
      })
    }
  }
  return { decls, direct, exported, reexports, named, stars }
}

/**
 * The Cloudflare-carrying exports of every file: `Map<file, Set<exportName>>`. A type alias or
 * interface carries Cloudflare when its body names a Cloudflare global, a carrying type of its own
 * file, or a carrying export it imports; a re-export of a carrying name carries it too. Computed
 * to a fixpoint, so an alias of an alias of `Cloudflare.Env` is found wherever it is imported.
 * `facts` maps each file to `{ types, resolved }` (`resolved`: specifier → repo file).
 */
export function carriers(facts) {
  const carrying = new Map([...facts.keys()].map(f => [f, new Set()]))
  const localCarrying = new Map()
  for (const [file, { types }] of facts) localCarrying.set(file, new Set(types.direct))
  const carries = (file, specifier, name) => {
    const target = facts.get(file)?.resolved.get(specifier)
    return Boolean(target && carrying.get(target)?.has(name))
  }
  let changed = true
  while (changed) {
    changed = false
    for (const [file, { types }] of facts) {
      const local = localCarrying.get(file)
      const importedLocals = new Map(types.named.map(n => [n.local, n]))
      for (const [name, refs] of types.decls) {
        if (local.has(name)) continue
        for (const r of refs) {
          const imp = importedLocals.get(r)
          if (local.has(r) || (imp && carries(file, imp.specifier, imp.imported))) {
            local.add(name)
            changed = true
            break
          }
        }
      }
      const out = carrying.get(file)
      for (const [exportName, localName] of types.exported) {
        const imp = importedLocals.get(localName)
        const viaImport = imp && carries(file, imp.specifier, imp.imported)
        if (!out.has(exportName) && (local.has(localName) || viaImport)) {
          out.add(exportName)
          changed = true
        }
      }
      for (const r of types.reexports) {
        if (!out.has(r.exported) && carries(file, r.specifier, r.imported)) {
          out.add(r.exported)
          changed = true
        }
      }
    }
  }
  return carrying
}

// ---------------------------------------------------------------- resolving a specifier

/** `@rocketflare/shared` subpaths through the package's own `exports` map. */
function sharedExports(repoRoot) {
  const pkg = path.join(repoRoot, 'packages/shared/package.json')
  const exports = fs.existsSync(pkg) ? JSON.parse(fs.readFileSync(pkg, 'utf8')).exports : null
  return exports ?? { '.': './src/index.ts', './*': './src/*.ts' }
}

function viaExports(exportsMap, subpath) {
  const target = entry => (typeof entry === 'string' ? entry : (entry?.default ?? entry?.types))
  if (exportsMap[subpath]) return target(exportsMap[subpath])
  for (const [key, entry] of Object.entries(exportsMap)) {
    if (!key.includes('*')) continue
    const [pre, post] = key.split('*')
    if (subpath.startsWith(pre) && subpath.endsWith(post)) {
      const star = subpath.slice(pre.length, subpath.length - post.length)
      return target(entry)?.replace('*', star) ?? null
    }
  }
  return null
}

/**
 * A resolver over one repository: `resolve(importer, specifier)` → `{ file }` (repo-relative, an
 * existing file), `{ platform }` for a `cloudflare:*` module, `{ external }` for a package outside
 * the repository, or `{ missing }` for an in-repo path that names no file.
 *
 * The aliases are the ones the workspace configures: `@/` (apps/web/src, also the eval kit's),
 * `@testkit`, `@rocketflare/shared` (through its `exports`), the surface aliases (`@rf`), and
 * relative paths. A Vite query (`?raw`, `?url`) is dropped.
 */
export function createResolver(repoRoot) {
  const exportsMap = sharedExports(repoRoot)
  const existing = new Map()
  const isFile = rel => {
    let hit = existing.get(rel)
    if (hit === undefined) {
      const abs = path.join(repoRoot, rel)
      hit = fs.existsSync(abs) && fs.statSync(abs).isFile()
      existing.set(rel, hit)
    }
    return hit
  }
  const probe = base => {
    const candidates = PROBES.map(p => `${base}${p}`)
    if (/\.m?js$/.test(base)) candidates.unshift(base.replace(/\.(m?)js$/, '.$1ts'))
    return candidates.find(isFile) ?? null
  }
  return (importer, raw) => {
    const specifier = unalias(raw.replace(/\?.*$/, ''))
    if (specifier.startsWith('cloudflare:')) return { platform: specifier }
    let base = null
    if (specifier === '@testkit' || specifier.startsWith('@testkit/')) {
      base = `packages/kit-testkit/src${specifier.slice('@testkit'.length)}`
    } else if (specifier.startsWith('@/')) {
      base = `apps/web/src/${specifier.slice(2)}`
    } else if (
      specifier === '@rocketflare/shared' ||
      specifier.startsWith('@rocketflare/shared/')
    ) {
      const sub = `.${specifier.slice('@rocketflare/shared'.length)}`
      const target = viaExports(exportsMap, sub)
      base = target ? path.posix.join('packages/shared', target) : null
      if (!base) return { missing: specifier }
    } else if (packageSpecifierTarget(specifier)) {
      // A workspace package by name: `@rocketflare/kit-core[/x]` → `packages/kit-core/src/…`.
      base = packageSpecifierTarget(specifier)
    } else if (specifier.startsWith('.')) {
      base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
    } else {
      return { external: specifier }
    }
    const file = probe(base)
    return file ? { file } : { missing: specifier }
  }
}

// ---------------------------------------------------------------- the check

/** The rule for one edge: a violation kind, or null when the edge is allowed. */
export function edgeKind(from, to) {
  if (from.group === to.group) return null
  if (from.kind === 'shell') return null
  if (to.kind === 'shell') return 'shell'
  if (to.kind === 'plugin') return 'plugin'
  if (from.kind === 'package' && to.kind === 'package' && to.rank > from.rank) return 'upward'
  return null
}

/** True when the Cloudflare rule applies to files of this group. */
const platformBound = where => where.kind !== 'shell' && where.group !== PLATFORM_PACKAGE

/**
 * The imports inside each package that has contexts, between files of its contexts, each with
 * `kind: 'context'` when it reaches a LATER context. Kept apart from `edges`, so the package-level
 * counts are the same with or without contexts. An import of a pure `export *` barrel (kit-ai's
 * schema re-exports each unit's slice, which re-exports its tables) is followed, through nested
 * barrels, to the file that declares each name
 * it takes and recorded as `<barrel>#<name>`, since the edge to the barrel itself says nothing; a
 * name none of the barrel's files exports, and a namespace import, stay an edge to the barrel.
 */
function contextEdgesOf(facts, where) {
  const barrel = file => {
    const t = facts.get(file)?.types
    return t && t.stars.length > 0 && t.exported.size === 0 && t.reexports.length === 0
  }
  // Through nested barrels too: kit-ai's whole-package slice re-exports each unit's slice.
  const declaring = (file, name, seen = new Set()) => {
    if (seen.has(file)) return undefined
    seen.add(file)
    const { types, resolved } = facts.get(file)
    for (const f of types.stars.map(s => resolved.get(s))) {
      if (facts.get(f)?.types.exported.has(name)) return f
      if (f && barrel(f)) {
        const deeper = declaring(f, name, seen)
        if (deeper) return deeper
      }
    }
    return undefined
  }
  const out = new Map()
  for (const [file, { self, deps, resolved, types }] of facts) {
    if (self.contextRank == null) continue
    for (const imp of deps.imports) {
      const target = resolved.get(imp.specifier)
      if (!target || target === file) continue
      const names = barrel(target) ? types.named.filter(n => n.specifier === imp.specifier) : []
      const ends = names.map(n => {
        const decl = declaring(target, n.imported)
        const typeOnly = imp.typeOnly || n.typeOnly
        return decl
          ? { to: `${target}#${n.imported}`, at: where(decl), typeOnly }
          : { to: target, typeOnly }
      })
      if (ends.length === 0) ends.push({ to: target, typeOnly: imp.typeOnly })
      for (const { to, at = where(target), typeOnly } of ends) {
        if (at.group !== self.group || at.contextRank == null) continue
        const prev = out.get(`${file}\0${to}`)
        if (prev) {
          prev.typeOnly &&= typeOnly
          continue
        }
        out.set(`${file}\0${to}`, {
          from: file,
          to,
          fromGroup: self.group,
          toGroup: at.group,
          fromContext: self.context,
          toContext: at.context,
          kind: at.contextRank > self.contextRank ? CONTEXT : null,
          typeOnly,
          line: imp.line,
        })
      }
    }
  }
  return [...out.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
}

/**
 * The plugins the kit VENDORS — shipped inside the kit repository itself, no subdirectory — by the
 * rule `pnpm plugin` uses (`isVendored` over each plugin surface's `source`). Their trees are kit
 * files, so their crossings are in the baseline. A plugin installed on top (CI's plugin gate adds
 * the published ones) comes from another repository: its own boundaries are that repository's
 * business (`pnpm plugin check`), so its edges are reported under `plugin:<id>` and never
 * compared. Not read from git-tracked status: an adopter commits an install.
 */
export function vendoredPlugins(repoRoot) {
  const { manifest } = readManifest(repoRoot)
  return pluginSurfaces(manifest)
    .filter(s => isVendored(s.source, manifest?.kit?.repo))
    .map(s => s.id)
}

/**
 * The whole analysis over a repository: classification, every violation, and what the report
 * needs. Options inject what a fixture repository does not have (`domains`, `cfNames`, `map`).
 *
 * @returns {{
 *   files: { file: string, group: string | null, kind: string | null, lines: number }[],
 *   problems: { file: string, error: string, claims: string[] }[],
 *   escapes: { file: string, specifier: string, line: number, problem: string }[],
 *   violations: Violation[],
 *   ratcheted: Violation[],
 *   edges: { from: string, to: string, fromGroup: string, toGroup: string, typeOnly: boolean }[],
 *   unresolved: { file: string, specifier: string }[],
 *   computed: { file: string, line: number }[],
 * }}
 */
export function analyse(repoRoot, options = {}) {
  const map = options.map ?? compileMap({ repoRoot })
  const domains = options.domains ?? appDomainIds(repoRoot)
  const cfNames = options.cfNames ?? cloudflareGlobalNames(repoRoot)
  const scope = options.scope ?? checkoutScope(repoRoot)
  const vendored = new Set(options.vendored ?? vendoredPlugins(repoRoot))
  const bindings = options.bindingNames ?? bindingNames(repoRoot)
  const ownBindings = options.pluginBindings ?? pluginBindings(repoRoot)
  const entryLists = options.entries ?? PACKAGE_ENTRIES
  const lists = {
    entries: entryLists,
    internal: options.internal ?? INTERNAL_ENTRIES,
    roots: options.roots ?? PACKAGE_ROOTS,
  }
  const pluginMayImport = options.pluginMayImport ?? isDeclaredForPlugins
  const knownPluginCrossings = options.pluginCrossings ?? []
  const resolve = createResolver(repoRoot)

  const classified = new Map()
  const read = file => fs.readFileSync(path.join(repoRoot, file), 'utf8')
  const where = file => {
    let hit = classified.get(file)
    if (!hit) {
      hit = inScope(file, scope) ? classifyFile(file, { map, domains, read }) : { outside: true }
      if (hit.stub) hit = checkStub(file, hit, lists)
      classified.set(file, hit)
    }
    return hit
  }

  const files = []
  const problems = []
  const escapes = []
  const byPair = new Map()
  const unresolved = []
  const computed = []
  const add = (from, fromWhere, to, toWhere, typeOnly, line, kind) => {
    const key = `${from}\0${to}`
    const prev = byPair.get(key)
    if (prev) {
      prev.typeOnly &&= typeOnly
      if (line < prev.line) prev.line = line
      return
    }
    byPair.set(key, {
      from,
      to,
      fromGroup: fromWhere.group,
      toGroup: toWhere.group,
      kind,
      typeOnly,
      line,
    })
  }

  // Pass 1: classify and read every file, resolving each specifier once.
  const facts = new Map()
  for (const file of scopeFiles(repoRoot, scope)) {
    const self = where(file)
    const text = fs.readFileSync(path.join(repoRoot, file), 'utf8')
    const lines = text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    if (self.error) {
      problems.push({ file, error: self.error, claims: self.claims.map(c => c.group) })
      files.push({ file, group: null, kind: null, lines })
      continue
    }
    files.push({
      file,
      group: self.group,
      kind: self.kind,
      lines,
      ...(self.context && { context: self.context }),
      ...(self.unit && { unit: self.unit }),
      ...(self.stub && { stub: self.stub }),
    })
    if (!CODE_FILE.test(file)) continue
    const deps = readDependencies(file, text, cfNames, bindings)
    const resolved = new Map()
    for (const imp of deps.imports) {
      const target = resolve(file, imp.specifier)
      if (target.file) resolved.set(imp.specifier, target.file)
    }
    facts.set(file, { self, deps, resolved, types: deps.types })
  }

  // A moved package's `exports` is written from its lists and must stay equal to them.
  for (const g of map) {
    if (!g.moved || !entryLists[g.id]) continue
    const packages = map.filter(m => m.kind === 'package').map(m => ({ id: m.id, files: [] }))
    for (const line of exportsDrift(g.id, { repoRoot, packages, ...lists })) {
      problems.push({
        file: `packages/${g.id}/package.json`,
        error: `exports: ${line}`,
        claims: [],
      })
    }
  }

  // Pass 2: which exported types carry a Cloudflare type, through any number of aliases.
  const carrying = carriers(facts)

  // Pass 3: the edges, and the binding reads beside them.
  const bindingReads = []
  for (const [file, { self, deps, resolved }] of facts) {
    for (const line of deps.computed) computed.push({ file, line })
    for (const imp of deps.imports) {
      // A package file naming the app's alias or a path out of its package: never baselined.
      const leaves = packageImportProblem(file, imp.specifier)
      // It is not an edge as well, so it can never reach a baseline through `--update`.
      if (leaves) {
        escapes.push({ file, specifier: imp.specifier, line: imp.line, problem: leaves })
        continue
      }
      const target = resolve(file, imp.specifier)
      if (target.platform) {
        if (platformBound(self)) {
          add(
            file,
            self,
            target.platform,
            { group: 'cloudflare' },
            imp.typeOnly,
            imp.line,
            'cloudflare'
          )
        }
        continue
      }
      if (target.missing) {
        unresolved.push({ file, specifier: imp.specifier })
        continue
      }
      if (!target.file || target.file === file) continue
      const other = where(target.file)
      if (other.outside || other.error) continue
      // A plugin reaches the app only through the directory it seeded for itself
      // (`@/host/<id>/…`). A stub at a declared entry's old path is that entry.
      const declared =
        self.kind === 'plugin' &&
        (isOwnHostFile(self.group.slice('plugin:'.length), target.file) ||
          (other.stub !== undefined && pluginMayImport(target.file)))
      add(
        file,
        self,
        target.file,
        other,
        imp.typeOnly,
        imp.line,
        declared ? null : edgeKind(self, other)
      )
    }
    if (!platformBound(self)) continue
    const own = self.kind === 'plugin' ? ownBindings.get(self.group.slice('plugin:'.length)) : null
    // A type test asserts what the registry gives a program (`RegisteredBindings['JOBS_QUEUE']`
    // is `unknown` alone); it is never run, so it reads no binding.
    for (const r of isTypeTest(file) ? [] : deps.bindingReads) {
      if (!own?.has(r.name)) bindingReads.push({ file, group: self.group, ...r })
    }
    for (const g of deps.globals) {
      add(file, self, `global ${g.name}`, { group: 'cloudflare' }, g.typeOnly, g.line, 'cloudflare')
    }
    // A Cloudflare type reached through an alias (`AppBindings` is `Cloudflare.Env`), named by
    // the declaring file and export, so the line says what to replace.
    for (const n of [...deps.types.named, ...deps.types.reexports]) {
      const target = resolved.get(n.specifier)
      if (!target || !carrying.get(target)?.has(n.imported)) continue
      const line = n.line ?? 1
      add(
        file,
        self,
        `${target}#${n.imported}`,
        { group: 'cloudflare' },
        true,
        line,
        'cloudflare-alias'
      )
    }
  }

  const edges = [...byPair.values()]
  const violations = edges.filter(e => e.kind)
  const contextEdges = contextEdgesOf(facts, where)
  // Only a kit package has contexts, so every context crossing is the kit's own: all ratcheted.
  const contextViolations = contextEdges.filter(e => e.kind)
  // The baseline covers the kit's own files and its vendored plugins; an edge FROM another
  // installed plugin's tree is that plugin's business. An edge from a kit file into such a tree
  // stays in: that is the kit breaking the plugin rule.
  const kitOwned = group => {
    const id = group.startsWith('plugin:') ? group.slice('plugin:'.length) : null
    return id === null || vendored.has(id)
  }
  const ratcheted = violations.filter(v => kitOwned(v.fromGroup))
  // An import from outside a listed package into one of its modules that the importer may not
  // reach: a private one (on neither list) from anywhere, a kit-internal one from the shell, a
  // domain or a plugin, and a public one from a plugin when it is not a declared plugin entry.
  // Every crossing edge is looked at, whatever its other kind: an upward edge into a private
  // module is both. `tier` says what the target is.
  const kindOfGroup = new Map(map.map(g => [g.id, g.kind]))
  // A plugin package's registry file augments the registry interfaces where they are declared,
  // type-level only: the one place a plugin names those kit modules (`PLUGIN_REGISTRY_MODULES`).
  const registryModules = PLUGIN_REGISTRY_MODULES.map(m => {
    const [pkg, ...rest] = m.replace(/^@[^/]+\//, '').split('/')
    return `packages/${pkg}/src/${rest.join('/')}`
  })
  const augmentsRegistry = e =>
    e.typeOnly &&
    e.from === `packages/plugin-${pluginIdOfPath(e.from)}/${PLUGIN_REGISTRY_FILE}` &&
    registryModules.includes(e.to.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, ''))
  const internalEdges = []
  for (const e of edges) {
    if (e.fromGroup === e.toGroup || !entryLists[e.toGroup] || e.to.includes('#')) continue
    if (kindOfGroup.get(e.toGroup) !== 'package') continue
    const tier = entryTier(e.toGroup, e.to, lists) ?? 'private'
    const fromPackage = kindOfGroup.get(e.fromGroup) === 'package'
    const fromPlugin = e.fromGroup.startsWith('plugin:')
    const allowed =
      (tier === 'public'
        ? !fromPlugin || pluginMayImport(e.to)
        : tier === 'kit-internal' && fromPackage) || augmentsRegistry(e)
    if (!allowed) internalEdges.push({ ...e, kind: INTERNAL, tier })
  }
  internalEdges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  // An installed plugin's crossings, by plugin and module: never ratcheted, compared with the
  // recorded ones (`options.pluginCrossings`, none since 1.0) so the report can say which are new.
  const installed = new Set(
    files.filter(f => f.kind === 'plugin').map(f => f.group.slice('plugin:'.length))
  )
  const byTarget = new Map()
  for (const v of internalEdges) {
    if (kitOwned(v.fromGroup)) continue
    const plugin = v.fromGroup.slice('plugin:'.length)
    const key = `${plugin}\0${v.to}`
    const known = knownPluginCrossings.find(k => k.plugin === plugin && k.target === v.to)
    const hit = byTarget.get(key) ?? {
      plugin,
      target: v.to,
      tier: v.tier,
      importers: [],
      ...(known ? { recorded: true, reason: known.reason } : { recorded: false }),
    }
    hit.importers.push(v.from)
    byTarget.set(key, hit)
  }
  const pluginCrossings = [...byTarget.values()].sort(
    (a, b) => a.plugin.localeCompare(b.plugin) || a.target.localeCompare(b.target)
  )
  const stalePluginCrossings = knownPluginCrossings.filter(
    k => installed.has(k.plugin) && !byTarget.has(`${k.plugin}\0${k.target}`)
  )
  bindingReads.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name))
  return {
    files,
    problems,
    escapes,
    violations,
    ratcheted,
    bindingReads,
    bindingRatcheted: bindingReads.filter(r => kitOwned(r.group)),
    contextViolations,
    contextEdges,
    internalViolations: internalEdges,
    internalRatcheted: internalEdges.filter(v => kitOwned(v.fromGroup)),
    pluginCrossings,
    stalePluginCrossings,
    edges,
    unresolved,
    computed,
  }
}

// ---------------------------------------------------------------- the ratchet

/** One violation as a baseline line: stable, greppable, sorted by the importing file. */
export function violationLine(v) {
  const kind = v.typeOnly ? `${v.kind}, type-only` : v.kind
  const groups = v.kind.startsWith('cloudflare')
    ? v.fromGroup
    : v.kind === CONTEXT
      ? `${v.fromGroup} ${v.fromContext} -> ${v.toContext}`
      : `${v.fromGroup} -> ${v.toGroup}`
  return `${v.from} -> ${v.to} [${kind}: ${groups}]`
}

export const BASELINE_HEADER = [
  '# Kit boundary lint baseline: every import that crosses the future package boundaries today.',
  '# Generated by `pnpm kit:boundaries --update`; never edit by hand. A new line fails the lint,',
  '# and so does a line that no longer occurs: fix an edge, then run --update so this file shrinks.',
  '# Map: scripts/lib/kit-packages.mjs. Rules: scripts/lib/kit-boundaries.mjs.',
]

export function formatBaseline(violations) {
  const lines = [...new Set(violations.map(violationLine))].sort()
  return `${[...BASELINE_HEADER, ...lines].join('\n')}\n`
}

/** One binding read as a baseline line: the file, the binding, whether only a type names it. */
export function bindingReadLine(r) {
  const kind = r.typeOnly ? `${BINDING_READ}, type-only` : BINDING_READ
  return `${r.file} -> ${r.name} [${kind}: ${r.group}]`
}

export const BINDING_BASELINE_HEADER = [
  '# Kit binding-read baseline: every package file that reads a binding off `env` today.',
  '# Generated by `pnpm kit:boundaries --update`; never edit by hand. A new line fails the lint,',
  '# and so does a line that no longer occurs: take the capability from the platform instead, then',
  '# run --update so this file shrinks. Rule: scripts/lib/kit-boundaries.mjs ("Binding reads").',
]

export function formatBindingBaseline(reads) {
  const lines = [...new Set(reads.map(bindingReadLine))].sort()
  return `${[...BINDING_BASELINE_HEADER, ...lines].join('\n')}\n`
}

export const CONTEXT_BASELINE_HEADER = [
  '# Kit context baseline: every import from a context inside a package to a later one, today.',
  '# Generated by `pnpm kit:boundaries --update`; never edit by hand. A new line fails the lint,',
  '# and so does a line that no longer occurs: fix an edge, then run --update so this file shrinks.',
  '# Contexts: `contexts` in scripts/lib/kit-packages.mjs.',
]

export function formatContextBaseline(violations) {
  const lines = [...new Set(violations.map(violationLine))].sort()
  return `${[...CONTEXT_BASELINE_HEADER, ...lines].join('\n')}\n`
}

export const INTERNAL_BASELINE_HEADER = [
  '# Kit internal-import baseline: every import from outside a package into a module of it the',
  '# importer may not reach (`PACKAGE_ENTRIES`, `INTERNAL_ENTRIES` in scripts/lib/kit-packages.mjs).',
  '# Generated by `pnpm kit:boundaries --update`; never edit by hand. A new line fails the lint, and',
  '# so does a line that no longer occurs: import the public module instead, then run --update.',
]

export function formatInternalBaseline(violations) {
  const lines = [...new Set(violations.map(violationLine))].sort()
  return `${[...INTERNAL_BASELINE_HEADER, ...lines].join('\n')}\n`
}

export function parseBaseline(text) {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l !== '' && !l.startsWith('#'))
}

/**
 * `{ added, fixed }`: lines the tree has and the baseline lacks, and the reverse. Sorted. `lineOf`
 * is `bindingReadLine` for the binding-read baseline.
 */
export function compareBaseline(violations, baselineLines, lineOf = violationLine) {
  const current = new Set(violations.map(lineOf))
  const recorded = new Set(baselineLines)
  return {
    added: [...current].filter(l => !recorded.has(l)).sort(),
    fixed: [...recorded].filter(l => !current.has(l)).sort(),
  }
}

// ---------------------------------------------------------------- the report

/**
 * The work inventory: per-package size, violation counts by kind and by (from → to) pair, the
 * files with the most violations, the most-reached illegal targets, the split list, and — not
 * enforced — how many files of each package are imported from outside it (the surface its entry
 * points will have to carry once deep imports stop resolving).
 */
export function buildReport(result, { packages = KIT_PACKAGES, split = SPLIT } = {}) {
  return { ...buildInventory(result, { packages, split }), entries: entriesReport(result) }
}

/** Who an importing file is, for the entries report: the shell, a domain, a plugin or a package. */
function importerKind(file, group) {
  if (group.startsWith('plugin:')) return 'plugin'
  if (group === 'shell') return file?.unit ? 'domain' : 'shell'
  return 'package'
}

/**
 * Per package with entry lists: its modules (code files), how many are public, kit-internal and
 * private (on neither list), the files outside it that import it by kind (`shell`, `domain`,
 * `plugin`, `package`), and its internal crossings by kind of importer, kit-owned (ratcheted) and
 * from installed plugins. What `pnpm kit:boundaries` prints per package.
 */
export function entriesReport(
  result,
  {
    packages = KIT_PACKAGES,
    entries = PACKAGE_ENTRIES,
    internal = INTERNAL_ENTRIES,
    roots = PACKAGE_ROOTS,
  } = {}
) {
  const byFile = new Map(result.files.map(f => [f.file, f]))
  return packages
    .filter(p => entries[p.id])
    .map(p => {
      const own = result.files.filter(f => f.group === p.id && CODE_FILE.test(f.file))
      const tiers = { public: 0, 'kit-internal': 0, private: 0 }
      for (const f of own)
        tiers[entryTier(p.id, f.file, { entries, internal, roots }) ?? 'private']++
      const importers = {
        shell: new Set(),
        domain: new Set(),
        plugin: new Set(),
        package: new Set(),
      }
      for (const e of reportEdges(result)) {
        if (e.toGroup !== p.id || e.fromGroup === p.id || e.to.includes('#')) continue
        importers[importerKind(byFile.get(e.from), e.fromGroup)].add(e.from)
      }
      const crossings = (result.internalRatcheted ?? []).filter(v => v.toGroup === p.id)
      return {
        package: p.id,
        modules: own.length,
        ...tiers,
        importers: Object.fromEntries(Object.entries(importers).map(([k, s]) => [k, s.size])),
        internalImports: crossings.length,
        pluginCrossings: (result.pluginCrossings ?? []).filter(
          c => byFile.get(c.target)?.group === p.id
        ).length,
      }
    })
}

/** The entries report as lines, one per package. */
export function formatEntries(rows) {
  const out = [
    `${pad('package', 26)}${padL('modules', 8)}${padL('public', 8)}${padL('kit-int', 8)}${padL('private', 8)}   importers from outside: shell/domain/plugin/package   internal`,
  ]
  for (const r of rows) {
    const i = r.importers
    out.push(
      `${pad(r.package, 26)}${padL(r.modules, 8)}${padL(r.public, 8)}${padL(r['kit-internal'], 8)}${padL(r.private, 8)}   ${pad(`${i.shell}/${i.domain}/${i.plugin}/${i.package}`, 46)}${padL(r.internalImports, 8)}`
    )
  }
  return out
}

/**
 * The edges as the reports count them. A stub is its module's old name: an edge into one is an
 * edge into the module it re-exports, and the stub's own re-export is not counted, so a move
 * leaves every count where it was.
 */
function reportEdges(result) {
  const stubs = new Set(result.files.filter(f => f.stub).map(f => f.file))
  if (stubs.size === 0) return result.edges
  const target = new Map(result.edges.filter(e => stubs.has(e.from)).map(e => [e.from, e]))
  return result.edges.flatMap(e => {
    if (stubs.has(e.from)) return []
    const t = target.get(e.to)
    return t ? [{ ...e, to: t.to, toGroup: t.toGroup }] : [e]
  })
}

function buildInventory(result, { packages = KIT_PACKAGES, split = SPLIT } = {}) {
  const groups = [...packages.map(p => p.id), 'shell']
  const size = new Map(groups.map(g => [g, { files: 0, lines: 0 }]))
  for (const f of result.files) {
    if (!f.group) continue
    if (!size.has(f.group)) size.set(f.group, { files: 0, lines: 0 })
    const s = size.get(f.group)
    s.files++
    s.lines += f.lines
  }
  const byKind = Object.fromEntries(KINDS.map(k => [k, { value: 0, typeOnly: 0 }]))
  const pairs = new Map()
  const offenders = new Map()
  const targets = new Map()
  for (const v of result.violations) {
    byKind[v.kind][v.typeOnly ? 'typeOnly' : 'value']++
    const pair =
      v.kind === 'cloudflare'
        ? `${v.fromGroup} -> cloudflare`
        : v.kind === 'cloudflare-alias'
          ? `${v.fromGroup} -> cloudflare (alias)`
          : `${v.fromGroup} -> ${v.toGroup}`
    const p = pairs.get(pair) ?? { pair, kind: v.kind, value: 0, typeOnly: 0 }
    p[v.typeOnly ? 'typeOnly' : 'value']++
    pairs.set(pair, p)
    offenders.set(v.from, (offenders.get(v.from) ?? 0) + 1)
    const t = targets.get(v.to) ?? { target: v.to, group: v.toGroup, importers: 0 }
    t.importers++
    targets.set(v.to, t)
  }
  const surface = new Map()
  for (const e of reportEdges(result)) {
    if (e.fromGroup === e.toGroup || !packages.some(p => p.id === e.toGroup)) continue
    const s = surface.get(e.toGroup) ?? { files: new Set(), importers: new Set() }
    s.files.add(e.to)
    s.importers.add(e.from)
    surface.set(e.toGroup, s)
  }
  const sortDesc = (a, b, key) => b[key] - a[key]
  return {
    packages: [...size.entries()].map(([id, s]) => ({
      id,
      rank: packages.findIndex(p => p.id === id),
      ...s,
      split: split.filter(x => result.files.some(f => f.file === x.file && f.group === id)).length,
      reachedFiles: surface.get(id)?.files.size ?? 0,
      reachedBy: surface.get(id)?.importers.size ?? 0,
    })),
    totals: {
      violations: result.violations.length,
      outsideRatchet: result.violations.length - result.ratcheted.length,
      byKind,
      problems: result.problems.length,
      unresolved: result.unresolved.length,
      computedDynamicImports: result.computed.length,
    },
    pairs: [...pairs.values()].sort(
      (a, b) => b.value + b.typeOnly - (a.value + a.typeOnly) || a.pair.localeCompare(b.pair)
    ),
    offenders: [...offenders.entries()]
      .map(([file, count]) => ({ file, count }))
      .sort((a, b) => sortDesc(a, b, 'count') || a.file.localeCompare(b.file)),
    targets: [...targets.values()].sort(
      (a, b) => sortDesc(a, b, 'importers') || a.target.localeCompare(b.target)
    ),
    split: split.map(s => ({
      ...s,
      group: result.files.find(f => f.file === s.file)?.group ?? null,
    })),
    problems: result.problems,
    unresolved: result.unresolved,
    computed: result.computed,
    matrix: buildMatrix(result, packages),
    contexts: buildContextReport(result, packages),
    bindingReads: bindingReadReport(result),
  }
}

/** The binding reads, counted by group, by binding and by file (most first). */
function bindingReadReport(result) {
  const reads = result.bindingReads ?? []
  const count = key => {
    const m = new Map()
    for (const r of reads) {
      const k = key(r)
      const c = m.get(k) ?? { key: k, value: 0, typeOnly: 0 }
      c[r.typeOnly ? 'typeOnly' : 'value']++
      m.set(k, c)
    }
    return [...m.values()].sort(
      (a, b) => b.value + b.typeOnly - (a.value + a.typeOnly) || a.key.localeCompare(b.key)
    )
  }
  return {
    total: reads.length,
    outsideRatchet: reads.length - (result.bindingRatcheted ?? []).length,
    byGroup: count(r => r.group),
    byBinding: count(r => r.name),
    byFile: count(r => r.file),
  }
}

/**
 * Every file-to-file import between groups, legal and illegal together: `cells[i][j]` counts the
 * edges from `groups[i]` to `groups[j]` (rows import columns), `illegal` whether any of them
 * breaks a rule. Read against the order: a package row should have counts only at or left of its
 * own column. Cloudflare edges have no column; the totals carry them.
 */
export function buildMatrix(result, packages = KIT_PACKAGES) {
  const plugins = [
    ...new Set(result.files.filter(f => f.kind === 'plugin').map(f => f.group)),
  ].sort()
  const groups = [...packages.map(p => p.id), 'shell', ...plugins]
  const index = new Map(groups.map((g, i) => [g, i]))
  const cells = groups.map(() => groups.map(() => ({ count: 0, typeOnly: 0, illegal: false })))
  for (const e of reportEdges(result)) {
    const i = index.get(e.fromGroup)
    const j = index.get(e.toGroup)
    if (i === undefined || j === undefined) continue
    const cell = cells[i][j]
    cell.count++
    if (e.typeOnly) cell.typeOnly++
    if (e.kind) cell.illegal = true
  }
  return { groups, cells }
}

/**
 * For each package with contexts: its files per context, its context crossings, and the same
 * matrix as `buildMatrix` over the edges inside the package, between its contexts.
 */
export function buildContextReport(result, packages = KIT_PACKAGES) {
  return packages
    .filter(p => p.contexts)
    .map(p => {
      const groups = p.contexts.map(c => c.id)
      const index = new Map(groups.map((g, i) => [g, i]))
      const cells = groups.map(() => groups.map(() => ({ count: 0, typeOnly: 0, illegal: false })))
      for (const e of result.contextEdges ?? []) {
        if (e.fromGroup !== p.id || e.toGroup !== p.id) continue
        const i = index.get(e.fromContext)
        const j = index.get(e.toContext)
        if (i === undefined || j === undefined) continue
        cells[i][j].count++
        if (e.typeOnly) cells[i][j].typeOnly++
        if (e.kind === CONTEXT) cells[i][j].illegal = true
      }
      const crossings = (result.contextViolations ?? []).filter(v => v.fromGroup === p.id)
      return {
        package: p.id,
        contexts: groups.map(id => {
          const own = result.files.filter(f => f.group === p.id && f.context === id)
          return { id, files: own.length, lines: own.reduce((n, f) => n + f.lines, 0) }
        }),
        crossings: crossings.length,
        typeOnly: crossings.filter(v => v.typeOnly).length,
        matrix: { groups, cells },
      }
    })
}

const pad = (s, n) => String(s).padEnd(n)
const padL = (s, n) => String(s).padStart(n)

/** The report as text, for a person. `top` limits the long lists. */
export function formatReport(report, { top = 25 } = {}) {
  const out = []
  const t = report.totals
  out.push('Kit boundary report (docs/plans/hybrid-kit-1-0.md §6, §7)')
  out.push('')
  out.push(
    `${t.violations} violating edges: ` +
      KINDS.map(
        k => `${k} ${t.byKind[k].value + t.byKind[k].typeOnly} (${t.byKind[k].typeOnly} type-only)`
      ).join(', ')
  )
  if (t.outsideRatchet > 0) {
    out.push(
      `${t.outsideRatchet} of them from installed plugins the kit does not vendor: shown, never ratcheted`
    )
  }
  const br = report.bindingReads
  out.push(
    `${br.total} binding reads in package files (${BINDING_BASELINE_FILE}, see "Binding reads" below)`
  )
  if (t.problems > 0) out.push(`${t.problems} file(s) not classified exactly once — see below`)
  out.push('')
  out.push('Packages, lowest first (may import only those above). "reached": files of the package')
  out.push(
    'imported from outside it, by how many files — the entry surface once deep imports stop.'
  )
  out.push(
    `  ${pad('#', 3)}${pad('group', 26)}${padL('files', 6)}${padL('lines', 8)}${padL('split', 7)}${padL('reached', 9)}${padL('by', 6)}`
  )
  for (const p of report.packages) {
    out.push(
      `  ${pad(p.rank >= 0 ? p.rank + 1 : '', 3)}${pad(p.id, 26)}${padL(p.files, 6)}${padL(p.lines, 8)}${padL(p.split || '', 7)}${padL(p.reachedFiles || '', 9)}${padL(p.reachedBy || '', 6)}`
    )
  }
  out.push('')
  out.push('Violations by edge (from -> to): all (type-only)')
  const pairWidth = Math.max(0, ...report.pairs.map(p => p.pair.length)) + 2
  const kindWidth = Math.max(...KINDS.map(k => k.length)) + 2
  for (const p of report.pairs) {
    out.push(
      `  ${pad(p.pair, pairWidth)}${pad(p.kind, kindWidth)}${padL(p.value + p.typeOnly, 5)} (${p.typeOnly})`
    )
  }
  out.push('')
  out.push(formatMatrix(report.matrix).trimEnd())
  out.push('')
  if (report.contexts?.length) out.push(formatContexts(report.contexts))
  out.push(`Files with the most violating imports (top ${top} of ${report.offenders.length})`)
  for (const o of report.offenders.slice(0, top)) out.push(`  ${padL(o.count, 4)}  ${o.file}`)
  out.push('')
  out.push(`Most-reached illegal targets (top ${top} of ${report.targets.length})`)
  for (const x of report.targets.slice(0, top)) {
    out.push(`  ${padL(x.importers, 4)}  ${x.target}  [${x.group}]`)
  }
  out.push('')
  out.push(
    `Binding reads (${br.total}): package files reading a binding off \`env\`, counted all (type-only)`
  )
  if (br.outsideRatchet > 0) {
    out.push(`  ${br.outsideRatchet} of them from installed plugins the kit does not vendor`)
  }
  const counts = rows => rows.map(r => `${r.key} ${r.value + r.typeOnly} (${r.typeOnly})`)
  out.push(`  by package: ${counts(br.byGroup).join(', ')}`)
  out.push(`  by binding: ${counts(br.byBinding).join(', ')}`)
  out.push(`  files with the most (top ${top} of ${br.byFile.length}):`)
  for (const f of br.byFile.slice(0, top)) out.push(`  ${padL(f.value + f.typeOnly, 4)}  ${f.key}`)
  out.push('')
  out.push(`To split before the move (${report.split.length}): file [where it sits] -> parts`)
  for (const s of report.split) {
    out.push(`  ${s.file} [${s.group ?? 'missing'}] -> ${s.into.join(', ')} (${s.plan})`)
    out.push(`      ${s.reason}`)
  }
  if (report.problems.length > 0) {
    out.push('')
    out.push('Not classified exactly once (always a failure):')
    for (const p of report.problems) {
      out.push(`  ${p.file}: ${p.error}${p.claims.length ? ` (${p.claims.join(', ')})` : ''}`)
    }
  }
  if (report.computed.length > 0) {
    out.push('')
    out.push(`Dynamic imports with a computed specifier (${report.computed.length}, not checked):`)
    for (const c of report.computed) out.push(`  ${c.file}:${c.line}`)
  }
  if (report.unresolved.length > 0) {
    out.push('')
    out.push(`In-repo imports that resolve to no file (${report.unresolved.length}, not checked):`)
    for (const u of report.unresolved.slice(0, top)) out.push(`  ${u.file}: '${u.specifier}'`)
  }
  return `${out.join('\n')}\n`
}

/** Each package's contexts: sizes, crossings, and the matrix between them. */
export function formatContexts(contexts) {
  const out = []
  for (const c of contexts) {
    out.push(
      `Contexts inside ${c.package}, lowest first (${CONTEXT_BASELINE_FILE}): ${c.crossings} crossing(s) to a later context (${c.typeOnly} type-only)`
    )
    for (const x of c.contexts) {
      out.push(`  ${pad(x.id, 16)}${padL(x.files, 6)} files${padL(x.lines, 8)} lines`)
    }
    out.push('')
    out.push(
      formatMatrix(
        c.matrix,
        `Imports between ${c.package} contexts (row imports column; ! = a later context; . = none)`
      ).trimEnd()
    )
    out.push('')
  }
  return out.join('\n')
}

/** The matrix as a grid: row imports column, `!` marks a cell holding an illegal edge. */
export function formatMatrix(
  matrix,
  title = 'Imports between groups (row imports column; ! = illegal; . = none). Lowest package first.'
) {
  const { groups, cells } = matrix
  const label = Math.max(...groups.map(g => g.length)) + 5
  const width = Math.max(5, ...cells.flat().map(c => String(c.count).length + 2))
  const out = [title, '', `${pad('', label)}${groups.map((_, j) => padL(j + 1, width)).join('')}`]
  groups.forEach((g, i) => {
    const row = cells[i].map(c =>
      padL(c.count === 0 ? '.' : `${c.count}${c.illegal ? '!' : ''}`, width)
    )
    out.push(`${pad(`${padL(i + 1, 2)}  ${g}`, label)}${row.join('')}`)
  })
  return `${out.join('\n')}\n`
}
