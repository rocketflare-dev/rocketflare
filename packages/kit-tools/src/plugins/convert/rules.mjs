/**
 * `pnpm plugin convert <id>`, the pure half: where each file of a tree plugin goes in its package,
 * what each import becomes, and the files a package is born with (`package.json`, `tsconfig.json`,
 * `plugin.json`, the registry its typecheck compiles against, a README skeleton), the barrel lines
 * and the `.rocketflare.json` record of the package form. `./plugin-convert-plan.mjs` reads the
 * checkout and drives these; nothing here touches the file system.
 *
 * **The package** (`packages/plugin-<id>/`), shaped as a kit package is, with two tiers only:
 *
 *     package.json        name <scope>/plugin-<id>, the plugin's version, private, exports
 *     tsconfig.json       the base, no paths, types []; src/** only (tests compile in the host)
 *     README.md           the fixed headings, a skeleton the author completes; CLAUDE.md is `@README.md`
 *     plugin.json         the plugin manifest in its package form
 *     src/server.ts       the engine's server half (the tree's index.ts)       ./server
 *     src/public.ts       what other units may call                            ./public
 *     src/ui/index.ts     the engine's UI half (ui/engine.ts, or ui/index.ts)  ./ui
 *     src/ui/public.ts    UI other units may use (and ui/public-light.ts)       ./ui/public
 *     src/contracts/…     the shared tree                                      ./contracts
 *     src/schema/…        the tables (the tree's db/schema/)                   ./schema
 *     src/cli/…           engine CLI pieces, when the CLI tree is not scaffold ./cli
 *     src/worker.ts       Durable Object and Workflow classes                  ./worker
 *     src/build.ts        Node-only build tooling for a scaffold config file   ./build
 *     src/<the rest>      every other engine file, at its path in the tree: private
 *     src/registry.test-d.ts  the registrations the package compiles against alone; never exported
 *     scaffold/<app path> each scaffold file at the path it has in the app
 *     tests/<project>/…   the engine's tests (the tree's tests/<project>/…)
 *     skills/<dir>/…      the skills the manifest declares (a copy: the installed one stays)
 *
 * Public is what `exports` lists; everything else under `src/` is private. There is no
 * `internal/` tier: that exists for sibling packages of one author, and a plugin has none.
 */

import path from 'node:path'
import { relativeSpecifier } from '../../repository/specifiers.mjs'
import { matchesAny } from '../../upgrade/internal/upgrade-lib.mjs'
import { PLUGIN_REGISTRY_MODULES, PLUGIN_SUBPATHS } from '../internal/surface.mjs'
import { withoutRetiredDevFields } from '../plugin-dev.mjs'
import { assemblyFiles, assemblyOf, classify, isTestFile } from '../plugin-sort.mjs'
import { packageSurfacePaths, pluginPackageDir, pluginTrees } from './places.mjs'

const posix = path.posix

// ---------------------------------------------------------------- names and places

export {
  DEFAULT_SCOPE,
  pluginDocsRoot,
  pluginPackageDir,
  pluginPackageName,
  pluginSourceDirs,
  pluginTrees,
} from './places.mjs'

/**
 * The public subpaths a plugin package may have, each with the file it exports (under the
 * package), in the order `exports` lists them. A package has the ones whose file exists. One list
 * with the import rules' (`../internal/surface.mjs`).
 */
export { PLUGIN_SUBPATHS }

/** `src/x.ts` and `src/x.tsx` are one module. */
const stem = file => file.replace(/\.[cm]?[jt]sx?$/, '')

/** The subpath a package file is exported as, or null when it is private. */
export function subpathOfPackageFile(file, present = null) {
  for (const [subpath, target] of PLUGIN_SUBPATHS) {
    if (stem(file) !== stem(target)) continue
    if (present && !present.has(subpath)) continue
    return subpath
  }
  return null
}

/** `exports` for the files a package has (paths under the package), in `PLUGIN_SUBPATHS` order. */
export function pluginExports(packageFiles) {
  const byStem = new Map(packageFiles.map(f => [stem(f), f]))
  const out = {}
  for (const [subpath, target] of PLUGIN_SUBPATHS) {
    const file = byStem.get(stem(target))
    if (file) out[`./${subpath}`] = `./${file}`
  }
  return out
}

// ---------------------------------------------------------------- sorting the files

/**
 * Where one file of a tree plugin goes. `file` is repo-relative; the answer is
 * `{ role, to, copy? }`, `to` repo-relative (null for guidance, which the README skeleton carries):
 *
 * - `manifest`: the anchor, rewritten to `plugin.json` at the package root;
 * - `scaffold` / `scaffold-test`: matched by the manifest's `scaffold.files` / `scaffold.tests` or
 *   a declared assembly file. It stays at its path in the app AND is carried under `scaffold/`;
 * - `engine`: into `src/` (`index.ts` → `server.ts`, `db/schema/` → `schema/`, the UI engine →
 *   `ui/index.ts`, `worker-exports.ts` → `worker.ts`, the shared tree → `contracts/`, the CLI tree
 *   → `cli/`);
 * - `engine-test`: a test or test support the scaffold does not claim, into `tests/<project>/`;
 * - `engine` with `script: true`: a file under the web tree's `scripts/` (Node-only: an eval, a
 *   seed), into the package's own `scripts/`, outside `src/`, its imports re-pointed there;
 * - `guidance`: the tree's own `CLAUDE.md` / `README.md`, folded into the README skeleton (a
 *   licence file at the tree's root goes to the package's root);
 * - `skill`: a declared skill's folder, copied to `skills/<dir>/` (`copy: true`: the installed
 *   copy stays where `plugin add` put it).
 *
 * `null` for a file outside the plugin.
 */
export function placeFile(file, { id, manifest, scaffold = null }) {
  const trees = pluginTrees(id)
  const pkg = pluginPackageDir(id)
  const isScaffold = scaffold ?? (f => classify(manifest, [f]).get(f) === 'scaffold')
  const anchor = manifest?.anchor ?? `${trees.web}plugin.json`
  if (file === anchor) return { role: 'manifest', to: `${pkg}/plugin.json` }
  for (const dir of skillDirsOf(manifest)) {
    const root = `.claude/skills/${dir}/`
    if (file.startsWith(root)) {
      return { role: 'skill', to: `${pkg}/skills/${dir}/${file.slice(root.length)}`, copy: true }
    }
  }
  const tree = Object.entries(trees).find(([, root]) => file.startsWith(root))
  if (!tree) return null
  const [kind, root] = tree
  const rest = file.slice(root.length)
  if (isScaffold(file)) {
    return { role: isTestFile(rest) ? 'scaffold-test' : 'scaffold', to: `${pkg}/scaffold/${file}` }
  }
  if (/^(CLAUDE|README)\.md$/.test(rest)) return { role: 'guidance', to: null }
  // The licence travels with the package, at its root.
  if (/^(LICEN[CS]E|COPYING|NOTICE)(\.\w+)?$/.test(rest))
    return { role: 'engine', to: `${pkg}/${rest}` }
  if (isTestFile(rest)) return { role: 'engine-test', to: `${pkg}/${testPlace(kind, rest)}` }
  // A Node script (an eval, a seed, a one-off) runs outside the Worker: it lands beside `src/`,
  // never in it, where the Worker-code checks would read it as Worker code.
  if (kind === 'web' && rest.startsWith('scripts/'))
    return { role: 'engine', to: `${pkg}/${rest}`, script: true }
  return { role: 'engine', to: `${pkg}/src/${enginePlace(kind, rest, manifest)}` }
}

/** The declared skill directories. */
function skillDirsOf(manifest) {
  return Array.isArray(manifest?.skills) ? manifest.skills.filter(s => typeof s === 'string') : []
}

/** Where an engine file of tree `kind` lands under `src/`. */
function enginePlace(kind, rest, manifest) {
  if (kind === 'shared') return `contracts/${rest}`
  if (kind === 'cli') return `cli/${rest}`
  if (/^index\.tsx?$/.test(rest)) return rest.replace(/^index/, 'server')
  if (rest.startsWith('db/schema/')) return `schema/${rest.slice('db/schema/'.length)}`
  if (/^worker-exports\.tsx?$/.test(rest)) return rest.replace(/^worker-exports/, 'worker')
  // The UI engine is `ui/engine.ts` once a plugin declares a UI assembly (its `ui.ts`), else
  // `ui/index.ts`; either way it is the package's `./ui`.
  const uiAssembled = assemblyOf(manifest).some(([k]) => k === 'ui')
  if (uiAssembled && /^ui\/engine\.tsx?$/.test(rest)) return rest.replace(/engine/, 'index')
  return rest
}

/**
 * Where a test of tree `kind` lands: `tests/<project>/…` as it was under the tree's `tests/`, the
 * CLI's under `tests/cli/`, a test beside its source under `tests/<its folder>`.
 */
function testPlace(kind, rest) {
  if (kind === 'cli') return `tests/cli/${rest.replace(/^tests\//, '')}`
  if (rest.startsWith('tests/')) return rest
  return `tests/${rest}`
}

/** Every `[from, place]` of the files given, and the destinations two files claim. */
export function sortFiles(files, { id, manifest }) {
  const scaffoldClass = classify(manifest, files)
  const scaffold = f => scaffoldClass.get(f) === 'scaffold'
  const placed = []
  const outside = []
  for (const file of files) {
    const place = placeFile(file, { id, manifest, scaffold })
    if (place) placed.push({ from: file, ...place })
    else outside.push(file)
  }
  const byTo = new Map()
  for (const p of placed) {
    if (!p.to) continue
    byTo.set(p.to, [...(byTo.get(p.to) ?? []), p.from])
  }
  const clashes = [...byTo].filter(([, list]) => list.length > 1)
  return { placed, outside, clashes }
}

// ---------------------------------------------------------------- imports

/**
 * What an import of one of the plugin's OWN files becomes, by the two ends' roles (`engine`,
 * `engine-test`, `scaffold`, `scaffold-test`) and places. `importer` and `target` are
 * `{ role, to, from }`; `packageName` the package's name; `subpaths` the set it exports.
 *
 * Returns `{ specifier, kind }` where `kind` is `relative` (rewritten between the new places),
 * `package` (a scaffold file reaching an exported engine module by name), or an item left for the
 * author: `engine-imports-scaffold` (an engine module needs a scaffold file: the composition must
 * turn around, `withRoutes` / `withPages`), `test-imports-scaffold` (an engine test of a scaffold
 * file: the test is the scaffold's), `crossing` (a scaffold file reaching an engine module the
 * package does not export: export it through `./public` or `./testing`, or move the file).
 */
export function ownImport({ importer, target, specifier, packageName, subpaths }) {
  const engineSide = r => r === 'engine' || r === 'engine-test'
  const scaffoldSide = r => r === 'scaffold' || r === 'scaffold-test'
  // A scaffold file keeps its app path, so scaffold-to-scaffold is relative between app paths.
  const at = p => (scaffoldSide(p.role) ? p.from : p.to)
  if (engineSide(importer.role) && engineSide(target.role)) {
    return { specifier: relativeSpecifier(importer.to, target.to, specifier), kind: 'relative' }
  }
  if (scaffoldSide(importer.role) && scaffoldSide(target.role)) {
    return { specifier: relativeSpecifier(at(importer), at(target), specifier), kind: 'relative' }
  }
  if (engineSide(importer.role) && scaffoldSide(target.role)) {
    return {
      specifier,
      kind: importer.role === 'engine' ? 'engine-imports-scaffold' : 'test-imports-scaffold',
    }
  }
  // A scaffold file reaching the engine: only through what the package exports.
  const pkgRel = target.to.slice(target.to.indexOf('/', 'packages/'.length) + 1)
  const subpath = target.role === 'engine' ? subpathOfPackageFile(pkgRel, subpaths) : null
  if (subpath) return { specifier: `${packageName}/${subpath}`, kind: 'package' }
  return { specifier, kind: 'crossing' }
}

/**
 * The kinds of import a person must settle after a conversion, with the one sentence that says
 * what to do. Every left item carries one of these.
 */
export const LEFT_KINDS = Object.freeze({
  'app-written':
    'a member the app writes itself: use its kit form (named on the item), which takes the context',
  'engine-imports-scaffold':
    'the engine imports a scaffold file: turn the composition around (the scaffold’s `server.ts` / `ui.ts` assemble the engine with `withRoutes` / `withPages`) and declare `scaffold.assembly`',
  'test-imports-scaffold':
    'an engine test imports a scaffold file: the test belongs to the scaffold (add it to `scaffold.tests`), or tests the engine through what it exports',
  crossing:
    'a scaffold file imports an engine module the package does not export: export it through `./public` (`src/public.ts`), or for test support `./testing` (`src/testing.ts`: an export outside `src/` fails `plugin check`), or move the file to the side that uses it',
  'app-import':
    'an app module that is not a declared plugin entry: the package cannot import the app — receive it through the context, or keep the importing file in the scaffold',
  'not-allowed':
    'a kit package a plugin may not import (only kit-sdk, kit-contracts, kit-testkit and kit-cli’s plugin entries): use the member kit-sdk re-exports, or ask for one',
  'other-plugin':
    'another plugin’s file: import it by that plugin’s package name once it is a package (`<scope>/plugin-<other>/public`), and add it to `requires.plugins`',
  'host-file':
    'a file the host generates for this plugin (`@/host/<id>/…`): the importing file stays in the scaffold, which compiles in the app',
  'host-seed':
    'a `hostFiles` entry whose seed the host does not hold (it holds the seeded copies, the app’s own): copy the seed from the plugin’s repository into the package at `from`',
  namespace:
    'a namespace import, `import()` or `vi.mock` of a host entry that re-exports from several kit modules: name each member, or point it at the one kit module it means',
  outside:
    'a file outside the plugin that is not a module (a stylesheet, an asset, a raw-text read): copy what the package needs into it, or keep the importing file in the scaffold',
  'self-path':
    'the file names its own tree by path (`apps/web/src/plugins/<id>/…`, `packages/shared/src/plugins/<id>/…`): point it at the package path, or keep the file in the scaffold',
  parse: 'the file does not parse, so nothing in it was rewritten: fix it and convert again',
  assembly:
    'convert could not write (or finish) this half of the assembly, for the reason on the item: write `server.ts` / `ui.ts` by hand (`withRoutes` / `withPages`, the reference plugin’s are the model) and declare `scaffold.assembly`',
  script:
    'a Node script under `scripts/` (now the package’s `scripts/`, outside `src/`) imports something the move could not re-point (its first reason on the item): point it at a module of the package, or keep the script in the app’s own `scripts/`',
  'dev-path':
    'the manifest’s `dev` block names a file convert did not move into the package (it is scaffold, which stays in the app, or no file it placed): point it at a file inside the package, relative to the package’s directory',
  'optional-peer-table':
    "the file reads another plugin’s table (named on the item) that `requires.plugins` does not name: add that plugin to `requires.plugins` (convert then makes it a dependency and registers its tables), or read it as optional — `import type { t } from '<scope>/plugin-<other>/schema'` (the package a devDependency) and `allTables(db) as { t?: typeof t }`, checking it is there before use",
  'host-crossing':
    'an app file outside the plugin imports one of its modules the package does not export: export it through `./public` (`src/public.ts`) or `./testing` (`src/testing.ts`, never outside `src/`), or move the importing code into the plugin',
})

/** Third-party libraries the host shares with every plugin: peers, so one copy runs. */
export const HOST_SHARED_LIBRARIES = Object.freeze([
  '@heroicons/react',
  '@tanstack/react-query',
  'drizzle-orm',
  'hono',
  'react',
  'react-dom',
  'react-router',
  'zod',
])

/** `@scope/name/x` → `@scope/name`; `name/x` → `name`. */
export function externalName(specifier) {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/** True when a bare specifier names no installable library (a Node builtin, a platform module). */
export function isPlatformModule(specifier, builtins = []) {
  return (
    specifier.startsWith('node:') ||
    specifier.startsWith('cloudflare:') ||
    specifier.startsWith('virtual:') ||
    builtins.includes(externalName(specifier))
  )
}

// ---------------------------------------------------------------- dependencies

/**
 * The package's dependency blocks from what its files import:
 *
 * - `uses.engine` / `uses.tests` / `uses.scaffold`: `Map<library, Set<file>>` of third-party
 *   libraries by where they are imported (`engine` is the package's `src/`);
 * - `kitPackages.engine` / `.tests`: the kit (and other plugin) package names imported;
 * - `ranges`: `Map<library, [{ range, from }]>`, every range the host's manifests declare for it
 *   (`from` names the manifest), the plugin manifest's own declarations among them as
 *   `plugin.json <host package>`.
 *
 * Returns `{ dependencies, peerDependencies, devDependencies, scaffold, ambiguous }`, each block
 * sorted. A library the host shares (`HOST_SHARED_LIBRARIES`) is a peer, and a dev dependency of
 * the same range so the package typechecks alone; any other library the engine imports is a
 * ranged dependency; one only tests import is a dev dependency; kit packages are `workspace:*`
 * (dependencies when the engine imports them, else dev). `react` brings its types. `scaffold` is
 * `{ '<host package>': { library: range } }` for the manifest's `dependencies` (the scaffold
 * compiles in the app, so its libraries are the app's). `ambiguous` lists
 * `{ library, reason, ranges }` for a library with no range in any host manifest or with two that
 * differ (the plugin manifest's own wins, then the web app's). `declared` is
 * `Map<library, Set<host package>>`, the tree manifest's `dependencies`: one no file imports is
 * kept as the package's and its hosts' (`declaredOnly` names them).
 */
export function deriveDependencies({
  uses,
  kitPackages,
  ranges,
  typescriptRange = null,
  declared = new Map(),
}) {
  const ambiguous = []
  const pick = lib => {
    const found = ranges.get(lib) ?? []
    const distinct = [...new Set(found.map(r => r.range))]
    if (distinct.length === 0) {
      ambiguous.push({ library: lib, reason: 'no host manifest declares it', ranges: [] })
      return null
    }
    if (distinct.length === 1) return distinct[0]
    const preferred =
      found.find(r => r.from.startsWith('plugin.json')) ??
      found.find(r => r.from === 'apps/web/package.json') ??
      found[0]
    ambiguous.push({
      library: lib,
      reason: 'host manifests declare different ranges',
      ranges: found,
    })
    return preferred.range
  }
  const dependencies = {}
  const peerDependencies = {}
  const devDependencies = {}
  const set = (block, lib, range) => {
    if (range !== null) block[lib] = range
  }
  for (const lib of uses.engine.keys()) {
    const range = pick(lib)
    if (HOST_SHARED_LIBRARIES.includes(lib)) {
      set(peerDependencies, lib, range)
      set(devDependencies, lib, range)
    } else set(dependencies, lib, range)
  }
  for (const lib of uses.tests.keys()) {
    if (uses.engine.has(lib)) continue
    set(devDependencies, lib, pick(lib))
  }
  // Types for the host's React, so the package compiles alone.
  for (const [lib, types] of [
    ['react', '@types/react'],
    ['react-dom', '@types/react-dom'],
  ]) {
    if ((uses.engine.has(lib) || uses.tests.has(lib)) && ranges.has(types)) {
      set(devDependencies, types, pick(types))
    }
  }
  if (typescriptRange) devDependencies.typescript = typescriptRange
  for (const name of kitPackages.engine) dependencies[name] = 'workspace:*'
  for (const name of [...kitPackages.tests, ...REGISTRY_PACKAGES]) {
    if (!kitPackages.engine.has(name)) devDependencies[name] = 'workspace:*'
  }
  const scaffold = {}
  for (const [lib, files] of uses.scaffold) {
    for (const host of new Set([...files].map(hostPackageOf).filter(Boolean))) {
      const range = pick(lib)
      if (range === null) continue
      scaffold[host] = { ...(scaffold[host] ?? {}), [lib]: range }
    }
  }
  // A library the tree manifest declared that no file imports: a peer of one the plugin does
  // import (drizzle-cube's charts are the analytics plugin's). The package keeps it, as the
  // engine's, and so does every host that declared it, so both copies find their peers.
  const declaredOnly = []
  for (const [lib, hosts] of declared) {
    if (uses.engine.has(lib) || uses.tests.has(lib) || uses.scaffold.has(lib)) continue
    const range = pick(lib)
    if (range === null) continue
    declaredOnly.push(lib)
    if (HOST_SHARED_LIBRARIES.includes(lib)) {
      set(peerDependencies, lib, range)
      set(devDependencies, lib, range)
    } else set(dependencies, lib, range)
    for (const host of hosts) scaffold[host] = { ...(scaffold[host] ?? {}), [lib]: range }
  }
  return {
    declaredOnly: declaredOnly.sort(),
    dependencies: sortKeys(dependencies),
    peerDependencies: sortKeys(peerDependencies),
    devDependencies: sortKeys(devDependencies),
    scaffold: Object.fromEntries(
      Object.entries(scaffold)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, sortKeys(v)])
    ),
    ambiguous: dedupe(ambiguous),
  }
}

/** The token a `dev.processes` argument names the plugin's directory with (`plugin-dev.mjs`). */
const PLUGIN_DIR_TOKEN = '<pluginDir>'

/**
 * The manifest's `dev` block with every path into the plugin moved with its file. A tree
 * plugin's paths are relative to `apps/web/src/plugins/<id>/`, a package's to its own directory
 * (`readPluginDevs`): a `dev.aliases` target and a `<pluginDir>/…` process argument follow the
 * engine file they name. One that names a scaffold file, or no file convert placed, keeps its
 * text and is left for the author (`dev-path`). The retired `proxy` and `siteHosts` are dropped.
 * Returns `{ dev, left }`; an absent block stays absent.
 */
export function remapDevBlock(dev, { id, byFrom, pkgDir, file }) {
  const left = []
  if (!dev || typeof dev !== 'object' || Array.isArray(dev)) return { dev, left }
  const tree = `apps/web/src/plugins/${id}`
  const move = (rel, where) => {
    const from = path.posix.normalize(`${tree}/${rel}`)
    const p = byFrom.get(from)
    if (p?.to?.startsWith(`${pkgDir}/`) && !p.role.startsWith('scaffold')) {
      return p.to.slice(pkgDir.length + 1)
    }
    left.push({
      file,
      to: `${pkgDir}/plugin.json`,
      kind: 'dev-path',
      line: 1,
      specifier: rel,
      detail: `${where}: ${p ? `${from} is scaffold, which stays in the app` : `${from} is no file convert placed`}`,
    })
    return rel
  }
  const out = { ...withoutRetiredDevFields(dev) }
  if (dev.aliases && typeof dev.aliases === 'object' && !Array.isArray(dev.aliases)) {
    out.aliases = Object.fromEntries(
      Object.entries(dev.aliases).map(([name, rel]) => [
        name,
        typeof rel === 'string' ? move(rel, `dev.aliases ${name}`) : rel,
      ])
    )
  }
  if (Array.isArray(dev.processes)) {
    out.processes = dev.processes.map(proc => {
      if (!proc || typeof proc !== 'object') return proc
      const next = { ...proc }
      for (const mode of ['dev', 'build']) {
        if (!Array.isArray(proc[mode])) continue
        next[mode] = proc[mode].map(arg =>
          typeof arg === 'string' && arg.startsWith(`${PLUGIN_DIR_TOKEN}/`)
            ? `${PLUGIN_DIR_TOKEN}/${move(arg.slice(PLUGIN_DIR_TOKEN.length + 1), `dev.processes ${proc.name} ${mode}`)}`
            : arg
        )
      }
      return next
    })
  }
  return { dev: out, left }
}

/** The host package a scaffold path compiles in (`apps/web`, `apps/cli`, `packages/shared`). */
export function hostPackageOf(file) {
  return ['apps/web', 'apps/cli', 'packages/shared'].find(p => file.startsWith(`${p}/`)) ?? null
}

const sortKeys = obj => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1)))

function dedupe(items) {
  const seen = new Set()
  return items.filter(i => {
    if (seen.has(i.library)) return false
    seen.add(i.library)
    return true
  })
}

// ---------------------------------------------------------------- the files a package is born with

/** The package's `package.json`, as an object. */
export function pluginPackageJson({ name, version, license = null, exports, deps }) {
  const pkg = { name, version, private: true }
  if (license) pkg.license = license
  pkg.type = 'module'
  pkg.exports = exports
  pkg.scripts = { typecheck: 'tsc --noEmit' }
  if (Object.keys(deps.dependencies).length > 0) pkg.dependencies = deps.dependencies
  if (Object.keys(deps.peerDependencies).length > 0) pkg.peerDependencies = deps.peerDependencies
  if (Object.keys(deps.devDependencies).length > 0) pkg.devDependencies = deps.devDependencies
  return pkg
}

/**
 * The package's `tsconfig.json`: the workspace base, no `paths`, no ambient types, its source
 * only. Its tests compile and run in the host that collects them, as a kit package's do
 * (`isPackageTest`), and `scaffold/` compiles in the app against the app's registrations. `jsx`
 * is set whether or not the package has a `.tsx` file of its own: `ServerPlugin`
 * (`@rocketflare/kit-sdk/plugin-types`) reaches kit-ui's `.tsx` modules, which every package
 * compiles from source.
 */
export function pluginTsconfig({ jsx = true } = {}) {
  return {
    extends: '../../tsconfig.base.json',
    compilerOptions: { types: [], ...(jsx ? { jsx: 'react-jsx' } : {}) },
    include: ['src/**/*'],
  }
}

/**
 * `src/registry.test-d.ts`: what the package compiles against alone, in place of an app's
 * `src/env.ts`: the kit's whole schema with the plugin's tables beside it (so its queries type),
 * the kit's config and bindings, and the plugin's own contract unit (so its job types, events,
 * features and subjects are the closed unions its code is written against). The kit's half comes
 * from the SDK's public names (`KitSchema`, `KitConfig` in `@rocketflare/kit-sdk/types`), never a
 * kit-internal module. `sharedExport` is the contract unit's export name; `hasSchema` whether the package has
 * `./schema`. `peers` are the plugin packages it depends on (`{ packageName, sharedExport,
 * hasSchema }`, a provider's `connectors`): their units and tables are registered before its own,
 * since their sources compile under this package's registry too. Test-only: no entry exports it,
 * and an app never loads it.
 */
export function pluginRegistrySource({ sharedExport, hasSchema, peers = [] }) {
  const lines = [
    '/**',
    " * The type registrations this package's own typecheck compiles against, in place of an app's",
    " * `src/env.ts`: the kit's schema and config (the SDK's names for them), the plugin's tables",
    " * beside the kit's, and its contract unit, so its job types, events, features and subjects are",
    ' * the closed unions its code is written against. Test-only: no entry exports it, and an app',
    ' * never loads it.',
    ...(peers.length > 0
      ? [
          ' *',
          ' * The plugins it depends on are registered first: their sources compile under this',
          ' * registry too.',
        ]
      : []),
    ' */',
    "import type { KitConfig, KitSchema } from '@rocketflare/kit-sdk/types'",
  ]
  const peerTables = []
  const units = []
  for (const peer of peers) {
    if (peer.sharedExport) {
      lines.push(`import type { ${peer.sharedExport} } from '${peer.packageName}/contracts'`)
      units.push(peer.sharedExport)
    }
    if (peer.hasSchema) {
      const alias = `${peer.sharedExport ? peer.sharedExport.replace(/Shared$/, '') : 'peer'}Tables`
      lines.push(`import type * as ${alias} from '${peer.packageName}/schema'`)
      peerTables.push(alias)
    }
  }
  if (sharedExport) {
    lines.push(`import type { ${sharedExport} } from './contracts'`)
    units.push(sharedExport)
  }
  if (hasSchema) lines.push("import type * as tables from './schema'")
  const schema = [
    'KitSchema',
    ...peerTables.map(t => `typeof ${t}`),
    ...(hasSchema ? ['typeof tables'] : []),
  ].join(' & ')
  lines.push(
    '',
    `declare module '${PLUGIN_REGISTRY_MODULES[0]}' {`,
    '  interface DatabaseRegistry {',
    `    schema: ${schema}`,
    '  }',
    '}',
    '',
    `declare module '${PLUGIN_REGISTRY_MODULES[1]}' {`,
    '  interface ConfigRegistry {',
    '    config: KitConfig',
    '  }',
    '}',
    '',
    ...(units.length > 0
      ? [
          `declare module '${PLUGIN_REGISTRY_MODULES[2]}' {`,
          '  interface KitRegistry {',
          `    units: readonly [${units.map(u => `typeof ${u}`).join(', ')}]`,
          '  }',
          '}',
          '',
        ]
      : [])
  )
  return lines.join('\n')
}

/**
 * The kit packages a package's registry file needs beside what its code imports: the SDK (its
 * names) and the two packages whose interfaces it augments (an augmentation must name the module
 * that declares the interface). Dev dependencies only.
 */
export const REGISTRY_PACKAGES = Object.freeze([
  '@rocketflare/kit-contracts',
  '@rocketflare/kit-core',
  '@rocketflare/kit-sdk',
])

/** The headings a plugin package's README has, in order (a kit package's, two tiers). */
export const README_HEADINGS = Object.freeze([
  'Where it sits',
  'Folders',
  'Public and private',
  'How it works',
  'Where a new thing goes',
  'Rules you must not break',
  'Testing it',
])

/**
 * The README skeleton: the fixed headings, what the codemod knows filled in (where it sits, the
 * folders, the exports, the scaffold), `TODO(author)` where only the author can write it, and the
 * tree's own guidance carried at the end to be folded in.
 */
export function pluginReadme({ name, label, kitPackages, folders, exports, scaffold, guidance }) {
  const out = [
    `# ${name}`,
    '',
    `${label ?? name}. TODO(author): one paragraph on what it does.`,
    '',
  ]
  out.push('## Where it sits', '')
  out.push(
    `Imports: ${kitPackages.length > 0 ? kitPackages.map(p => `\`${p}\``).join(', ') : 'no kit package'}.`,
    '',
    'Imported by: the app’s plugin barrels and its scaffold (below). TODO(author): any other unit that calls `./public`.',
    ''
  )
  out.push('## Folders', '', '| Folder | What lives there |', '|---|---|')
  for (const f of folders) out.push(`| \`${f}\` | TODO(author) |`)
  out.push('')
  out.push('## Public and private', '')
  out.push(
    'Public is what `package.json` `exports` lists; every other module is private. A plugin has no kit-internal tier.',
    ''
  )
  for (const [sub, file] of Object.entries(exports)) out.push(`- \`${sub}\`: \`${file}\``)
  out.push('')
  out.push('## How it works', '', 'TODO(author).', '')
  if (scaffold.length > 0) {
    out.push(
      'The scaffold (`scaffold/`, each file at its path in the app) is copied into an app once by `pnpm plugin add` and is the app’s from then on:',
      ''
    )
    for (const f of scaffold) out.push(`- \`${f}\``)
    out.push('')
  }
  out.push('## Where a new thing goes', '', 'TODO(author).', '')
  out.push(
    '## Rules you must not break',
    '',
    '- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the scaffold, never an app file.',
    '- Tables, job types, events and routes are namespaced with the plugin’s id.',
    ''
  )
  out.push(
    '## Testing it',
    '',
    `The engine’s tests are in \`tests/<project>/\` and run in the plugin repository’s CI. In an app they run in the gate once the app edits the package, or on request: \`TEST_KIT_PACKAGES=${name.split('/').pop()} pnpm test\`. \`pnpm --filter <name> typecheck\` compiles the package alone.`,
    ''
  )
  if (guidance.length > 0) {
    out.push(
      '<!-- TODO(author): fold what follows into the sections above, then delete it. It is the tree plugin’s own guidance. -->',
      ''
    )
    for (const g of guidance) out.push(`<!-- from ${g.file} -->`, '', g.text.trimEnd(), '')
  }
  return `${out.join('\n').trimEnd()}\n`.replace(/<name>/g, name)
}

// ---------------------------------------------------------------- the manifest

/** The format of a package-form `plugin.json` that convert writes. */
export const PLUGIN_JSON_FORMAT = 1

/** Keys a package-form `plugin.json` drops: the package itself says them, or they are retired. */
export const DROPPED_MANIFEST_KEYS = Object.freeze([
  'paths',
  'anchor',
  'subdir',
  'registries',
  'entries',
  'coreEdits',
  'appOwned',
])

/**
 * The package form of a tree plugin's manifest: `paths`, `anchor`, `subdir`, `registries`,
 * `entries`, `coreEdits` and `appOwned` go; `package` names the package; `scaffold` keeps
 * `files`, `tests` and `assembly` (paths under `scaffold/`, which are the app paths) and drops
 * `hashes` (the release manifest carries them) and the older `mounts`; `dependencies` keeps its
 * shape but lists only the scaffold's libraries (the engine's are in `package.json`); `uses`,
 * `hashes` and `hashesFrom` are the ones given (keyed by package subpath). Key order follows the
 * original, with `package` after `version`.
 */
export function packageManifest(manifest, { packageName, uses, hashes, hashesFrom, scaffoldDeps }) {
  // A package's `plugin.json` names its format first: `plugin add` refuses a newer one.
  const out = { format: PLUGIN_JSON_FORMAT }
  for (const [key, value] of Object.entries(manifest)) {
    if (DROPPED_MANIFEST_KEYS.includes(key) || key === 'format') continue
    if (key === 'uses') {
      out.uses = uses
      continue
    }
    if (key === 'hashes') {
      if (hashes && Object.keys(hashes).length > 0) out.hashes = hashes
      continue
    }
    if (key === 'hashesFrom') {
      if (hashesFrom) out.hashesFrom = hashesFrom
      continue
    }
    if (key === 'scaffold') {
      const { hashes: _h, mounts: _m, ...rest } = value ?? {}
      if (Object.keys(rest).length > 0) out.scaffold = rest
      continue
    }
    if (key === 'dependencies') {
      out.dependencies = scaffoldDeps
      continue
    }
    out[key] = value
    if (key === 'version') out.package = packageName
  }
  if (!('package' in out)) out.package = packageName
  if (!('uses' in out)) out.uses = uses
  if (!('hashes' in out) && hashes && Object.keys(hashes).length > 0) out.hashes = hashes
  if (!('hashesFrom' in out) && hashesFrom) out.hashesFrom = hashesFrom
  if (!('dependencies' in out) && Object.keys(scaffoldDeps).length > 0) {
    out.dependencies = scaffoldDeps
  }
  return out
}

// ---------------------------------------------------------------- barrels and the surface

/**
 * The specifier each barrel's line names for a plugin package: the scaffold's assembly file
 * (relative, as today) where the manifest declares one for that barrel, else the package subpath.
 * `subpaths` is the set the package exports. Barrels: `server` → `./server`, `ui` → `./ui`,
 * `schema` → `./schema`, `worker` → `./worker`, `shared` → `./contracts`, `cli` → `./cli`. Null
 * when the package has no such half.
 */
export function packageBarrelSpecifier(kind, { manifest, packageName, subpaths, barrelFile }) {
  const assembled = assemblyOf(manifest).find(([k]) => k === kind)?.[1]
  if (assembled && (kind === 'server' || kind === 'ui' || kind === 'cli')) {
    const rel = posix
      .relative(posix.dirname(barrelFile), assembled)
      .replace(/\.[cm]?[jt]sx?$/, '')
      .replace(/\/index$/, '')
    return rel.startsWith('.') ? rel : `./${rel}`
  }
  const subpath = {
    server: 'server',
    ui: 'ui',
    schema: 'schema',
    worker: 'worker',
    shared: 'contracts',
    cli: 'cli',
  }[kind]
  return subpaths.has(subpath) ? `${packageName}/${subpath}` : null
}

/** A barrel's text with the line importing `from` now importing `to`. Unchanged when absent. */
export function repointBarrelLine(text, from, to) {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(
    new RegExp(`^((?:import \\{ \\w+ \\}|export \\*) from ')${esc}(')$`, 'm'),
    `$1${to}$2`
  )
}

/**
 * The `.rocketflare.json` record of a plugin package, from the tree form's: the anchor is the
 * package's `plugin.json`, `package` names it, `paths` are what `packageSurfacePaths` makes of the
 * app paths the plugin keeps (`appPaths`: its scaffold files, its skills' files and any files left
 * in its docs folder; the same answer `plugin add` gives for the plugin's release), and
 * `registries` the barrels that have its lines. Everything the host recorded (`source`,
 * `installedAt`, `history`, `addedDependencies`, `hostFiles`) is kept.
 */
export function packageSurface(surface, { id, packageName, appPaths, registries }) {
  const pkg = pluginPackageDir(id)
  const out = {}
  for (const [key, value] of Object.entries(surface)) {
    if (key === 'anchor') {
      out.anchor = `${pkg}/plugin.json`
      out.package = packageName
      continue
    }
    if (key === 'paths') {
      out.paths = packageSurfacePaths(id, appPaths)
      continue
    }
    if (key === 'registries') {
      out.registries = registries
      continue
    }
    if (key === 'package') continue
    out[key] = value
  }
  return out
}

/** Whether `file` is one of the manifest's declared scaffold globs or assembly files. */
export function isDeclaredScaffold(manifest, file) {
  const s = manifest?.scaffold ?? {}
  return (
    matchesAny(file, [...(s.files ?? []), ...(s.tests ?? [])]) ||
    assemblyFiles(manifest).includes(file)
  )
}
