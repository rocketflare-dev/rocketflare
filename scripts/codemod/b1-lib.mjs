/**
 * The Phase B1 move, as pure functions (docs/plans/hybrid-kit-1-0-phase-b1.md): where each file
 * of a kit package goes, what each module specifier that names a moved file becomes, the package
 * graph after the move and its cycles, and the files the move writes (`package.json`,
 * `tsconfig.json`, the re-export stubs at old paths). `./b1.mjs` reads the checkout and drives them.
 *
 * Nothing here decides WHICH package a file belongs to: that is the package map
 * (`../lib/kit-packages.mjs`), read through the boundary lint's classifier. This module only maps a
 * classified file to its new home and rewrites what points at it.
 *
 * Kit repository only (`kitOnly`): a copy is never restructured by this script; the replant reuses
 * its specifier rewriting (plan §18, B1).
 */

import path from 'node:path'
import { entryTier, movedPathOf } from '../lib/kit-packages.mjs'
import { packageOfPath } from '../../packages/kit-tools/src/repository/source-roots.mjs'
import { pluginIdOfPath } from '../../packages/kit-tools/src/plugins/internal/surface.mjs'

const posix = path.posix

/** The extensions a module file may carry, longest first so `.d.ts` wins over `.ts`. */
export const MODULE_EXT = /\.(?:d\.mts|d\.ts|tsx|ts|mts|cts|mjs|cjs|jsx|js)$/

/**
 * Where `file` (repo-relative, a file of package `id`) goes: `packages/<id>/src/<path>`, the map's
 * `movedPathOf` (the layout for the nine packages that move first, folder roots for the rest; a
 * fixture's `roots` place its own packages), so the layout is decided in one place and a moved
 * file's subpath (`subpathOf`) is the one the lists and the ledger already carry. Null when no
 * rule places the file: the map claims a file it cannot place, which stops the move.
 */
export function destinationOf(id, file, roots) {
  return movedPathOf(id, file, roots)
}

/**
 * Files outside the package map's scope that belong to a package and move into its folder BESIDE
 * `src/`, as `[id, from, to]`: `from` a repo path (a folder ends in `/`), `to` the path under
 * `packages/<id>/`. A code file among them is the package's own, so its imports into the package
 * stay relative, rewritten between the new places; a `tsconfig.<name>.json` among them is a
 * program the package's `typecheck` runs after its own (`typecheckScript`).
 */
export const COMPANIONS = Object.freeze([
  // kit-contracts' type tests, and the two programs that compile them: the builders with nothing
  // registered (`tsconfig.kit.json`) and against a fixture registry (`tsconfig.kit-fixture.json`).
  Object.freeze(['kit-contracts', 'packages/shared/type-tests/', 'type-tests/']),
  Object.freeze(['kit-contracts', 'packages/shared/tsconfig.kit.json', 'tsconfig.kit.json']),
  Object.freeze([
    'kit-contracts',
    'packages/shared/tsconfig.kit-fixture.json',
    'tsconfig.kit-fixture.json',
  ]),
])

/** The package a companion file belongs to and where it goes, or null for any other file. */
export function companionOf(file, companions = COMPANIONS) {
  for (const [pkg, from, to] of companions) {
    const folder = from.endsWith('/')
    if (folder ? file.startsWith(from) : file === from) {
      return { pkg, dest: `packages/${pkg}/${to}${folder ? file.slice(from.length) : ''}` }
    }
  }
  return null
}

/** A program a package's `typecheck` runs: a `tsconfig.<name>.json` at the package's root. */
export function programName(dest, pkgDir) {
  const rel = posix.relative(pkgDir, dest)
  return /^tsconfig\.[^/]+\.json$/.test(rel) ? rel : null
}

/** A package's `typecheck`: its own program, then each extra one (`-p <tsconfig>`). */
export function typecheckScript(programs = []) {
  return ['tsc --noEmit', ...programs.map(p => `tsc --noEmit -p ${p}`)].join(' && ')
}

/** A `typecheck` script without the programs that left its package. */
export function withoutPrograms(script, programs) {
  const gone = new Set(programs.map(p => `tsc --noEmit -p ${p}`))
  return script
    .split(' && ')
    .filter(step => !gone.has(step.trim()))
    .join(' && ')
}

/**
 * Every destination claimed by two files, as `[dest, [files]]`: two roots of one package can
 * fold different folders onto one path (kit-testkit's `tests/kit/` and `tests/` both map to `''`).
 */
export function destinationClashes(moves) {
  const byDest = new Map()
  for (const { file, dest } of moves) {
    const list = byDest.get(dest) ?? []
    list.push(file)
    byDest.set(dest, list)
  }
  return [...byDest].filter(([, list]) => list.length > 1)
}

// ---------------------------------------------------------------- plugins and stubs

/** A file of an installed plugin's trees, which the move never rewrites. */
export const isPluginTree = file =>
  pluginIdOfPath(file) !== null || packageOfPath(file)?.kind === 'plugin'

/** Declared plugin entries a published plugin imports by their old path (docs/plugin-api.md). */
const PLUGIN_STUB_FILES = new Set([
  'apps/web/src/plugins/types.ts',
  'apps/web/src/plugins/api/ui-wiring.ts',
  'apps/web/src/db/schema/kit.ts',
  'apps/cli/src/plugins/api.ts',
  'apps/cli/src/plugins/types.ts',
])

/**
 * True when moving `file` of package `pkg` leaves a stub at its old path: a public module of
 * kit-contracts (every shared module is a declared plugin entry) or one of the declared entries
 * above. A kit-internal module was never a plugin's to import.
 */
export function leavesStub(pkg, file) {
  if (pkg !== 'kit-contracts' && !PLUGIN_STUB_FILES.has(file)) return false
  return entryTier(pkg, file) === 'public'
}

/** True when a specifier names a path (relative or absolute), not a bare package or alias. */
export const isRelative = s => s.startsWith('./') || s.startsWith('../') || s === '.' || s === '..'

/**
 * The relative specifier from `fromFile` to `toFile` (both repo-relative), written the way the
 * original specifier was: with the target's extension when the original carried one (`.mjs`
 * scripts, `.ts` imports), as the folder when the original named a folder's `index`, else without
 * the extension. Always starts with `./` or `../`.
 */
export function relativeSpecifier(fromFile, toFile, original) {
  const orig = original.replace(/\?.*$/, '')
  const query = original.slice(orig.length)
  let target = toFile
  const origHasExt = MODULE_EXT.test(orig) || /\.(?:css|json|svg|txt|md|html)$/.test(orig)
  const origNamesIndex = /(^|\/)index(\.[a-z.]+)?$/.test(orig)
  if (!origHasExt) {
    target = target.replace(MODULE_EXT, '')
    if (!origNamesIndex && /\/index$/.test(target)) target = target.slice(0, -'/index'.length)
  } else if (/\.m?js$/.test(orig) && /\.m?ts$/.test(target)) {
    // `./x.js` written for a `.ts` file (TypeScript's NodeNext spelling): keep the `.js` form.
    target = target.replace(/\.(m?)ts$/, '.$1js')
  }
  let rel = posix.relative(posix.dirname(fromFile), target)
  // A module beside a folder of its own name (`config.ts` and `config/`), imported from inside
  // that folder: the path is the folder itself (`''`, `..`), which would name its index. Climb to
  // the module's own folder and name it.
  if (rel === '' || /^\.\.(?:\/\.\.)*$/.test(rel)) {
    rel = posix.join(
      posix.relative(posix.dirname(fromFile), posix.dirname(target)),
      posix.basename(target)
    )
  }
  if (!rel.startsWith('.')) rel = `./${rel}`
  return `${rel}${query}`
}

/** `@rocketflare/<id>` plus the subpath (`.` is the package itself). */
export function packageSpecifier(id, subpath, scope = '@rocketflare/') {
  return subpath === '.' ? `${scope}${id}` : `${scope}${id}/${subpath.replace(/^\.\//, '')}`
}

/**
 * What one import becomes. `importer` and `target` are `{ file, dest, pkg }`: today's path, the
 * path after the move (equal to `file` for a file that stays) and its package id (null for the
 * shell, a domain, a plugin, a test). `tierOf(pkg, file)` answers `public`, `kit-internal` or null
 * (private) for a target file; `subpathOf(pkg, file)` its subpath.
 *
 * Returns `{ specifier, kind }`, where `kind` says why: `unchanged` (the target does not move and
 * the importer's position does not change the path), `relative` (same package, or both outside
 * every package), `package` (by name, through an entry), or a problem the move cannot make
 * resolve: `private` (by name into a module the package does not export), `escape` (a package
 * file reaching a file outside every package, which only the boundary lint's baseline allows today).
 */
export function rewriteImport({ importer, target, specifier, tierOf, subpathOf }) {
  const moved = importer.dest !== importer.file || target.dest !== target.file
  const samePackage = importer.pkg && importer.pkg === target.pkg
  if (samePackage) {
    const spec = relativeSpecifier(importer.dest, target.dest, specifier)
    return { specifier: spec, kind: spec === specifier ? 'unchanged' : 'relative' }
  }
  // A file with no subpath (a command beside `src/`, run by its path) has no name to import.
  const named = (pkg, file) => {
    const sub = subpathOf(pkg, file)
    return sub === null ? null : packageSpecifier(pkg, sub)
  }
  if (target.pkg && target.dest !== target.file) {
    const tier = tierOf(target.pkg, target.file)
    const spec = named(target.pkg, target.file)
    if (!tier || spec === null) return { specifier: spec, kind: 'private' }
    return { specifier: spec, kind: spec === specifier ? 'unchanged' : 'package' }
  }
  if (importer.pkg && importer.dest !== importer.file) {
    // A moved package file importing a file that does not move: another package not moved in
    // this run (by name), or the shell (an escape the move cannot express).
    if (target.pkg) {
      const tier = tierOf(target.pkg, target.file)
      const spec = named(target.pkg, target.file)
      return { specifier: spec, kind: tier && spec !== null ? 'package' : 'private' }
    }
    return { specifier, kind: 'escape' }
  }
  if (!moved || !isRelative(specifier)) return { specifier, kind: 'unchanged' }
  const spec = relativeSpecifier(importer.dest, target.dest, specifier)
  return { specifier: spec, kind: spec === specifier ? 'unchanged' : 'relative' }
}

/**
 * Text with each `{ start, end, text }` replacement applied (spans of the original, end
 * exclusive, never overlapping). Applied from the end so earlier offsets stay valid.
 */
export function applyReplacements(source, replacements) {
  const sorted = [...replacements].sort((a, b) => b.start - a.start)
  let out = source
  let last = Number.POSITIVE_INFINITY
  for (const r of sorted) {
    if (r.end > last) throw new Error(`overlapping replacements at ${r.start}`)
    out = `${out.slice(0, r.start)}${r.text}${out.slice(r.end)}`
    last = r.start
  }
  return out
}

/** `"x"` → `"y"`, keeping the original quote character. */
export const requote = (literal, value) => `${literal[0]}${value}${literal[literal.length - 1]}`

// ---------------------------------------------------------------- the graph after the move

/** `Map<pkg, Set<pkg>>` from `{ from, to }` package pairs, self-edges dropped. */
export function packageGraph(pairs) {
  const graph = new Map()
  for (const { from, to } of pairs) {
    if (!graph.has(from)) graph.set(from, new Set())
    if (!graph.has(to)) graph.set(to, new Set())
    if (from !== to) graph.get(from).add(to)
  }
  return graph
}

/**
 * The strongly connected components of more than one node (or a node with an edge to itself),
 * each sorted, by Tarjan's algorithm: every cycle the graph holds lies inside one of them.
 */
export function findCycles(graph) {
  let index = 0
  const stack = []
  const onStack = new Set()
  const idx = new Map()
  const low = new Map()
  const out = []
  const visit = v => {
    idx.set(v, index)
    low.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)
    for (const w of graph.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v), low.get(w)))
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)))
    }
    if (low.get(v) === idx.get(v)) {
      const scc = []
      let w
      do {
        w = stack.pop()
        onStack.delete(w)
        scc.push(w)
      } while (w !== v)
      if (scc.length > 1 || graph.get(v)?.has(v)) out.push(scc.sort())
    }
  }
  for (const v of [...graph.keys()].sort()) if (!idx.has(v)) visit(v)
  return out
}

/** A topological order of an acyclic graph, dependencies first; throws on a cycle. */
export function dependencyOrder(graph) {
  const order = []
  const state = new Map()
  const visit = (v, trail) => {
    if (state.get(v) === 'done') return
    if (state.get(v) === 'open') throw new Error(`cycle: ${[...trail, v].join(' → ')}`)
    state.set(v, 'open')
    for (const w of [...(graph.get(v) ?? [])].sort()) visit(w, [...trail, v])
    state.set(v, 'done')
    order.push(v)
  }
  for (const v of [...graph.keys()].sort()) visit(v, [])
  return order
}

// ---------------------------------------------------------------- what the move writes

/** The external package name a bare specifier names (`@scope/x/y` → `@scope/x`, `x/y` → `x`). */
export function externalName(specifier) {
  if (specifier.startsWith('node:') || specifier.startsWith('cloudflare:')) return null
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/**
 * `exports` for a package from its entries (`{ subpath, file }`, `file` its path AFTER the move):
 * one key per entry, no wildcard, so a module not listed does not resolve by name. Types and code
 * are the same source file (no build). Sorted by key, `.` first.
 */
export function exportsMap(entries, pkgDir, extra = {}) {
  const out = {}
  const sorted = [...entries].sort((a, b) =>
    a.subpath === '.' ? -1 : b.subpath === '.' ? 1 : a.subpath.localeCompare(b.subpath)
  )
  for (const e of sorted) out[e.subpath] = `./${posix.relative(pkgDir, e.file)}`
  return { ...out, ...extra }
}

/**
 * A package's `package.json`. `deps` are the kit packages it imports (workspace links), `external`
 * the third-party names its source imports with the version the workspace pins, `peers` the names
 * that must be one installed copy (declared as peers, and as dev dependencies on the same version
 * for its own typecheck). `reactTypes` are the React type packages a package with JSX compiles
 * against alone (`@types/react`, `@types/react-dom`, the workspace's versions): its own program
 * has no app to lend them, and without them a ledger hash that names a React type moves.
 */
export function packageJson({
  id,
  version,
  exports,
  deps,
  external,
  peers,
  sideEffects,
  node,
  programs = [],
  reactTypes = {},
}) {
  const sortObj = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
  const workspace = Object.fromEntries(deps.map(d => [`@rocketflare/${d}`, 'workspace:*']))
  const own = Object.fromEntries(Object.entries(external).filter(([n]) => !peers.includes(n)))
  const peer = Object.fromEntries(Object.entries(external).filter(([n]) => peers.includes(n)))
  const dev = {
    ...peer,
    typescript: '^7.0.2',
    ...(node ? { '@types/node': '^26.6.6' } : {}),
    ...reactTypes,
  }
  return {
    name: `@rocketflare/${id}`,
    version,
    private: true,
    license: 'MIT',
    type: 'module',
    sideEffects,
    exports,
    scripts: { typecheck: typecheckScript(programs) },
    ...(Object.keys(workspace).length + Object.keys(own).length > 0 && {
      dependencies: sortObj({ ...workspace, ...own }),
    }),
    ...(Object.keys(peer).length > 0 && { peerDependencies: sortObj(peer) }),
    devDependencies: sortObj(dev),
  }
}

/** A package's `tsconfig.json`: no paths, no baseUrl, explicit types (`package-typecheck`). */
export function tsconfigFor({ types, jsx, extraInclude = [] }) {
  return {
    extends: '../../tsconfig.base.json',
    compilerOptions: { types, ...(jsx && { jsx: 'react-jsx' }) },
    include: ['src/**/*', ...extraInclude],
  }
}

/**
 * The re-export stub left at a moved module's old path, for an importer the kit does not own (a
 * published plugin's declared entry). `export *` carries every named export and keeps one module
 * instance, so a class's identity is the package's; a default export is re-exported by name.
 */
export function stubSource(specifier, { hasDefault = false, reason }) {
  return [
    `// Moved to ${specifier}. ${reason}`,
    `export * from '${specifier}'`,
    ...(hasDefault ? [`export { default } from '${specifier}'`] : []),
    '',
  ].join('\n')
}

// ---------------------------------------------------------------- stylesheets

/** `@import "x"` / `@source "x"` lines of a stylesheet (never `@source inline(…)`). */
const CSS_PATH_LINE = /^(\s*@(import|source)\s+)(["'])([^"']+)\3(.*)$/

/** Every path an `@import` or `@source` line of `text` names: `{ value, how }` in line order. */
export function cssLiterals(text) {
  const out = []
  for (const line of text.split('\n')) {
    const m = CSS_PATH_LINE.exec(line)
    if (m) out.push({ value: m[4], how: m[2] })
  }
  return out
}

/** True when a stylesheet path is a glob (`@source "../components/**\/*.{ts,tsx}"`). */
export const isCssGlob = value => /[*?{[]/.test(value)

/**
 * `text` with each `@import` / `@source` path replaced by `rewrite({ value, how })` (null keeps
 * it). A rewritten `@source` line identical to one already kept is dropped: several globs of a
 * moved stylesheet collapse onto its package's one glob.
 */
export function rewriteStylesheet(text, rewrite) {
  const kept = new Set()
  const out = []
  for (const line of text.split('\n')) {
    const m = CSS_PATH_LINE.exec(line)
    if (!m) {
      out.push(line)
      continue
    }
    const value = rewrite({ value: m[4], how: m[2] })
    const next = value === null || value === m[4] ? line : `${m[1]}${m[3]}${value}${m[3]}${m[5]}`
    if (next !== line && kept.has(next)) continue
    kept.add(next)
    out.push(next)
  }
  return out.join('\n')
}

/**
 * The `@source` glob of a moved stylesheet (`dest`) that scans its package's whole `src/`, with
 * the file pattern of the glob it replaces (`*.{ts,tsx}`): a package is scanned by its own
 * stylesheet, whatever folders the layout gave its files.
 */
export function packageSourceGlob(dest, pkgDir, original) {
  const pattern = original.slice(original.lastIndexOf('/') + 1)
  let rel = posix.relative(posix.dirname(dest), `${pkgDir}/src`)
  if (rel === '') rel = '.'
  if (!rel.startsWith('.')) rel = `./${rel}`
  return `${rel}/**/${pattern}`
}

// ---------------------------------------------------------------- companion programs

/**
 * A moved program's `include` globs: a glob naming a folder of its package's old source
 * (`src/kit/**\/*`) names the folder the layout gave those files (`src/registry/**\/*`).
 * `folderOf(oldFolder)` answers the new folder (package-relative) when every file under the old
 * one went to one folder with the same paths below it, else null (the glob is kept and the
 * caller reports it). Other globs are kept.
 */
export function rewriteInclude(include, folderOf) {
  return include.map(glob => {
    const m = /^src\/(.+?)\/(\*\*\/\*.*)$/.exec(glob)
    if (!m) return glob
    const to = folderOf(`src/${m[1]}`)
    return to ? `${to}/${m[2]}` : glob
  })
}

/**
 * The one folder a recursive glob over `oldFolder` names after the move, repo-relative, or null.
 * `files` are a package's moves, `{ file, dest }`. The folder is the deepest one holding every
 * file that came from under `oldFolder` (the layout may put a kit-internal one a level down, in
 * `internal/`), and it qualifies only when no other file of the package lands under it, so the
 * glob reads the same files as before.
 */
export function gatheredFolder(oldFolder, files) {
  const prefix = `${oldFolder}/`
  const under = files.filter(f => f.file.startsWith(prefix))
  if (under.length === 0) return null
  const dirs = under.map(f => posix.dirname(f.dest).split('/'))
  const common = []
  for (let i = 0; dirs.every(d => i < d.length && d[i] === dirs[0][i]); i++) common.push(dirs[0][i])
  const dir = common.join('/')
  if (dir === '') return null
  const others = files.filter(f => !f.file.startsWith(prefix) && f.dest.startsWith(`${dir}/`))
  return others.length === 0 ? dir : null
}

// ---------------------------------------------------------------- the alone program's registry

/**
 * What a package's own typecheck registers in place of the app's `src/env.ts`, by the highest
 * server package its program reaches: the schema its database view needs
 * (`DatabaseRegistry.schema`) and the config its slice reads (`ConfigRegistry.config`), as
 * `[kit key of the module, type name]`. Compiled alone, kit-core's carriers (`c.get('db')`,
 * `JobContext`, `testHost.config(env)`) fall back to kit-core's own schema and config, and a
 * package's reads of its tables or keys through them fail. kit-mcp needs the agents' config as
 * well as its own: configs do not stack as the database views do. Measured (plan §18, Phase B, B1).
 */
export const ALONE_REGISTRATIONS = Object.freeze({
  'kit-ai': {
    schema: [['kit-ai/internal/database', 'AiSchema']],
    config: [['kit-ai/config', 'AiConfig']],
  },
  'kit-agents': {
    schema: [['kit-agents/internal/database', 'AgentsSchema']],
    config: [['kit-agents/config', 'AgentsConfig']],
  },
  'kit-mcp': {
    schema: [['kit-mcp/internal/database', 'McpSchema']],
    config: [
      ['kit-mcp/config', 'McpConfig'],
      ['kit-agents/config', 'AgentsConfig'],
    ],
  },
})

/**
 * The bindings a package compiled alone registers, in place of an app's `Cloudflare.Env`: the
 * test and eval kits hand the test env (`TestEnv`, the registered bindings plus secrets) to the
 * agent runtime, whose binding type (`AgentRunEnv`, the jobs queue) is all optional. Against the
 * read-only record of unknowns a package alone sees otherwise, that is TypeScript's weak-type
 * error (TS2559); registered, it is the binding the runtime reads. A neutral type: a type that
 * carries a Cloudflare one would cross the platform boundary (`cloudflare-alias`).
 */
export const ALONE_BINDINGS = Object.freeze({
  'kit-testkit': [['kit-agents/definition', 'AgentRunEnv']],
  'kit-evals': [['kit-agents/definition', 'AgentRunEnv']],
})

/**
 * The registrations package `id` compiles against: those of the highest of `ALONE_REGISTRATIONS`'
 * packages among itself and `deps` (the kit packages it imports), or null when it reaches none.
 */
export function aloneRegistrationsOf(id, deps) {
  const reach = new Set([id, ...deps])
  const top = Object.keys(ALONE_REGISTRATIONS).findLast(p => reach.has(p))
  return top ? ALONE_REGISTRATIONS[top] : null
}

/** The file a package's alone registrations live in, under its `src/`; never exported. */
export const ALONE_REGISTRY_FILE = 'registry.test-d.ts'

/**
 * The text of package `id`'s `src/registry.test-d.ts` for registrations `reg`
 * (`aloneRegistrationsOf`), or null for none. A module of its own package is imported relatively
 * (from `src/`), another package's by name; package names first, as the lint sorts them.
 */
export function aloneRegistrySource(id, reg, bindings = ALONE_BINDINGS[id] ?? []) {
  if (!reg) return null
  const spec = key => {
    const [pkg, ...rest] = key.split('/')
    return pkg === id ? `./${rest.join('/')}` : `@rocketflare/${key}`
  }
  const imports = new Map()
  for (const [key, name] of [...reg.schema, ...reg.config, ...bindings]) {
    const s = spec(key)
    imports.set(s, [...(imports.get(s) ?? []), name])
  }
  const lines = [
    '/**',
    " * The type registrations this package's own typecheck compiles against, in place of an app's",
    " * `src/env.ts`: without them kit-core's carriers fall back to kit-core's schema and config, and",
    " * this package's reads of its own tables and keys through them fail. Test-only: no entry exports",
    " * it, and an app's program never loads it.",
    ' */',
    ...[...imports]
      .sort(([a], [b]) =>
        a.startsWith('.') === b.startsWith('.') ? a.localeCompare(b) : a.startsWith('.') ? 1 : -1
      )
      .map(([s, names]) => `import type { ${names.sort().join(', ')} } from '${s}'`),
    '',
    "declare module '@rocketflare/kit-core/db/client' {",
    '  interface DatabaseRegistry {',
    `    schema: ${reg.schema.map(([, n]) => n).join(' & ')}`,
    '  }',
    '}',
    '',
    "declare module '@rocketflare/kit-core/config/registry' {",
    '  interface ConfigRegistry {',
    `    config: ${reg.config.map(([, n]) => n).join(' & ')}`,
    '  }',
    '}',
    '',
    ...(bindings.length > 0
      ? [
          "declare module '@rocketflare/kit-contracts/registry/registry' {",
          '  interface KitRegistry {',
          `    bindings: ${bindings.map(([, n]) => n).join(' & ')}`,
          '  }',
          '}',
          '',
        ]
      : []),
  ]
  return lines.join('\n')
}
