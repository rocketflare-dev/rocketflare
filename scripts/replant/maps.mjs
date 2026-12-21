/**
 * The replant's path and symbol maps (`docs/REPLANT.md`): for one
 * pair of kit commits (a copy's pin and the 1.0 target), where every kit file at the pin went, and
 * where every name each kit module at the pin exported is exported in 1.0. The import rewriter
 * (`./rewrite-lib.mjs`) reads them; nothing here reads a copy.
 *
 * **The path map** is the inventory's (`createHomes` in `./inventory.mjs`): git's rename map from
 * the pin to the target, checked against the layout, the layout winning where its path exists in
 * 1.0. Each kit file's homes (two for a split file), with what the first home is in 1.0: a sealed
 * package module and its tier, a scaffold file, or nothing. A file of a kit example (every one the
 * release ships for copying: a copy that removed it has none of its files to import) is the app's,
 * where `pnpm examples add` writes it, its names answered from the package file it is copied from.
 * The kit's scripts (`scripts/`) are mapped by path too (1.0 moved many into a package's `bin/`), not
 * by name: the rewriter names their new place before calling a name gone.
 *
 * **The symbol map** is built from the sources, never from name guessing. The pin's modules are
 * parsed (`createExportReader`, oxc) in a tree extracted from git, so every export is followed to
 * its declaration; each name is then looked for at the 1.0 home of its module, then at the 1.0 home
 * of its declaring file, and answered from the target's own sources and `package.json` `exports`:
 *
 *   entry      exported by a public package entry (or kept by a scaffold file): rewrite to it
 *   renamed    exported under a new name with the same shape (the ledger's deprecation with an
 *              equal signature hash): rewrite the name too
 *   internal   only a kit-internal entry exports it: not importable by an app
 *   private    declared in a module no entry exports: not importable by an app
 *   gone       no 1.0 module has it; `replacement` says what the design put in its place, and
 *              `candidates` any same-named public member elsewhere
 *   ambiguous  several unrelated public declarations of the name: a person picks
 *   external   a third-party symbol the kit module re-exported: import it from the library
 *
 * Where a declaration is exported by several public entries, the entry at the module's own home
 * wins, then one the app-facing barrels (`apps/web/src/plugins/api/*`) re-export from, then the
 * declaring module's own entry; the others are recorded beside the choice.
 *
 * Built once per (pin, target) pair and cached under the kit checkout's ignored
 * `.upgrade/replant/maps/`, never inside a copy. Kit repository only (`kitOnly`).
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'
import { createExportReader } from '../../packages/kit-tools/src/repository/module-exports.mjs'
import { specifierLiterals } from '../../packages/kit-tools/src/repository/specifiers.mjs'
import { commitOf, lsTree } from './git-read.mjs'
import { createHomes } from './inventory.mjs'

const posix = path.posix
const KIT_ROOT = path.resolve(import.meta.dirname, '../..')

/** Bumped when the maps' shape or rules change: a cached map of another format is rebuilt. */
export const MAPS_FORMAT = 6

/**
 * The name the library exports for an `external` export known here as `name`: its `imported`
 * name, or `name` itself for a namespace (`export * as x from 'lib'`) or an unaliased one.
 */
const libraryName = (decl, name) => (decl.imported && decl.imported !== '*' ? decl.imported : name)

/** A module file: what an import can name and the export reader can parse. */
export const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/
const DECLARATION_FILE = /\.d\.[cm]?ts$/
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$|\.test-d\.ts$/
const PROBES = ['', '.ts', '.tsx', '.d.ts', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx']

/**
 * What the 1.0 design put in place of a kit module that has no home at all. The symbol map's `gone.replacement`, by the pin's path.
 */
export const GONE_MODULES = Object.freeze({
  'apps/web/src/api/services/knowledge/entity-types.ts':
    "a unit's `knowledgeEntityTypes` (on `defineDomain`), each type named `<domain>.<name>`",
  'apps/web/src/api/services/events/app-handlers.ts':
    "a unit's `eventHandlers` (on `defineDomain`); a handler's id becomes `handler:<domain>:<name>`",
  'apps/web/src/ui/lib/login-panel.ts':
    "the app's brand: `apps/web/src/brand.ts` (`tagline`) and `ui/brand/index.ts` (`loginPanelArt`)",
  'apps/cli/src/package-info.ts':
    "the CLI's runtime names: `NAMES` in `apps/cli/src/cli.ts` (`CliNames`, `@rocketflare/kit-cli/cli-names`)",
  'apps/cli/src/utils/brand.ts':
    "the CLI's runtime names: `NAMES` in `apps/cli/src/cli.ts` (`CliNames`, `@rocketflare/kit-cli/cli-names`)",
})

// ---------------------------------------------------------------- trees on disk

/** The paths of `ref` among `wanted` that exist there (git archive refuses a missing pathspec). */
function presentPaths(dir, ref, wanted) {
  const tree = lsTree(dir, ref)
  return wanted.filter(w => [...tree.keys()].some(p => p === w || p.startsWith(`${w}/`)))
}

/**
 * `ref`'s files under `paths`, unpacked into a new temporary folder outside every checkout:
 * `{ dir, cleanup }`. The export reader reads files, so each side of the maps is read from one.
 */
export function extractTree(repo, ref, paths) {
  const dir = mkdtempSync(path.join(tmpdir(), 'replant-tree-'))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  const present = presentPaths(repo, ref, paths)
  if (present.length === 0) return { dir, cleanup }
  const tar = path.join(dir, '.tree.tar')
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
  const a = spawnSync('git', ['-C', repo, 'archive', '-o', tar, ref, '--', ...present], { env })
  if (a.status !== 0) {
    cleanup()
    throw new Error(`git archive ${ref} failed in ${repo}: ${String(a.stderr).trim()}`)
  }
  const x = spawnSync('tar', ['-xf', tar, '-C', dir])
  rmSync(tar, { force: true })
  if (x.status !== 0) {
    cleanup()
    throw new Error(`could not unpack ${ref}: ${String(x.stderr).trim()}`)
  }
  return { dir, cleanup }
}

// ---------------------------------------------------------------- resolving specifiers in a tree

/** JSON with comments and trailing commas, as a tsconfig may be written. */
function looseJson(text) {
  const noComments = text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, str) =>
    str ? str : ''
  )
  return JSON.parse(noComments.replace(/,(\s*[}\]])/g, '$1'))
}

/**
 * The app's path aliases from `apps/web/tsconfig.json`'s `paths`, as `[pattern, target]` with
 * repo-relative targets (`['@/*', 'apps/web/src/*']`). `@/*` is always present: every release
 * since 0.1 has it, and a fixture need not write a tsconfig.
 */
export function webAliases(readText) {
  const out = []
  const text = readText('apps/web/tsconfig.json')
  if (text) {
    try {
      const paths = looseJson(text).compilerOptions?.paths ?? {}
      for (const [pattern, targets] of Object.entries(paths)) {
        const t = [targets].flat()[0]
        if (typeof t === 'string') out.push([pattern, posix.normalize(posix.join('apps/web', t))])
      }
    } catch {}
  }
  if (!out.some(([p]) => p === '@/*')) out.push(['@/*', 'apps/web/src/*'])
  // Exact patterns before wildcards, longer prefixes first.
  return out.sort(
    (a, b) => Number(a[0].endsWith('*')) - Number(b[0].endsWith('*')) || b[0].length - a[0].length
  )
}

/** A specifier through one alias list: the target path (maybe with an extension), or null. */
export function throughAliases(aliases, specifier) {
  for (const [pattern, target] of aliases) {
    if (pattern.endsWith('*')) {
      const prefix = pattern.slice(0, -1)
      if (specifier.startsWith(prefix)) return target.replace('*', specifier.slice(prefix.length))
    } else if (specifier === pattern) return target
  }
  return null
}

/**
 * Every workspace package of a tree: name → `{ dir, exports }` from each `package.json` under
 * `apps/*` and `packages/*`.
 */
export function workspacePackages(files, readText) {
  const out = new Map()
  for (const p of files) {
    const m = /^(apps|packages)\/[^/]+\/package\.json$/.exec(p)
    if (!m) continue
    try {
      const json = JSON.parse(readText(p))
      if (json?.name) out.set(json.name, { dir: posix.dirname(p), exports: json.exports ?? null })
    } catch {}
  }
  return out
}

const exportTarget = t =>
  typeof t === 'string' ? t : (t?.types ?? t?.default ?? t?.import ?? t?.node ?? null)

/** `@scope/name/sub` → the file its package's `exports` names (repo-relative), or null. */
export function throughPackage(packages, specifier) {
  const m = /^(@[^/]+\/[^/]+|[^@/][^/]*)(?:\/(.*))?$/.exec(specifier)
  if (!m) return null
  const pkg = packages.get(m[1])
  if (!pkg) return null
  const sub = m[2] ? `./${m[2]}` : '.'
  const exp = pkg.exports
  if (!exp || typeof exp !== 'object') return m[2] ? null : `${pkg.dir}/src/index`
  if (exp[sub] !== undefined) {
    const t = exportTarget(exp[sub])
    return t ? posix.normalize(posix.join(pkg.dir, t)) : null
  }
  for (const [key, value] of Object.entries(exp)) {
    if (!key.includes('*')) continue
    const [pre, post] = key.split('*')
    if (sub.startsWith(pre) && sub.endsWith(post) && sub.length >= pre.length + post.length) {
      const star = sub.slice(pre.length, sub.length - post.length)
      const t = exportTarget(value)
      return t ? posix.normalize(posix.join(pkg.dir, t.replace('*', star))) : null
    }
  }
  return null
}

/**
 * A resolver for one tree: `(importer, specifier)` → a repo path (with or without an extension)
 * or null for anything outside the repository. Relative paths, the web app's aliases, then the
 * workspace packages by their `exports`.
 */
export function createTreeResolver({ aliases, packages }) {
  return (importer, raw) => {
    const specifier = raw.replace(/\?.*$/, '')
    if (specifier.startsWith('.')) {
      return posix.normalize(posix.join(posix.dirname(importer), specifier))
    }
    const aliased = throughAliases(aliases, specifier)
    if (aliased) return aliased
    return throughPackage(packages, specifier)
  }
}

/** The file a resolved module path names in a tree (`has(path)`), probing extensions, or null. */
export function probeFile(has, modulePath) {
  if (!modulePath) return null
  const candidates = PROBES.map(p => `${modulePath}${p}`)
  if (/\.js$/.test(modulePath)) candidates.unshift(modulePath.replace(/\.js$/, '.ts'))
  if (/\.jsx$/.test(modulePath)) candidates.unshift(modulePath.replace(/\.jsx$/, '.tsx'))
  return candidates.find(c => has(c)) ?? null
}

// ---------------------------------------------------------------- the 1.0 side

/** A module path without its extension, a folder's `index` folded: `a/b/index.ts` → `a/b`. */
const bare = (p, keepIndex = false) => {
  const noExt = p.replace(/\.(?:d\.[cm]?ts|[cm]?[jt]sx?)$/, '')
  return keepIndex ? noExt : noExt.replace(/\/index$/, '')
}

/**
 * How an app imports a file of the 1.0 tree: `{ spec, tier, package? }`. A package entry is
 * `public` or `kit-internal` (by `/internal/` in its subpath) with its package specifier (a test
 * kit entry by the app's `@testkit/` alias); a package file no entry names is `private` with no
 * spec; any other file is `scaffold`, by the app's alias (`@/…`, `@rocketflare/shared/…`) or, with
 * `spec: null`, by a relative path the rewriter computes from the importer.
 */
export function createTargetSpecs({ packages, aliases }) {
  const byFile = new Map()
  for (const [name, pkg] of packages) {
    if (!pkg.exports || typeof pkg.exports !== 'object') continue
    const sealed = /^packages\/(?:kit|plugin)-/.test(pkg.dir)
    for (const [key, value] of Object.entries(pkg.exports)) {
      if (key.includes('*')) continue
      const t = exportTarget(value)
      if (!t) continue
      const file = posix.normalize(posix.join(pkg.dir, t))
      const spec = key === '.' ? name : `${name}/${key.slice(2)}`
      const tier = !sealed
        ? 'scaffold'
        : /(^|\/)internal(\/|$)/.test(key)
          ? 'kit-internal'
          : 'public'
      const list = byFile.get(file) ?? []
      list.push({ spec, tier, package: posix.basename(pkg.dir) })
      byFile.set(file, list)
    }
  }
  // An alias that names a package file is how the app writes it (`@testkit/unit`).
  const aliasOf = file => {
    for (const [pattern, target] of aliases) {
      if (pattern === '@/*') continue
      if (!pattern.endsWith('*')) {
        if (bare(target, true) === bare(file, true)) return pattern
        continue
      }
      const [pre, post] = target.split('*')
      if (!file.startsWith(pre)) continue
      const rest = file.slice(pre.length)
      if (post && !rest.endsWith(post)) continue
      return pattern.replace('*', post ? rest.slice(0, -post.length) : bare(rest, true))
    }
    return null
  }
  return file => {
    const entries = byFile.get(file)
    if (entries) {
      const first = entries[0]
      const alias = first.tier === 'public' ? aliasOf(file) : null
      return { ...first, spec: alias ?? first.spec, all: entries }
    }
    const pkg = /^packages\/((?:kit|plugin)-[^/]+)\//.exec(file)
    if (pkg) return { spec: null, tier: 'private', package: pkg[1] }
    if (file.startsWith('apps/web/src/')) {
      return { spec: `@/${bare(file.slice('apps/web/src/'.length))}`, tier: 'scaffold' }
    }
    if (file.startsWith('packages/shared/src/')) {
      return {
        spec: `@rocketflare/shared/${bare(file.slice('packages/shared/src/'.length), true)}`,
        tier: 'scaffold',
      }
    }
    return { spec: null, tier: 'scaffold' }
  }
}

/**
 * An entry of the test kit: its package, or the app's `@testkit/` alias for it. Production code
 * never imports one (the Worker build does not resolve the alias, and a fixture must not ship).
 * @param {{ spec: string, package?: string }} e
 */
export function isTestKitEntry(e) {
  return (
    e.package === 'kit-testkit' ||
    e.spec.startsWith('@testkit/') ||
    e.spec.startsWith('@rocketflare/kit-testkit')
  )
}

/**
 * Which public entry a name is imported from, when several export it: the entry the copy named
 * (`direct`), then one the app's plugin seam re-exports (`appFacing`), then the declaring file's
 * own entry, then the shortest specifier. The test kit's entries come after every other: a name
 * both the test kit and a production entry re-export (`ScheduledTask`: kit-sdk's `./jobs` and the
 * test kit's `./integration`) is the production entry's, or a plugin's production code would
 * import the test kit (the `@testkit/` alias is the shortest specifier there is). `others` are the
 * rest, in order.
 * @param {readonly { spec: string, package?: string, file?: string }[]} list
 * @param {{ direct?: string | null, declFile?: string, appFacing?: ReadonlySet<string> }} [options]
 * @returns {{ chosen: { spec: string, package?: string, file?: string }, others: string[] }}
 */
export function chooseEntry(list, { direct = null, declFile, appFacing = new Set() } = {}) {
  const order = e =>
    (isTestKitEntry(e) && e.spec !== direct ? 10 : 0) +
    (e.spec === direct
      ? 0
      : appFacing.has(e.spec)
        ? 1
        : e.file === declFile
          ? 2
          : 3 + e.spec.length / 1000)
  const sorted = [...list].sort((a, b) => order(a) - order(b) || (a.spec < b.spec ? -1 : 1))
  return { chosen: sorted[0], others: sorted.slice(1).map(e => e.spec) }
}

/**
 * A stub: a module that is nothing but `export * from '<one module>'` (the deprecated re-export
 * files 1.0 keeps at old paths for published plugins). Its one source, or null.
 */
export function stubSource(file, text) {
  let program
  try {
    program = parseSync(file, text, { sourceType: 'module' }).program
  } catch {
    return null
  }
  const body = program.body
  if (body.length === 0) return null
  if (!body.every(s => s.type === 'ExportAllDeclaration' && !s.exported)) return null
  const sources = new Set(body.map(s => s.source.value))
  return sources.size === 1 ? [...sources][0] : null
}

/** The ledger's rows at the target, by `<spec>#<name>`: `{ kind, tier, hash, deprecated? }`. */
function ledgerRows(readText, files) {
  const rows = new Map()
  for (const p of files) {
    if (!/^(docs\/ledger|packages\/kit-tools\/ledger)\/kit-[a-z-]+\.json$/.test(p)) continue
    let json
    try {
      json = JSON.parse(readText(p))
    } catch {
      continue
    }
    for (const [key, row] of Object.entries(json.rows ?? {})) {
      const hash = key.lastIndexOf('#')
      const head = key.slice(0, hash)
      const slash = head.indexOf('/')
      const pkg = head.slice(0, slash)
      const sub = head.slice(slash + 1)
      const spec = sub === '.' ? `@rocketflare/${pkg}` : `@rocketflare/${pkg}/${sub.slice(2)}`
      rows.set(`${spec}#${key.slice(hash + 1)}`, row)
    }
  }
  return rows
}

// ---------------------------------------------------------------- building

/** The pin's kit-only globs, read from its provenance file (`kitOnly`), as one matcher. */
function kitOnlyMatcher(globs) {
  const res = (globs ?? []).map(g => globToRegExp(g))
  return p => res.some(r => r.test(p))
}

/** The cache file of one (pin, target) pair, keyed by both commits and this module's own text. */
export function mapsCachePath(kitDir, pin, target) {
  const self = readFileSync(new URL(import.meta.url), 'utf8')
  const code = createHash('sha256').update(self).digest('hex').slice(0, 8)
  return path.join(
    kitDir,
    '.upgrade',
    'replant',
    'maps',
    `${pin.slice(0, 12)}-${target.slice(0, 12)}-f${MAPS_FORMAT}-${code}.json`
  )
}

/**
 * The maps for `pin` → `target` (refs in `kitDir`), from the cache when it holds them. `layout`
 * is the layout's prediction (`kitLayoutHome`); without it git alone answers. `cache: false` builds
 * without reading or writing the cache.
 */
export async function loadMaps({ kitDir = KIT_ROOT, pin, target = 'HEAD', layout, cache = true }) {
  const pinCommit = commitOf(kitDir, pin)
  const targetCommit = commitOf(kitDir, target)
  if (!pinCommit) throw new Error(`the pin ${pin} is not a commit in ${kitDir}`)
  if (!targetCommit) throw new Error(`the target ${target} is not a commit in ${kitDir}`)
  const file = mapsCachePath(kitDir, pinCommit, targetCommit)
  if (cache && existsSync(file)) {
    try {
      const maps = JSON.parse(readFileSync(file, 'utf8'))
      if (maps.format === MAPS_FORMAT) return { ...maps, cached: file }
    } catch {}
  }
  const maps = buildMaps({ kitDir, pin: pinCommit, target: targetCommit, layout })
  if (cache) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(maps)}\n`)
  }
  return maps
}

/**
 * Build the maps (no cache). `pin` and `target` are commits of `kitDir`. Returns
 * `{ format, pin, target, paths, symbols, problems, built }`; see the module comment.
 */
export function buildMaps({ kitDir = KIT_ROOT, pin, target, layout }) {
  const started = Date.now()
  const kitPin = lsTree(kitDir, pin)
  const kitTarget = lsTree(kitDir, target)
  const pinTree = extractTree(kitDir, pin, ['apps', 'packages', 'scripts', '.rocketflare.json'])
  const targetTree = extractTree(kitDir, target, ['apps', 'packages', 'scripts', 'docs/ledger'])
  const readIn = (tree, dir) => {
    const cache = new Map()
    return p => {
      if (cache.has(p)) return cache.get(p)
      let text = null
      if (tree.has(p)) {
        try {
          text = readFileSync(path.join(dir, p), 'utf8')
        } catch {}
      }
      cache.set(p, text)
      return text
    }
  }
  const readPin = readIn(kitPin, pinTree.dir)
  const readTarget = readIn(kitTarget, targetTree.dir)
  let pinManifest = {}
  try {
    pinManifest = JSON.parse(readPin('.rocketflare.json') ?? '{}')
  } catch {}
  const isKitOnly = kitOnlyMatcher(pinManifest.kitOnly)
  const { homeOf } = createHomes({
    kitDir,
    pin,
    target,
    kitPin,
    kitTarget,
    layout,
    isKitOnly,
    changes: false,
  })

  try {
    const pinPackages = workspacePackages(kitPin.keys(), readPin)
    const pinResolve = createTreeResolver({ aliases: webAliases(readPin), packages: pinPackages })
    const pinReader = createExportReader({ repoRoot: pinTree.dir, resolve: pinResolve })

    const targetAliases = webAliases(readTarget)
    const targetPackages = workspacePackages(kitTarget.keys(), readTarget)
    const targetResolve = createTreeResolver({ aliases: targetAliases, packages: targetPackages })
    const targetReader = createExportReader({ repoRoot: targetTree.dir, resolve: targetResolve })
    const specOf = createTargetSpecs({ packages: targetPackages, aliases: targetAliases })
    const hasTarget = p => kitTarget.has(p)
    const ledger = ledgerRows(readTarget, kitTarget.keys())

    // ---- 1.0: a stub's target, and every package entry's names by their declaration
    const stubs = new Map()
    const stubOf = file => {
      if (stubs.has(file)) return stubs.get(file)
      const text = CODE_FILE.test(file) ? readTarget(file) : null
      const src = text ? stubSource(file, text) : null
      const to = src ? probeFile(hasTarget, targetResolve(file, src)) : null
      stubs.set(file, to)
      return to
    }
    const byDeclaration = new Map()
    const byName = new Map()
    for (const [, pkg] of targetPackages) {
      if (!/^packages\/(?:kit|plugin)-/.test(pkg.dir) || !pkg.exports) continue
      for (const value of Object.values(pkg.exports)) {
        const t = exportTarget(value)
        if (!t) continue
        const file = posix.normalize(posix.join(pkg.dir, t))
        if (!CODE_FILE.test(file) || !hasTarget(file)) continue
        const entry = specOf(file)
        let names
        try {
          names = targetReader.exportsOf(file)
        } catch {
          continue
        }
        for (const n of names) {
          if (n.kind === 'external') continue
          const key = `${n.file}#${n.name}`
          const list = byDeclaration.get(key) ?? []
          for (const e of entry.all ?? [entry]) {
            const spec = e.tier === 'public' ? (entry.spec ?? e.spec) : e.spec
            if (!list.some(x => x.spec === spec)) {
              list.push({ spec, tier: e.tier, package: e.package, file })
            }
          }
          byDeclaration.set(key, list)
          const names2 = byName.get(n.name) ?? new Set()
          names2.add(key)
          byName.set(n.name, names2)
        }
      }
    }
    // The entries the app-facing barrels re-export from: preferred where a name has several.
    const appFacing = new Set()
    for (const p of kitTarget.keys()) {
      if (!/^apps\/web\/src\/plugins\/api\/[^/]+\.ts$|^apps\/web\/src\/plugins\/api\.ts$/.test(p)) {
        continue
      }
      try {
        for (const lit of specifierLiterals(p, readTarget(p) ?? '')) {
          if (lit.value.startsWith('@rocketflare/kit-')) appFacing.add(lit.value)
        }
      } catch {}
    }

    const choose = (list, direct, declFile) => chooseEntry(list, { direct, declFile, appFacing })

    /**
     * Every name a public entry of 1.0 exports, by name: its entries, the one to import first. A
     * name the copy added to a kit module that 1.0 ships itself is 1.0's (a `signature` item).
     */
    const exportedBy = {}
    for (const [name, keys] of byName) {
      const list = [...keys].flatMap(k =>
        (byDeclaration.get(k) ?? []).filter(e => e.tier === 'public')
      )
      if (list.length === 0) continue
      const { chosen, others } = choose(list, null, null)
      exportedBy[name] = [...new Set([chosen.spec, ...others])]
    }

    /** A public entry's name, with the ledger's rename (an equal-shaped deprecation) applied. */
    const named = (spec, name, base) => {
      const row = ledger.get(`${spec}#${name}`)
      const use = row?.deprecated?.use?.replace(/\(\)$/, '')
      if (!use || use === name) return base
      const same = ledger.get(`${spec}#${use}`)
      if (same && same.hash === row.hash) {
        return { ...base, to: 'renamed', name: use, from: name }
      }
      for (const [key, r] of ledger) {
        if (key.endsWith(`#${use}`) && r.hash === row.hash && r.tier === 'public') {
          return {
            ...base,
            to: 'renamed',
            spec: key.slice(0, key.lastIndexOf('#')),
            name: use,
            from: name,
          }
        }
      }
      return { ...base, deprecated: { use } }
    }

    /** An example's app file → the package file `pnpm examples add` copies to it (`homesOf`). */
    const exampleFrom = new Map()

    /** The answer for `name` at 1.0 file `home`, or null when that file does not export it. */
    const answerAt = (home, name, { local = false } = {}, seen = new Set()) => {
      if (seen.has(home)) return null
      seen.add(home)
      // An example's file in the app: the app's own module, holding what its package file exports.
      const from = exampleFrom.get(home)
      if (from) {
        let decl = null
        try {
          decl = targetReader.resolveExport(from, name)
        } catch {}
        if (!decl) return null
        return {
          to: 'entry',
          spec: specOf(home).spec,
          file: home,
          name,
          tier: 'scaffold',
          via: 'home',
        }
      }
      const stub = stubOf(home)
      if (stub) {
        const r = answerAt(stub, name, { local }, seen)
        return r ? { ...r, stub: home } : null
      }
      if (!CODE_FILE.test(home)) return null
      let decl
      try {
        decl = targetReader.resolveExport(home, name)
      } catch {
        return null
      }
      if (!decl) {
        if (!local) return null
        // Declared there but no longer exported (a contract narrowed in 1.0): private, not gone.
        const text = readTarget(home) ?? ''
        const re = new RegExp(
          `^(?:declare\\s+)?(?:const|let|var|function|async\\s+function|class|abstract\\s+class|type|interface|enum)\\s+${name}\\b`,
          'm'
        )
        return re.test(text) ? { to: 'private', file: home, name, unexported: true } : null
      }
      const at = specOf(home)
      if (decl.kind === 'external') return externalAnswer(home, at, name, decl)
      if (at.tier === 'scaffold') {
        return { to: 'entry', spec: at.spec, file: home, name, tier: 'scaffold', via: 'home' }
      }
      const declared = byDeclaration.get(`${decl.file}#${name}`) ?? []
      const pub = declared.filter(e => e.tier === 'public')
      if (at.tier === 'public' || pub.length > 0) {
        const list =
          at.tier === 'public' ? [{ spec: at.spec, tier: 'public', file: home }, ...pub] : pub
        const { chosen, others } = choose(list, at.tier === 'public' ? at.spec : null, decl.file)
        // Only the test kit re-exports it: a test may import it there, production code may not.
        const testKitOnly = list.every(isTestKitEntry)
          ? {
              testKitOnly: {
                file: decl.file,
                internal:
                  (at.tier === 'kit-internal' ? at.spec : null) ??
                  declared.find(e => e.tier === 'kit-internal')?.spec ??
                  null,
              },
            }
          : {}
        const base = {
          to: 'entry',
          spec: chosen.spec,
          name,
          tier: 'public',
          via: at.tier === 'public' && chosen.spec === at.spec ? 'home' : 'declaration',
          ...(others.filter(o => o !== chosen.spec).length > 0
            ? { others: [...new Set(others.filter(o => o !== chosen.spec))] }
            : {}),
          ...testKitOnly,
        }
        return named(chosen.spec, name, base)
      }
      const internal = declared.filter(e => e.tier === 'kit-internal')
      if (at.tier === 'kit-internal' || internal.length > 0) {
        const spec = at.tier === 'kit-internal' ? at.spec : internal[0].spec
        return { to: 'internal', spec, name, file: decl.file }
      }
      return { to: 'private', file: decl.file, name, package: at.package ?? null }
    }

    const homeCache = new Map()
    const homesOf = old => {
      if (homeCache.has(old)) return homeCache.get(old)
      const h = homeOf(old)
      const list = h.split ?? (h.path ? [h.path] : [])
      // An example's app file is not in the target's tree: the add writes it from `example.from`.
      const out = { home: h, list: list.filter(p => hasTarget(p) || h.example) }
      if (h.example) exampleFrom.set(h.path, h.example.from)
      homeCache.set(old, out)
      return out
    }

    /**
     * A library's name a kit module re-exports. Under its own name, from the library, as before.
     * Under an ALIAS (`export { EventType as AguiEventType } from '@ag-ui/core'`) the library has
     * no such export (TS2724): from the kit entry that re-exports it, when `home` is one, else
     * from the library by its own name (`EventType as AguiEventType`).
     */
    const externalAnswer = (home, at, name, decl) => {
      const own = libraryName(decl, name)
      if (own === name) return { to: 'external', spec: decl.file, name }
      if (home && at?.tier === 'public') {
        return named(at.spec, name, {
          to: 'entry',
          spec: at.spec,
          name,
          tier: 'public',
          via: 'home',
        })
      }
      if (home && at?.tier === 'scaffold') {
        return { to: 'entry', spec: at.spec, file: home, name, tier: 'scaffold', via: 'home' }
      }
      return { to: 'external', spec: decl.file, name: own }
    }

    /** One name of one pin module, followed to its 1.0 answer. */
    const resolveName = (file, exp) => {
      if (exp.kind === 'external') {
        if (libraryName(exp, exp.name) === exp.name)
          return { to: 'external', spec: exp.file, name: exp.name }
        for (const h of homesOf(file).list) {
          const r = answerAt(h, exp.name)
          if (r) return r
        }
        return externalAnswer(null, null, exp.name, exp)
      }
      const mine = homesOf(file).list
      const declared = exp.file !== file && kitPin.has(exp.file) ? homesOf(exp.file).list : []
      for (const h of [...new Set([...mine, ...declared])]) {
        const r = answerAt(h, exp.name)
        if (r) return r
      }
      // By name, among the packages that hold the module's homes.
      const near = new Set(
        [...mine, ...declared].map(p => /^packages\/([^/]+)\//.exec(p)?.[1]).filter(Boolean)
      )
      const decls = [...(byName.get(exp.name) ?? [])]
      const publicOf = key => (byDeclaration.get(key) ?? []).filter(e => e.tier === 'public')
      const close = decls.filter(
        k => near.has(/^packages\/([^/]+)\//.exec(k)?.[1]) && publicOf(k).length > 0
      )
      if (close.length !== 1) {
        for (const h of [...new Set([...mine, ...declared])]) {
          const r = answerAt(h, exp.name, { local: true })
          if (r) return r
        }
      }
      if (close.length === 1) {
        const pubs = publicOf(close[0])
        const { chosen, others } = choose(pubs, null, close[0].split('#')[0])
        const internal = (byDeclaration.get(close[0]) ?? []).find(e => e.tier === 'kit-internal')
        return named(chosen.spec, exp.name, {
          to: 'entry',
          spec: chosen.spec,
          name: exp.name,
          tier: 'public',
          via: 'name',
          ...(others.length > 0 ? { others } : {}),
          ...(pubs.every(isTestKitEntry)
            ? {
                testKitOnly: {
                  file: close[0].split('#')[0],
                  internal: internal?.spec ?? null,
                },
              }
            : {}),
        })
      }
      const candidates = (close.length > 1 ? close : decls)
        .flatMap(k =>
          publicOf(k)
            .slice(0, 1)
            .map(e => e.spec)
        )
        .sort()
      if (close.length > 1) return { to: 'ambiguous', name: exp.name, candidates }
      return {
        to: 'gone',
        name: exp.name,
        replacement: GONE_MODULES[file] ?? GONE_MODULES[exp.file] ?? null,
        ...(candidates.length > 0 ? { candidates } : {}),
      }
    }

    // ---- every kit file at the pin
    const paths = {}
    const symbols = {}
    const problems = []
    for (const old of [...kitPin.keys()].sort()) {
      if (isKitOnly(old)) continue
      if (!/^(?:apps|packages|scripts)\//.test(old)) continue
      const { home, list } = homesOf(old)
      const first = list[0] ?? null
      const stub = first ? stubOf(first) : null
      const at = first ? specOf(stub ?? first) : null
      const record = {
        homes: list,
        kind: home.kind,
        source: home.source,
        ...(home.example ? { example: home.example } : {}),
        ...(home.split ? { split: true } : {}),
        ...(at ? { tier: at.tier, spec: at.spec } : {}),
        ...(stub ? { stub: first, file: stub } : first ? { file: first } : {}),
        ...(!first && GONE_MODULES[old] ? { replacement: GONE_MODULES[old] } : {}),
      }
      paths[old] = record
      // A script's path is mapped (it may have moved into a package's `bin/`), never its names:
      // the symbol map is the packages' public surface.
      if (old.startsWith('scripts/')) continue
      if (!CODE_FILE.test(old) || DECLARATION_FILE.test(old) || TEST_FILE.test(old)) continue
      let exps
      try {
        exps = pinReader.exportsOf(old)
      } catch (e) {
        problems.push({ path: old, problem: String(e.message ?? e).split('\n')[0] })
        continue
      }
      const names = {}
      for (const exp of exps) names[exp.name] = resolveName(old, exp)
      symbols[old] = names
      // The whole module, for `export *`, a namespace import and `import()`: one 1.0 module
      // answers every name, or the module is split.
      const targets = new Set()
      let blocked = false
      for (const r of Object.values(names)) {
        if (r.to === 'entry' || r.to === 'renamed') targets.add(r.spec ?? `file:${r.file}`)
        else if (r.to !== 'external') blocked = true
      }
      if (targets.size > 1) record.parts = [...targets].sort()
      if (targets.size === 1 && !blocked) {
        const [only] = targets
        record.whole = only.startsWith('file:') ? { file: only.slice(5) } : { spec: only }
      }
    }
    // The kit's attribute and Symbol namespace as 1.0's packages write it (`rocketflare.<x>`): the
    // only `<slug>.<x>` tokens the rewriter gives back to the kit.
    const namespace = new Set()
    for (const p of kitTarget.keys()) {
      if (!/^packages\/kit-[^/]+\/src\//.test(p) || !CODE_FILE.test(p)) continue
      for (const m of (readTarget(p) ?? '').matchAll(
        /(?<![\w.@/-])rocketflare\.([a-z_$][\w$]*)/g
      )) {
        if (!/^(?:dev|local|json|git|example)$/.test(m[1])) namespace.add(m[1])
      }
    }
    return {
      format: MAPS_FORMAT,
      pin,
      target,
      paths,
      symbols,
      exportedBy,
      namespace: [...namespace].sort(),
      problems,
      built: { ms: Date.now() - started },
    }
  } finally {
    pinTree.cleanup()
    targetTree.cleanup()
  }
}

// ---------------------------------------------------------------- where an own file goes

/**
 * The share of a folder's kit files (the ones directly in it at the pin) below which 1.0 has
 * emptied it: a folder that keeps fewer than one file in ten (\`api/services/\` at the pin held
 * dozens, 1.0 keeps two) is no longer a kit folder an own file belongs beside, so the file moves as
 * from an empty one. The survey of copies found 54 to 109 own files per copy left in such folders
 * when only an empty folder counted.
 */
export const EMPTIED_SHARE = 0.1

/**
 * Where an own file of the copy lands in the 1.0 tree (R10): at its own path, unless the nearest
 * folder above it that held kit files at the pin holds none in 1.0, or keeps fewer than
 * \`EMPTIED_SHARE\` of the files directly in it at the pin (\`pinCounts\`, \`targetCounts\`: files directly
 * in each folder; without them only an empty folder counts) — the move emptied it into a package —
 * in which case it moves into `domain`'s folder when one domain alone uses it
 * (`inDomain`: a domain imports only its own folder), else under `apps/web/src/<slug>/` with the
 * same sub-path. Only web sources move; a test, a script or a contract keeps its path.
 *
 * `pinDirs` and `targetDirs` are the folders that hold at least one file in each tree.
 */
export function placeOwn(
  p,
  { slug, pinDirs, targetDirs, domain = null, pinCounts = null, targetCounts = null }
) {
  const root = 'apps/web/src/'
  if (!p.startsWith(root)) return p
  let dir = posix.dirname(p)
  while (dir !== '.' && dir !== 'apps/web/src' && !pinDirs.has(dir)) dir = posix.dirname(dir)
  if (dir === '.' || dir === 'apps/web/src') return p
  const had = pinCounts?.get(dir) ?? 0
  const emptied =
    !targetDirs.has(dir) || (had > 0 && (targetCounts?.get(dir) ?? 0) / had < EMPTIED_SHARE)
  if (!emptied) return p
  return domain ? inDomain(p, domain) : `${root}${slug}/${p.slice(root.length)}`
}

/**
 * `p` (a web source, a contract or a CLI source) inside domain `domain`'s folder: a web file's
 * `api/` part becomes the domain's `server/`, its `ui/` part stays `ui/`, the rest keeps its
 * sub-path; a contract goes to `packages/shared/src/<domain>/`, a CLI file to
 * `apps/cli/src/<domain>/`. A domain imports only its own folder, so this is where an own file
 * used by one domain alone can live.
 */
export function inDomain(p, domain) {
  for (const root of ['packages/shared/src/', 'apps/cli/src/']) {
    if (p.startsWith(root)) return `${root}${domain}/${p.slice(root.length)}`
  }
  const root = 'apps/web/src/'
  if (!p.startsWith(root)) return p
  const sub = p.slice(root.length)
  if (sub.startsWith(`${domain}/`)) return p
  if (sub.startsWith('api/')) return `${root}${domain}/server/${sub.slice(4)}`
  return `${root}${domain}/${sub}`
}

/**
 * The domain a file of the copy belongs to: its top folder under `apps/web/src/` when that folder
 * is one of `domains` (the copy's own top folders holding an `index.ts`); else null.
 */
export function domainOf(p, domains) {
  const m = /^apps\/web\/src\/([^/]+)\//.exec(p ?? '')
  return m && domains.has(m[1]) ? m[1] : null
}

/**
 * The domains of a copy: its own top folders under `apps/web/src/` (not a kit folder at the pin,
 * not the slug's) that hold an `index.ts`.
 */
export function copyDomains(files, { pinDirs, slug }) {
  const out = new Set()
  for (const f of files) {
    const m = /^apps\/web\/src\/([^/]+)\/index\.tsx?$/.exec(f)
    if (m && m[1] !== slug && !pinDirs.has(`apps/web/src/${m[1]}`)) out.add(m[1])
  }
  return out
}

/**
 * For each own file, the one domain every own importer of it belongs to (after their own
 * placement), or nothing when its importers are in no domain or in several. `importers` maps a
 * file to the own files importing it; `domainOfImporter(f)` names an importer's domain. Repeated
 * until nothing changes, so a helper of a helper follows its domain.
 */
export function homeDomains(importers, domainOfFile) {
  const home = new Map()
  for (let pass = 0; pass < 8; pass++) {
    let changed = false
    for (const [file, users] of importers) {
      if (home.has(file) || users.size === 0) continue
      const ds = new Set([...users].map(u => home.get(u) ?? domainOfFile(u)))
      if (ds.size === 1) {
        const [d] = ds
        if (d) {
          home.set(file, d)
          changed = true
        }
      }
    }
    if (!changed) break
  }
  return home
}

/** The number of files directly in each folder, for `placeOwn`'s share: `a/b/c.ts` counts for `a/b`. */
export function directCounts(files) {
  const out = new Map()
  for (const f of files) {
    const d = posix.dirname(f)
    out.set(d, (out.get(d) ?? 0) + 1)
  }
  return out
}

/** Every folder that holds a file, for `placeOwn`: `a/b/c.ts` gives `a` and `a/b`. */
export function foldersOf(files) {
  const out = new Set()
  for (const f of files) {
    let d = posix.dirname(f)
    while (d !== '.' && !out.has(d)) {
      out.add(d)
      d = posix.dirname(d)
    }
  }
  return out
}
