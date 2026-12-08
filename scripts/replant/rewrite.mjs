#!/usr/bin/env node
/**
 * `node scripts/replant.mjs rewrite <replant worktree> [--apply] [--json] [--from <ref>]
 * [--pin <ref>] [--to <ref>] [--also <path>]…` (also `node scripts/replant/rewrite.mjs …`): carries
 * a 0.x copy's own code onto the 1.0 tree of its replant worktree, its imports rewritten
 * (docs/plans/hybrid-kit-1-0-phase-b4.md, Part 3.2). The rules are `./rewrite-lib.mjs`; the maps
 * `./maps.mjs`.
 *
 * **What it reads.** The replant worktree is a linked git worktree of the copy's own repository
 * (the `replant/<version>` branch). The copy's 0.x tree is read from that repository's git at
 * `--from` (default: the replant's recorded branch point), never from its checkout. Its own
 * files are the ones the kit did not have at the pin (or had only as kit-only files), less the
 * files of an installed plugin (the plugin step's) and the migrations (carried whole).
 *
 * **What it writes**, with `--apply` only: each own code file at its 1.0 place (R10: under
 * `apps/web/src/<slug>/` where the move emptied its folder), its specifiers rewritten and the
 * rewritten text formatted with the app's Biome; and `--also` files (edited scaffold files the
 * replant carried, an own file patched since) rewritten in place. Once a report exists, a run
 * with `--also` writes those files and nothing else, and changes only their rows of the report,
 * whatever `--from` it resolves at. Every path is checked first (`writeProblem`: no `..`, no
 * symlink on the way, no file where a folder is needed; nothing git would ignore), every write is
 * inside the worktree, and a file 1.0 already has at an own file's place is never overwritten (an
 * item). The worktree must be a linked worktree: the copy's own checkout is refused. Without
 * `--apply` it prints the plan and writes nothing. A second run changes nothing.
 *
 * Exit 0 the plan was made (or applied) · 1 an error · 2 usage. Items never fail the run: they are
 * the agent loop's work.
 *
 * Kit repository only (`kitOnly`).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createExportReader } from '../../packages/kit-tools/src/repository/module-exports.mjs'
import { KIT } from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  biomeFormatter,
  ignoredWrites,
  writeProblem,
} from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { itemId, pluginOf } from './classify.mjs'
import { isEntry } from './common.mjs'
import { commitOf, lsTree, pathsDecisionsRemoved, readBlobs, tryGit } from './git-read.mjs'
import { findProvenance, kitLayoutHome, resolvePin } from './inventory.mjs'
import {
  CODE_FILE,
  copyDomains,
  createTreeResolver,
  directCounts,
  domainOf,
  extractTree,
  foldersOf,
  homeDomains,
  inDomain,
  loadMaps,
  placeOwn,
  probeFile,
  webAliases,
  workspacePackages,
} from './maps.mjs'
import { currentHome, rewriteFileOf } from './next-lib.mjs'
import { loadPinRename } from './normalise.mjs'
import {
  declarationSignature,
  ITEM_KINDS,
  reversalFor,
  reverseNames,
  rewriteSource,
} from './rewrite-lib.mjs'
import { loadWorktreeState } from './status.mjs'

const KIT_ROOT = path.resolve(import.meta.dirname, '../..')

const REMOVED_REASON = 'a closed decision deleted or moved it since the rewrite carried it'

export const USAGE =
  'usage: node scripts/replant.mjs rewrite <replant worktree> [--apply] [--json] [--from <ref>]\n' +
  '         [--pin <ref>] [--to <ref>] [--kit <dir>] [--also <path>]…\n' +
  '  Rewrites the imports of the copy’s own code onto the 1.0 tree of its replant worktree.\n' +
  '  A plan by default; --apply writes, inside the worktree only.'

export class RewriteError extends Error {}

export function parseArgs(argv) {
  const args = { apply: false, json: false, also: [] }
  const value = (i, flag) => {
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`)
    return v
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    try {
      if (a === '--apply') args.apply = true
      else if (a === '--json') args.json = true
      else if (a === '--help' || a === '-h') args.help = true
      else if (a === '--from') args.from = value(i++, a)
      else if (a === '--pin') args.pin = value(i++, a)
      else if (a === '--to') args.to = value(i++, a)
      else if (a === '--kit') args.kit = value(i++, a)
      else if (a === '--also') args.also.push(value(i++, a))
      else if (a.startsWith('--')) return { error: `unknown option ${a}` }
      else if (args.worktree === undefined) args.worktree = a
      else return { error: `unexpected argument ${a}` }
    } catch (e) {
      return { error: e.message }
    }
  }
  return args
}

/** The real path of `p`, through its nearest existing folder when it does not exist yet. */
const real = p => {
  const abs = path.resolve(p)
  try {
    return realpathSync(abs)
  } catch {
    const parent = path.dirname(abs)
    return parent === abs ? abs : path.join(real(parent), path.basename(abs))
  }
}
const inside = (dir, p) => {
  const rel = path.relative(real(dir), real(p))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * The worktree's checks: the root of a LINKED git worktree (so never the copy's own checkout),
 * and not the kit checkout. `{ top, commonDir }` or a thrown `RewriteError`.
 */
export function checkWorktree(worktree, kitDir) {
  if (!existsSync(worktree)) throw new RewriteError(`no such directory: ${worktree}`)
  const top = tryGit(worktree, ['rev-parse', '--show-toplevel'])
  if (!top.ok || real(top.out.trim()) !== real(worktree)) {
    throw new RewriteError(`${worktree} is not the root of a git worktree`)
  }
  if (inside(kitDir, worktree) || inside(worktree, kitDir)) {
    throw new RewriteError(
      `${worktree} is the kit checkout (or holds it): give the replant worktree`
    )
  }
  const gitDir = tryGit(worktree, ['rev-parse', '--absolute-git-dir']).out.trim()
  const common = tryGit(worktree, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]).out.trim()
  if (!gitDir || !common || real(gitDir) === real(common)) {
    throw new RewriteError(
      `${worktree} is a repository's main checkout, not a replant worktree: the rewriter writes only in the worktree \`replant.mjs plant\` made (git worktree add … replant/<version>)`
    )
  }
  return { top: real(worktree), commonDir: real(common) }
}

/** The replant's state, found as every step finds it; a worktree with none is refused. */
function replantStateOf(worktree) {
  const loaded = loadWorktreeState(worktree)
  if (loaded.problem) throw new RewriteError(loaded.problem)
  return loaded.state
}

/** The copy's 0.x commit: `--from`, else the replant's branch point, else its `main`. */
function fromRef(state, flag) {
  return flag ?? state.copy?.base ?? state.copy?.main ?? 'main'
}

/**
 * The plugin package a file is, or becomes: `packages/plugin-<id>/…`, or an app plugin's 0.x tree
 * `apps/web/src/plugins/<id>/…`, which `plugin convert` makes that package. Null otherwise.
 */
export function pluginPackageOf(file) {
  const m =
    /^packages\/plugin-([^/]+)\//.exec(file ?? '') ??
    /^apps\/web\/src\/plugins\/([^/]+)\//.exec(file ?? '')
  return m && m[1] !== 'api' ? `packages/plugin-${m[1]}` : null
}

/**
 * Where a symbol the copy added to a kit file should go: inside `domain`'s folder when the file
 * importing it is a domain's (a domain imports only its own folder and contracts: `inDomain`);
 * inside the importer's plugin package when it is one (`pluginPackageOf`: a package imports no
 * app file), its `./public` entry for code, `tests/` for a test helper; else the app's own place
 * for that file, under the slug.
 */
export function suggestHome(kitPath, slug, domain = null, importer = null) {
  const pkg = pluginPackageOf(importer)
  if (pkg) {
    return kitPath.startsWith('apps/web/tests/')
      ? `${pkg}/tests/${path.posix.basename(kitPath)}`
      : `${pkg}/src/public.ts`
  }
  if (domain && !kitPath.startsWith('apps/web/tests/')) {
    const home = inDomain(kitPath, domain)
    if (home !== kitPath) return home
  }
  const roots = ['apps/web/src/', 'packages/shared/src/', 'apps/cli/src/', 'apps/web/tests/']
  const root = roots.find(r => kitPath.startsWith(r))
  if (!root) return `an app file of its own beside ${kitPath}`
  return `${root}${slug}/${kitPath.slice(root.length)}`
}

/** The module specifiers a source text names: static and dynamic imports, re-exports, require. */
export function specifiersOf(text) {
  const out = new Set()
  const re =
    /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.mock\s*\(\s*)(['"])([^'"\n]+)\1/g
  for (const m of text.matchAll(re)) out.add(m[2])
  return [...out]
}

/**
 * Plan the rewrite (and carry it out with `apply`). Returns the plan: the copy, the pin, the
 * files (`{ path, from, status: 'carry'|'rewrite'|'unchanged'|'edited'|'collision'|'refused', counts }`),
 * the items, and what was written.
 */
export async function planRewrite(options) {
  const kitDir = path.resolve(options.kitDir ?? KIT_ROOT)
  const worktree = path.resolve(options.worktree)
  checkWorktree(worktree, kitDir)
  const state = replantStateOf(worktree)
  const from = fromRef(state, options.from)
  const fromCommit = commitOf(worktree, from)
  if (!fromCommit) throw new RewriteError(`--from ${from} is not a commit of the copy's repository`)
  const copyTree = lsTree(worktree, fromCommit)
  const readCopyBlob = p => {
    const e = copyTree.get(p)
    return e ? (readBlobs(worktree, [e.oid]).get(e.oid)?.toString('utf8') ?? null) : null
  }
  const prov = findProvenance(copyTree, oids => readBlobs(worktree, oids))
  if (!prov?.manifest.app?.slug) {
    throw new RewriteError(
      `the copy at ${from} has no provenance file with app.slug: not a copy of the kit`
    )
  }
  const app = prov.manifest.app
  const pin = resolvePin(kitDir, prov.manifest.kit, options.pin)
  if (pin.error) throw new RewriteError(pin.error)
  const target = commitOf(kitDir, options.to ?? 'HEAD')
  if (!target) throw new RewriteError(`--to ${options.to} is not a commit of the kit`)

  const layout = options.layout ?? (await kitLayoutHome(kitDir, { pin: pin.commit, target })).layout
  const maps =
    options.maps ??
    (await loadMaps({ kitDir, pin: pin.commit, target, layout, cache: options.cache ?? true }))
  const kitPin = lsTree(kitDir, pin.commit)
  const kitTarget = lsTree(kitDir, target)
  let pinManifest = {}
  try {
    const e = kitPin.get('.rocketflare.json')
    pinManifest = e ? JSON.parse(readBlobs(kitDir, [e.oid]).get(e.oid).toString('utf8')) : {}
  } catch {}

  // ---- the names to give back to the kit
  const lib = await loadPinRename(kitDir, pin.commit)
  let reversal
  let isKitOnly
  try {
    const kitOnly = lib.upgrade?.kitOnlyGlobs
      ? lib.upgrade.kitOnlyGlobs(pinManifest)
      : (pinManifest.kitOnly ?? [])
    isKitOnly = lib.upgrade?.matchesAny ? p => lib.upgrade.matchesAny(p, kitOnly) : () => false
    const names = lib.rename.deriveNames(app.slug, app.display, { domain: app.domain })
    // 1.0's fixed names: the workbench's own rename library (the workbench is the 1.0 release).
    reversal = reversalFor({
      slug: app.slug,
      translate: t => lib.rename.applyReplacements(t, names).text,
      fixedNames: KIT.fixed,
      namespaceTokens: maps.namespace ?? [],
    })
  } finally {
    lib.cleanup?.()
  }

  // ---- the copy's files: which are its own, and where each goes
  // `own` (a measuring harness's, never the command's): paths to treat as the copy's own.
  // `plugins` (the plugin step's, never the command's): the ids of app-owned plugins whose files,
  // and only those, are rewritten in place; nothing is written and the texts come back as `texts`.
  const plugins = (prov.manifest.surfaces ?? []).filter(s => s.kind === 'plugin')
  const onlyPlugins = options.plugins ? new Set(options.plugins) : null
  const forcedOwn = new Set(options.own ?? [])
  if (onlyPlugins) {
    for (const p of copyTree.keys())
      if (onlyPlugins.has(pluginOf(p, plugins)?.id) && CODE_FILE.test(p)) forcedOwn.add(p)
  }
  const isKitFile = p => kitPin.has(p) && !isKitOnly(p) && !forcedOwn.has(p)
  const pinKit = [...kitPin.keys()].filter(p => !isKitOnly(p))
  const pinDirs = foldersOf(pinKit)
  const targetDirs = foldersOf(kitTarget.keys())
  const pinCounts = directCounts(pinKit)
  const targetCounts = directCounts(kitTarget.keys())
  const domains = copyDomains(copyTree.keys(), { pinDirs, slug: app.slug })
  /** Own file → the one domain all its own importers are in (filled once resolving is set up). */
  let homeOf = new Map()
  const placeOf = p =>
    isKitFile(p) || forcedOwn.has(p)
      ? p
      : placeOwn(p, {
          slug: app.slug,
          pinDirs,
          targetDirs,
          pinCounts,
          targetCounts,
          domain: homeOf.get(p) ?? null,
        })
  const own = []
  const skipped = { plugin: 0, migrations: 0 }
  for (const p of [...copyTree.keys()].sort()) {
    if (isKitFile(p) || !CODE_FILE.test(p)) continue
    if (onlyPlugins && !forcedOwn.has(p)) continue
    if (p.startsWith('apps/web/migrations/')) {
      skipped.migrations += 1
      continue
    }
    if (pluginOf(p, plugins) && !forcedOwn.has(p)) {
      skipped.plugin += 1
      continue
    }
    own.push(p)
  }

  // ---- resolving a specifier where the copy wrote it
  const copyPackages = new Map()
  for (const [name, pkg] of workspacePackages(copyTree.keys(), readCopyBlob)) {
    copyPackages.set(reverseNames(name, reversal).text, pkg)
  }
  const copyAliases = webAliases(readCopyBlob)
  const resolveIn = createTreeResolver({ aliases: copyAliases, packages: copyPackages })
  const hasCopy = p => copyTree.has(p)
  const resolveOld = (importer, specifier) => {
    const modulePath = resolveIn(importer, specifier)
    if (!modulePath) return { kind: 'external' }
    const file = probeFile(hasCopy, modulePath)
    if (!file) {
      // A workspace package's subpath the copy's `exports` did not list, or a broken path.
      return { kind: 'missing', path: modulePath }
    }
    return { kind: isKitFile(file) ? 'kit' : 'own', path: file }
  }
  // ---- which domain uses each own file: its importers among the own files, resolved as the
  // copy wrote them; a file only one domain uses goes into that domain when 1.0 empties its folder.
  if (domains.size > 0) {
    const importers = new Map()
    for (const p of own) {
      const text = readCopyBlob(p)
      if (text === null) continue
      for (const spec of specifiersOf(text)) {
        const r = resolveOld(p, spec)
        if (r.kind !== 'own' || r.path === p) continue
        if (!importers.has(r.path)) importers.set(r.path, new Set())
        importers.get(r.path).add(p)
      }
    }
    homeOf = homeDomains(importers, f => domainOf(f, domains))
  }
  let copyReader = null
  let copyExtract = null
  const exportCache = new Map()
  const copyExports = kitPath => {
    if (exportCache.has(kitPath)) return exportCache.get(kitPath)
    if (!copyReader) {
      copyExtract = extractTree(worktree, fromCommit, ['apps', 'packages'])
      copyReader = createExportReader({ repoRoot: copyExtract.dir, resolve: resolveIn })
    }
    let names = null
    try {
      names = new Set(copyReader.exportsOf(kitPath).map(e => e.name))
    } catch {}
    exportCache.set(kitPath, names)
    return names
  }

  /**
   * The copy's own module a name the copy added to a kit module really comes from, when the kit
   * module only re-exports it (`export { x } from '<own module>'`, `export * from …`): an export
   * line in a barrel, not code added to the kit. Null for a name declared in the kit module itself,
   * or one the own module does not export under the same name.
   */
  const copyExportOrigin = (kitPath, name) => {
    if (!copyExports(kitPath)?.has(name)) return null
    try {
      const file = copyReader.exportsOf(kitPath).find(e => e.name === name)?.file
      if (!file || file === kitPath || isKitFile(file) || !hasCopy(file)) return null
      return copyReader.exportsOf(file).some(e => e.name === name) ? file : null
    } catch {
      return null
    }
  }

  /**
   * The kit module a name the copy's version of a kit module re-exports comes from, when it is a
   * kit file (a type the copy made reachable from a barrel): its 1.0 answer is that module's.
   */
  const copyKitOrigin = (kitPath, name) => {
    if (!copyExports(kitPath)?.has(name)) return null
    try {
      const file = copyReader.exportsOf(kitPath).find(e => e.name === name)?.file
      return file && file !== kitPath && isKitFile(file) ? file : null
    } catch {
      return null
    }
  }

  /**
   * Where the copy changed the signature of `name` imported from kit file `kitPath`
   * (`declarationSignature` of the copy's text, its names given back to the kit, against the
   * pin's): the declaring kit file (`kitPath`, or the one its barrel re-exports the name from), or
   * false. The copy's callers were then written against its own form.
   */
  const signatureCache = new Map()
  const copyChangedSignature = (kitPath, name, seen = new Set()) => {
    const key = `${kitPath}#${name}`
    if (signatureCache.has(key)) return signatureCache.get(key)
    // A kit barrel that only re-exports the name (the evals' `kit/index.ts` and `agentHarness`)
    // declares nothing itself: compare the kit file the copy's barrel takes it from.
    if (!seen.has(key)) {
      seen.add(key)
      let from = null
      try {
        from = copyReader.exportsOf(kitPath).find(x => x.name === name)?.file ?? null
      } catch {
        from = null
      }
      if (from && from !== kitPath && isKitFile(from) && !seen.has(`${from}#${name}`)) {
        const changed = copyChangedSignature(from, name, seen)
        signatureCache.set(key, changed)
        return changed
      }
    }
    let changed = false
    const e = kitPin.get(kitPath)
    const copyText = readCopyBlob(kitPath)
    if (e && copyText !== null) {
      const pinText = readBlobs(kitDir, [e.oid]).get(e.oid)?.toString('utf8') ?? ''
      if (pinText !== copyText) {
        const before = declarationSignature(kitPath, pinText, name)
        const after = declarationSignature(kitPath, reverseNames(copyText, reversal).text, name)
        changed = before !== null && after !== null && before !== after ? kitPath : false
      }
    }
    signatureCache.set(key, changed)
    return changed
  }

  /**
   * Whether the copy's own text of kit file `kitPath` uses `name` beyond declaring it: a helper the
   * copy added there for its own edit to that module (the chat's `isAppPath`), which goes with
   * the edit wherever 1.0 keeps the module, not into an app file.
   */
  const copyUsesAddedName = (kitPath, name) => {
    const text = readCopyBlob(kitPath)
    if (text === null) return false
    const uses = text.match(new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, '\\$')}\\b`, 'g'))
    return (uses?.length ?? 0) >= 2
  }

  const ctx = {
    reversal,
    resolveOld,
    maps,
    placeOf,
    copyExports,
    copyExportOrigin,
    copyKitOrigin,
    copyChangedSignature,
    copyUsesAddedName,
    suggestHome: (p, importer) =>
      suggestHome(
        p,
        app.slug,
        domainOf(importer, domains) ?? homeOf.get(importer) ?? null,
        importer
      ),
  }

  const inWorktree = p => existsSync(path.join(worktree, p))
  const homes = new Map()
  /**
   * Where an own file of the copy is on the replant branch now, else the place computed for it.
   * A first run puts every own file at its computed place itself, so it asks nothing of the branch.
   */
  const homeNow = p => {
    if (!alsoOnly) return placeOf(p)
    if (!homes.has(p)) homes.set(p, currentHome(state, worktree, p) ?? placeOf(p))
    return homes.get(p)
  }
  /**
   * `resolveOld` for a file `--also` names, read where it sits now (`place`). A specifier naming a
   * worktree file the copy does not have, or a relative one in a file that moved, is 1.0's own or
   * already re-pointed: left alone. Any other resolves as the copy wrote it, from its old place.
   */
  const resolveNamed = (place, absent) => (old, spec) => {
    const here = resolveIn(place, spec)
    const named = here !== null && probeFile(inWorktree, here) !== null
    const relativeMoved = old !== place && spec.startsWith('.')
    if (named && relativeMoved) return { kind: 'external' }
    // Already pointed at the 1.0 place of an own file that is not there: it moved since, or the
    // import waits for it (an earlier run's `not-carried`, whatever commit this run reads).
    const at = p => ownAt.has(p) || waitingBefore.has(p)
    const place1 = named || here === null ? null : probeFile(at, here)
    if (place1) {
      const target = ownAt.get(place1) ?? waitingBefore.get(place1)
      if (inWorktree(homeNow(target))) return { kind: 'own', path: target }
      absent.set(spec, { target, place: place1 })
      return { kind: 'external' }
    }
    // A relative specifier the first run kept pointing at a kit file's old path resolves from here.
    const kept = relativeMoved ? resolveOld(place, spec) : null
    const r = kept && kept.kind !== 'missing' ? kept : resolveOld(old, spec)
    if (r.kind === 'missing') {
      if (named) return { kind: 'external' }
      // With no path, a relative specifier that names nothing is reported and left as written.
      return relativeMoved ? { kind: 'missing' } : r
    }
    if (r.kind === 'own' && !inWorktree(homeNow(r.path))) {
      absent.set(spec, { target: r.path, place: homeNow(r.path) })
    }
    return r
  }

  // ---- each file
  const carriedBefore = new Set()
  let before = null
  try {
    before = JSON.parse(readFileSync(rewriteFileOf(state), 'utf8'))
    for (const f of before.files ?? []) if (f.carried) carriedBefore.add(f.path)
  } catch {}
  const also = options.also ?? []
  // Once the rewrite has run, an `--also` run is about the files it names and no other: the rest
  // of the report stands, whatever `--from` this run resolves at.
  const alsoOnly = also.length > 0 && Array.isArray(before?.files) && !onlyPlugins
  const ownAt = new Map(own.map(p => [placeOf(p), p]))
  const waitingBefore = new Map(
    (before?.items ?? []).filter(i => i.kind === 'not-carried').map(i => [i.place, i.ownFile])
  )
  const namedHere = new Set(also.filter(p => existsSync(path.join(worktree, p))))
  // A path an earlier run carried, or a closed decision deleted or moved, that is gone from the
  // worktree now stays gone: what is at HEAD is the replant's, the 0.x snapshot only its source.
  const removedByDecision = pathsDecisionsRemoved(worktree)
  const files = []
  const items = []
  const writes = new Map()
  /** Old paths of moved own files the carry left as the copy's bytes: removed with `--apply`. */
  const removals = []
  try {
    const todo = [
      ...(alsoOnly ? [] : own)
        .map(p => ({ from: p, to: placeOf(p), carried: true }))
        .filter(f => !namedHere.has(f.to)),
      ...also.map(p => ({
        from: p,
        to: p,
        carried: false,
        ownFrom: ownAt.get(p) ?? before?.files?.find(f => f.carried && f.path === p)?.from ?? null,
      })),
    ]
    for (const f of todo) {
      const record = {
        path: f.to,
        from: f.ownFrom ?? f.from,
        carried: f.carried || f.ownFrom != null,
      }
      files.push(record)
      const problem = writeProblem(worktree, f.to)
      if (problem) {
        record.status = 'refused'
        record.reason = problem
        continue
      }
      const abs = path.join(worktree, f.to)
      const present = existsSync(abs)
      if (f.carried && !present && (carriedBefore.has(f.to) || removedByDecision.has(f.to))) {
        record.status = 'removed'
        record.reason = REMOVED_REASON
        continue
      }
      // 1.0's own file at an own file's place: never overwritten. A file an earlier run carried
      // there is the copy's, and is rewritten in place.
      if (f.carried && present && kitTarget.has(f.to) && !carriedBefore.has(f.to)) {
        record.status = 'collision'
        items.push({
          id: itemId('collision', `${f.to}\0\0`),
          kind: 'collision',
          file: f.to,
          line: 1,
          specifier: '',
          detail: `1.0 has its own ${f.to}; the copy's own file was not carried`,
        })
        continue
      }
      if (!f.carried && !present) {
        record.status = 'refused'
        record.reason = 'not in the worktree'
        continue
      }
      // A carried file is always rewritten from the copy's own text, so a second run computes the
      // same result and the same item ids; what is on disk is only compared with it.
      const source = f.carried ? readCopyBlob(f.from) : readFileSync(abs, 'utf8')
      if (source === null) {
        record.status = 'refused'
        record.reason = 'unreadable'
        continue
      }
      const absent = new Map()
      const r = rewriteSource({
        file: f.to,
        oldFile: f.ownFrom ?? f.from,
        text: source,
        ctx: f.carried ? ctx : { ...ctx, placeOf: homeNow, resolveOld: resolveNamed(f.to, absent) },
      })
      // Only an `--also` run leaves an own file out: a full run carries each to its place.
      const notCarried = alsoOnly ? [...absent] : []
      items.push(
        ...r.items,
        ...notCarried.map(([specifier, { target, place }]) => ({
          id: itemId('not-carried', `${f.to}\0${place}\0`),
          kind: 'not-carried',
          file: f.to,
          line: source.slice(0, source.indexOf(specifier)).split('\n').length,
          specifier,
          detail: `${target} is the copy's own and is not in the worktree: its 1.0 place is ${place}`,
          ownFile: target,
          place,
        }))
      )
      record.counts = r.counts
      record.items = r.items.length + notCarried.length
      if (f.carried) {
        record.status = present ? 'pending' : 'carry'
        writes.set(f.to, {
          text: r.text,
          format: r.changed,
          current: present ? readFileSync(abs, 'utf8') : null,
          raw: source,
        })
        // The own-files carry put the copy's bytes at the old path; a file this run moves leaves
        // that copy behind unless it is removed (only while it is still exactly the copy's).
        if (f.from !== f.to && !kitTarget.has(f.from)) {
          const old = path.join(worktree, f.from)
          if (existsSync(old) && readFileSync(old, 'utf8') === source) removals.push(f.from)
        }
      } else if (r.changed) {
        record.status = 'rewrite'
        writes.set(f.to, { text: r.text, format: true, current: source })
      } else record.status = 'unchanged'
      if (record.from !== record.path) record.moved = true
    }
  } finally {
    copyExtract?.cleanup()
  }

  // ---- format what was rewritten with the app's own Biome, then the write checks
  const toFormat = new Map([...writes].filter(([, w]) => w.format).map(([p, w]) => [p, w.text]))
  let formatter = 'none'
  if (
    toFormat.size > 0 &&
    options.format !== false &&
    existsSync(path.join(worktree, 'biome.json'))
  ) {
    const appBiome = path.join(worktree, 'node_modules', '.bin', 'biome')
    const bin = existsSync(appBiome)
      ? appBiome
      : path.join(KIT_ROOT, 'node_modules', '.bin', 'biome')
    formatter = existsSync(appBiome)
      ? 'the app’s Biome'
      : 'the workbench’s Biome, the app’s biome.json'
    const stage = mkdtempSync(path.join(tmpdir(), 'replant-rewrite-'))
    try {
      const formatted = biomeFormatter(worktree, stage, { bin })(toFormat, 'rewrite')
      for (const [p, text] of formatted) writes.get(p).text = text
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  const texts = onlyPlugins ? new Map([...writes].map(([p, w]) => [p, w.text])) : null
  // A carried file already in the worktree: the same text is unchanged; the copy's own bytes,
  // untouched since the own-files carry put them there, are rewritten; any other text was edited
  // after an earlier run (an item fixed by hand) and is never overwritten.
  for (const [p, w] of writes) {
    const record = files.find(f => f.path === p)
    if (record?.status !== 'pending') continue
    if (w.current !== w.text && w.current === w.raw) {
      record.status = 'carry'
      continue
    }
    record.status = w.current === w.text ? 'unchanged' : 'edited'
    writes.delete(p)
  }
  const ignored = new Set(ignoredWrites(worktree, [...writes.keys()]))
  for (const p of ignored) {
    writes.delete(p)
    const record = files.find(f => f.path === p)
    if (record) {
      record.status = 'refused'
      record.reason = 'git ignores it in the worktree'
    }
  }
  const written = []
  if (options.apply && !onlyPlugins) {
    for (const [p, w] of writes) {
      const abs = path.join(worktree, p)
      if (!inside(worktree, abs))
        throw new RewriteError(`refusing to write outside the worktree: ${p}`)
      if (writeProblem(worktree, p)) continue
      mkdirSync(path.dirname(abs), { recursive: true })
      if (!inside(worktree, abs))
        throw new RewriteError(`refusing to write outside the worktree: ${p}`)
      writeFileSync(abs, w.text)
      written.push(p)
    }
    for (const p of removals) {
      if (writeProblem(worktree, p)) continue
      rmSync(path.join(worktree, p))
      written.push(p)
    }
  }
  if (alsoOnly) {
    const named = new Set(also)
    const gone = new Set()
    const kept = before.files
      .filter(f => !named.has(f.path))
      .map(f => {
        if (!f.carried || f.status === 'removed') return f
        if (existsSync(path.join(worktree, f.path))) return f
        gone.add(f.path)
        return { ...f, status: 'removed', reason: REMOVED_REASON }
      })
    files.unshift(...kept)
    items.push(...(before.items ?? []).filter(i => !named.has(i.file) && !gone.has(i.file)))
  }
  const sortedItems = items.sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.id < b.id ? -1 : 1)
  )
  const plan = {
    ...(alsoOnly ? { also } : {}),
    copy: (alsoOnly && before.copy) || {
      worktree,
      from,
      commit: fromCommit,
      app: { slug: app.slug, display: app.display ?? null },
    },
    pin: { version: pin.version, commit: pin.commit },
    target,
    maps: { cached: maps.cached ?? null, built: maps.built ?? null },
    formatter,
    skipped,
    files,
    items: sortedItems,
    summary: summarise(files, sortedItems),
    removed: removals,
    written,
    ...(texts ? { texts } : {}),
  }
  if (options.apply && !onlyPlugins) {
    const report = rewriteFileOf(state)
    mkdirSync(path.dirname(report), { recursive: true })
    writeFileSync(report, `${JSON.stringify(planJson(plan), null, 2)}\n`)
  }
  return plan
}

/** Counts for the report: files by status, the rewrites, items by kind. */
export function summarise(files, items) {
  const byStatus = {}
  const counts = { specifiers: 0, statements: 0, renamed: 0, reversed: 0 }
  for (const f of files) {
    byStatus[f.status] = (byStatus[f.status] ?? 0) + 1
    for (const k of Object.keys(counts)) counts[k] += f.counts?.[k] ?? 0
  }
  const byKind = {}
  for (const i of items) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1
  return {
    files: files.length,
    byStatus,
    moved: files.filter(f => f.moved).length,
    ...counts,
    items: items.length,
    byKind,
  }
}

/** The plan as JSON: everything but the texts. */
export function planJson(plan) {
  return { ...plan }
}

/** An `--also` run's own part of its plan: the files it named, and their items. */
function thisRun(plan) {
  const named = new Set(plan.also)
  const files = plan.files.filter(f => named.has(f.path))
  const items = plan.items.filter(i => named.has(i.file))
  return { ...plan, files, items, summary: summarise(files, items) }
}

/** The plan for a person. */
export function renderPlan(full, { applied = false } = {}) {
  const plan = full.also ? thisRun(full) : full
  const s = plan.summary
  const out = []
  out.push(
    `Replant rewrite: ${plan.copy.app.display ?? plan.copy.app.slug} at ${plan.copy.from} (${plan.copy.commit.slice(0, 12)}), pin ${plan.pin.version ?? plan.pin.commit.slice(0, 12)} → ${plan.target.slice(0, 12)}`
  )
  out.push(
    `${full.also ? 'Files named by --also' : 'Own code files'}: ${s.files} (${Object.entries(
      s.byStatus
    )
      .map(([k, v]) => `${v} ${k}`)
      .join(', ')}); ${s.moved} moved to their 1.0 place.`
  )
  out.push(
    `Rewritten: ${s.specifiers} specifier(s), ${s.statements} declaration(s) split or renamed, ${s.renamed} member(s) renamed, ${s.reversed} kit name(s) given back.`
  )
  if (plan.skipped.plugin > 0 || plan.skipped.migrations > 0) {
    out.push(
      `Left to their own steps: ${plan.skipped.plugin} plugin file(s), ${plan.skipped.migrations} migration file(s).`
    )
  }
  const changing = plan.files.filter(f => f.status === 'carry' || f.status === 'rewrite')
  if (changing.length > 0) {
    out.push('', applied ? 'Written:' : 'Would write:')
    for (const f of changing) {
      const c = f.counts ?? {}
      out.push(
        `  ${f.status === 'carry' ? '+' : '~'} ${f.path}${f.moved ? ` (from ${f.from})` : ''}: ${c.specifiers ?? 0} specifier(s), ${c.statements ?? 0} declaration(s)${f.items ? `, ${f.items} item(s)` : ''}`
      )
    }
  }
  for (const p of plan.removed ?? []) {
    out.push(`  - ${p}: the copy's bytes the own-files carry left at the old path (the file moved)`)
  }
  const refused = plan.files.filter(f => f.status === 'refused')
  for (const f of refused) out.push(`  ! ${f.path}: ${f.reason}`)
  for (const f of plan.files.filter(x => x.status === 'removed')) {
    out.push(`  x ${f.path}: ${f.reason}, left out`)
  }
  for (const f of plan.files.filter(x => x.status === 'edited')) {
    out.push(`  = ${f.path}: edited since the last run, left as it is`)
  }
  if (s.items > 0) {
    out.push('', `Items: ${s.items}`)
    for (const [kind, n] of Object.entries(s.byKind).sort()) {
      out.push(`  ${kind} (${n}): ${ITEM_KINDS[kind] ?? ''}`)
      for (const i of plan.items.filter(x => x.kind === kind)) {
        out.push(`    ${i.id} ${i.file}:${i.line} '${i.specifier}' — ${i.detail}`)
      }
    }
  }
  out.push(
    '',
    `Formatter: ${plan.formatter}.${applied ? '' : ' Nothing was written: --apply writes.'}`
  )
  return out.join('\n')
}

export async function main(argv, { out = console.log, err = console.error } = {}) {
  const args = parseArgs(argv)
  if (args.error) {
    err(`error: ${args.error}\n${USAGE}`)
    return 2
  }
  if (args.help) {
    out(USAGE)
    return 0
  }
  if (!args.worktree) {
    err(`error: the replant worktree's path is required\n${USAGE}`)
    return 2
  }
  try {
    const plan = await planRewrite({
      worktree: args.worktree,
      kitDir: args.kit,
      from: args.from,
      pin: args.pin,
      to: args.to,
      also: args.also,
      apply: args.apply,
    })
    if (args.json) out(JSON.stringify(planJson(plan), null, 2))
    else out(renderPlan(plan, { applied: args.apply }))
    return 0
  } catch (e) {
    if (e instanceof RewriteError) {
      err(`error: ${e.message}`)
      return 1
    }
    throw e
  }
}

// By real path (`isEntry`): started through a symlink (macOS's `/tmp`), a plain compare ran nothing.
if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2))
}
