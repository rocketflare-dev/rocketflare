#!/usr/bin/env node
/**
 * `node scripts/replant.mjs inventory <copy> [--json] [--pin <ref>] [--to <ref>] [--out <dir>]
 * [--plugin-source <dir>]…` (also `node scripts/replant/inventory.mjs …`): the replant's first
 * step (`docs/REPLANT.md`). For a 0.x copy, every tracked file is
 * sorted into what 1.0 does with it (`./classify.mjs` has the classes), with a stable id, its 1.0
 * home and the evidence for the verdict.
 *
 * **Read-only on the copy, always.** The copy is read through git alone (`ls-tree`, `cat-file`,
 * `status` with optional locks off, so not even the index is refreshed); nothing is checked out,
 * and nothing is written inside the copy. The report is written OUTSIDE it: `--out`, by default
 * `<kit>/.upgrade/replant/<slug>/` in this kit checkout, which git ignores. A path inside the copy,
 * or a tracked path of the kit, is refused. The copy's `main` is what is read (`--main`, as `check`
 * and `plant` take it): with that branch checked out, its uncommitted work is reported, never read;
 * with another out, the branch is read through git alone and the report says so.
 *
 * **The pin** is the copy's provenance file's `kit.commit`, else `kit.version` (`--pin` overrides).
 * The provenance file is found by shape (a root `.<name>.json` with a `kit` block and an `app`
 * key), so one renamed with the app is still found. The kit at the pin is read from this kit
 * checkout's git (`--kit`, default this checkout), and 1.0 is `--to` (default this checkout's
 * HEAD). A pin below 0.51.0 is inventoried, and the report says the replant will refuse it.
 *
 * Exit 0 the inventory was taken · 1 an error (not a copy, a pin the kit does not have) · 2 usage.
 *
 * Kit repository only (`kitOnly`).
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isKitRepository } from '../../packages/kit-tools/src/repository/kit-repository.mjs'
import { appFileFor } from '../../packages/kit-tools/src/upgrade/guidance-split.mjs'
import { createFilePatch } from '../../packages/kit-tools/src/upgrade/unified-diff.mjs'
import {
  CLASSES,
  carryOf,
  copyRepoKeys,
  editedArea,
  homeKindOf,
  isGuidancePath,
  isSmallKitChange,
  isTestPath,
  itemId,
  ownKind,
  pluginOf,
  pluginOrigin,
  pluginUpstreamPath,
  REPLANT_FROM,
  regeneratedKind,
  repoKey,
  resolveHome,
  seamTagsOf,
  surfaceOf,
  textHash,
  tierOf,
} from './classify.mjs'
import { isEntry, upgradeInFlight } from './common.mjs'
import { exampleHomes, examplesToAdd, treeSurfaces } from './example-homes.mjs'
import {
  blobDiffCounts,
  commitOf,
  compareVersions,
  lsTree,
  readBlobs,
  readSpecs,
  releaseTags,
  renameMap,
  tryGit,
  workingStatus,
} from './git-read.mjs'
import { compareDomains, foldDomains, separateNormalised } from './guidance-lib.mjs'
import {
  createFormatter,
  loadPinRename,
  normaliserConfig,
  pinTranslator,
  whitespaceFold,
} from './normalise.mjs'

const KIT_ROOT = path.resolve(import.meta.dirname, '../..')
const PROVENANCE_NAME_RE = /^\.[a-z0-9-]+\.json$/
const KIT_PROVENANCE = '.rocketflare.json'

export const USAGE =
  'usage: node scripts/replant.mjs inventory <copy> [--main <branch>] [--json] [--pin <ref>]\n' +
  '         [--to <ref>] [--kit <kit checkout>] [--out <dir>] [--plugin-source <dir>]...\n' +
  "  --main <branch>  the copy's branch the replant starts from (default main), as for check and plant"

/** The command line: `{ copy, json, pin, to, kit, out, pluginSources }`, or `{ error }`. */
export function parseArgs(argv) {
  const args = { json: false, pluginSources: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const value = () => {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`)
      i += 1
      return v
    }
    try {
      if (a === '--json') args.json = true
      else if (a === '--pin') args.pin = value()
      else if (a === '--to') args.to = value()
      else if (a === '--main') args.main = value()
      else if (a === '--kit') args.kit = value()
      else if (a === '--out') args.out = value()
      else if (a === '--plugin-source') args.pluginSources.push(value())
      else if (a === '--help' || a === '-h') args.help = true
      else if (a.startsWith('--')) return { error: `unknown option ${a}` }
      else if (args.copy === undefined) args.copy = a
      else return { error: `unexpected argument ${a}` }
    } catch (e) {
      return { error: e.message }
    }
  }
  return args
}

/**
 * The provenance file of a tree, found by shape: `{ path, manifest }` or null. `root` is the
 * tree's root entries (path → `{ oid }`), `read` reads blobs by id.
 */
export function findProvenance(tree, read) {
  const candidates = [...tree.keys()].filter(p => PROVENANCE_NAME_RE.test(p)).sort()
  const blobs = read(candidates.map(p => tree.get(p).oid))
  for (const p of candidates) {
    let data
    try {
      data = JSON.parse(blobs.get(tree.get(p).oid)?.toString('utf8') ?? '')
    } catch {
      continue
    }
    if (!data || typeof data !== 'object' || !data.kit || typeof data.kit !== 'object') continue
    if (!('app' in data)) continue
    return { path: p, manifest: data }
  }
  return null
}

/**
 * The pin in the kit: `{ ref, commit, version, source, notes }`, or `{ error }`. A recorded
 * commit this kit does not have (a fork's, or a rewritten history's) falls back to the version's
 * tag, and says so.
 */
export function resolvePin(kitDir, kitBlock, override) {
  const notes = []
  const version = /^\d+\.\d+\.\d+$/.test(kitBlock?.version ?? '') ? kitBlock.version : null
  if (override) {
    const commit = commitOf(kitDir, override)
    if (!commit) return { error: `--pin ${override} is not a commit in ${kitDir}` }
    return {
      ref: override,
      commit,
      version: versionOfRef(override) ?? version,
      source: 'flag',
      notes,
    }
  }
  if (kitBlock?.commit) {
    const commit = commitOf(kitDir, kitBlock.commit)
    if (commit) {
      if (version) {
        const tagged = commitOf(kitDir, version)
        if (tagged && tagged !== commit) {
          notes.push(
            `the recorded commit ${kitBlock.commit.slice(0, 12)} is not the commit of tag ${version} ` +
              `(${tagged.slice(0, 12)}); the recorded commit is used`
          )
        }
      }
      return { ref: kitBlock.commit, commit, version, source: 'kit.commit', notes }
    }
    notes.push(
      `the recorded commit ${kitBlock.commit} is not in this kit's history (a fork, or a ` +
        "rewritten history); the version's tag is used instead"
    )
  }
  if (version) {
    const commit = commitOf(kitDir, version)
    if (commit) return { ref: version, commit, version, source: 'kit.version', notes }
    return {
      error: `neither the recorded commit nor tag ${version} is in ${kitDir}: fetch the kit's tags`,
    }
  }
  return { error: 'the provenance file records no kit version or commit: pass --pin <ref>' }
}

const versionOfRef = ref => (/^\d+\.\d+\.\d+$/.test(ref) ? ref : null)

/** Whether the replant will start from this pin: `{ allowed, reason }`. */
export function replantGate(version) {
  if (version === null) {
    return {
      allowed: false,
      reason: 'the pin has no release version, so the replant cannot check it',
    }
  }
  if (compareVersions(version, REPLANT_FROM) < 0) {
    return {
      allowed: false,
      reason:
        `the pin ${version} is below ${REPLANT_FROM}: the replant will refuse it. Its migrations ` +
        `differ from 1.x's starting point and the data steps of the kit migrations it lacks cannot ` +
        `be generated; take the newest 0.x release with the app's own kit:upgrade first`,
    }
  }
  return { allowed: true, reason: null }
}

/**
 * The pin's commit for the copy at `ref` (default its HEAD), read as `takeInventory` reads it, or
 * null when it cannot be read (the inventory then reports why).
 */
export function pinOfRef(copy, kitDir, { ref = 'HEAD', override } = {}) {
  try {
    const head = commitOf(copy, ref)
    if (!head) return null
    const tree = lsTree(copy, head)
    const prov = findProvenance(tree, oids => readBlobs(copy, oids))
    if (!prov) return null
    const pin = resolvePin(kitDir, prov.manifest.kit, override)
    return pin.error ? null : pin.commit
  } catch {
    return null
  }
}

/**
 * The commit the layout was written against: the parent of the first commit on `target`'s history
 * that made a kit package's manifest (`packages/kit-core/package.json`), or null when there is none
 * (a kit with no packages yet, or a fixture).
 */
export function layoutBase(kitDir, target = 'HEAD') {
  const r = tryGit(kitDir, [
    'rev-list',
    '--reverse',
    target,
    '--',
    'packages/kit-core/package.json',
  ])
  const first = r.ok ? r.out.split('\n').find(Boolean) : null
  if (!first) return null
  return commitOf(kitDir, `${first}^`)
}

/**
 * The kit's layout prediction for an old path: kit-packages + test-homes, built lazily.
 *
 * The layout (`scripts/lib/kit-layout.mjs`) and `test-homes.json` name the paths of the tree they
 * were written against (`layoutBase`), not a pin's. A file that moved between the pin and that tree
 * (the twelve `services/agents/tools/` files, moved to `services/ai/tools/` before the packages
 * were cut) would otherwise be placed by whatever folder rule holds its OLD path, and the layout
 * would disagree with git about a path it was never written for. Given `pin`, a pin path is first
 * followed through git's renames from the pin to that tree, then placed.
 *
 * That tree can already hold some of the packages (the first commit making `kit-core`'s manifest
 * came after the move of `kit-ui`'s hooks and `kit-core`'s permissions): a pin path git followed
 * into `packages/` there is placed already, and is followed on through git's renames from that
 * tree to the target. A kit example plugin's file (`apps/web/src/plugins/<id>/…`) that git lost is
 * looked for in its 1.0 package, `packages/plugin-<id>/`: the same path, under `src/`, or the one
 * file of its name in the package's `src/` (`pluginPackageHome`).
 */
export async function kitLayoutHome(kitDir = KIT_ROOT, { pin = null, target = 'HEAD' } = {}) {
  const at = rel => pathToFileURL(path.join(kitDir, rel)).href
  const { KIT_PACKAGES, SHELL, movedPathOf } = await import(at('scripts/lib/kit-packages.mjs'))
  const { compileMap, classifyFile } = await import(at('scripts/lib/kit-boundaries.mjs'))
  const homes = JSON.parse(readFileSync(path.join(kitDir, 'scripts/lib/test-homes.json'), 'utf8'))
  // A test cut in two (the app's half and a package's) has one row per half.
  const tests = new Map()
  for (const h of homes) tests.set(h.from, [...(tests.get(h.from) ?? []), h])
  const map = compileMap({ packages: KIT_PACKAGES, shell: SHELL, moved: new Set() })
  const base = pin ? layoutBase(kitDir, target) : null
  const before =
    base && commitOf(kitDir, pin) !== base ? renameMap(kitDir, pin, base).renamed : null
  let after = null
  let targetFiles = null
  const filesOfTarget = () => {
    if (targetFiles) return targetFiles
    const r = tryGit(kitDir, ['ls-tree', '-r', '--name-only', target])
    targetFiles = r.ok ? r.out.split('\n').filter(Boolean) : []
    return targetFiles
  }
  const place = p => {
    const rows = (tests.get(p) ?? []).filter(t => t.home !== 'kit-only')
    if (rows.length > 0) return rows.length === 1 ? rows[0].to : rows.map(t => t.to)
    if (tests.has(p)) return null
    let c
    try {
      c = classifyFile(p, { map, domains: [] })
    } catch {
      return null
    }
    if (c.kind !== 'package') return null
    return movedPathOf(c.group, p)
  }
  return {
    tests,
    base,
    layout(p) {
      const then = before?.get(p)?.to
      if (then?.startsWith('packages/')) {
        after ??= renameMap(kitDir, base, target)
        return after.renamed.get(then)?.to ?? then
      }
      return place(then ?? p) ?? (pin ? pluginPackageHome(p, filesOfTarget()) : null)
    },
  }
}

/**
 * A kit example plugin's 0.x host file (`apps/web/src/plugins/<id>/<rest>`) in its 1.0 package
 * (`packages/plugin-<id>/`), among `files` (the target's): `<rest>` there, or under `src/`, or the
 * one file of `<rest>`'s name under `src/`. Null when none, or the name is not unique.
 */
export function pluginPackageHome(p, files) {
  const m = /^apps\/web\/src\/plugins\/([^/]+)\/(.+)$/.exec(p)
  if (!m) return null
  const pkg = `packages/plugin-${m[1]}/`
  const inPackage = files.filter(f => f.startsWith(pkg) && !f.startsWith(`${pkg}scaffold/`))
  if (!inPackage.length) return null
  for (const c of [`${pkg}${m[2]}`, `${pkg}src/${m[2]}`]) if (inPackage.includes(c)) return c
  const name = path.posix.basename(m[2])
  const same = inPackage.filter(f => f.startsWith(`${pkg}src/`) && path.posix.basename(f) === name)
  return same.length === 1 ? same[0] : null
}

/**
 * Where each kit file at the pin went in 1.0: git's rename map from the pin to the target checked
 * against the layout's prediction (`resolveHome`), with the home's kind, tier and the kit's own line
 * change. `{ homeOf(oldPath), disagreements, moves }`; `disagreements` covers every kit file at the
 * pin, not only the ones a copy edited. The inventory and the replant's path map
 * (`./maps.mjs`) both read homes through this, so the two never disagree. `changes: false` skips
 * the kit's line counts (`kitChange` null), which the path map does not need.
 *
 * A file of an example the replant adds (`examples`: those ids, every `copyFrom` example of the
 * target when null) has its home where `pnpm examples add` writes it in the app
 * (`./example-homes.mjs`), not in `packages/kit-examples`: `source: 'example'`, a scaffold file,
 * `example: { id, from }` naming the package file it is copied from. Its `kitChange` is the pin's
 * file against that package file as the add writes it (specifiers rewritten for the app, in the
 * kit's names, before Biome); the item's proposal merges onto the added copy in the worktree
 * (`scaffoldProposal`), so a small drift in the count changes nothing it writes.
 */
export function createHomes({
  kitDir,
  pin,
  target,
  kitPin,
  kitTarget,
  layout,
  isKitOnly,
  changes = true,
  examples = null,
}) {
  const moves = renameMap(kitDir, pin, target)
  const added = exampleHomes({ kitDir, kitTarget, ids: examples })
  const predict = layout ?? (() => null)
  const kitOnly = isKitOnly ?? (() => false)
  const exportsOf = packageExports(kitDir, kitTarget)
  const gitHome = old => {
    const r = moves.renamed.get(old)
    return r
      ? { status: 'renamed', to: r.to, score: r.score }
      : moves.deleted.has(old)
        ? { status: 'deleted', to: null, score: null }
        : { status: moves.changes.has(old) ? 'modified' : 'unchanged', to: old, score: null }
  }
  // Every kit file at the pin, not only the edited ones: where git and the layout part.
  const disagreements = []
  for (const old of kitPin.keys()) {
    if (kitOnly(old)) continue
    if (added.homeOf(old, gitHome(old).to)) continue
    const home = resolveHome(gitHome(old), predict(old), p => kitTarget.has(p))
    if (home.disagreement) disagreements.push({ path: old, ...home.disagreement })
  }
  const exampleHomeOf = (old, git, ex) => ({
    path: ex.path,
    ...homeKindOf(ex.path),
    source: 'example',
    example: { id: ex.example, from: ex.from },
    status: git.status,
    score: git.score ?? null,
    kitChange: changes
      ? textChange(
          readBlobs(kitDir, [kitPin.get(old).oid]).get(kitPin.get(old).oid),
          added.appText(ex.from)
        )
      : null,
  })
  const homeOf = old => {
    const git = gitHome(old)
    const ex = added.homeOf(old, git.to)
    if (ex) return exampleHomeOf(old, git, ex)
    const home = resolveHome(git, predict(old), p => kitTarget.has(p))
    const kind = homeKindOf(home.path)
    const module = kind.kind === 'sealed' ? kind.module : null
    let change = null
    if (home.path !== null && changes) {
      if (home.source === 'git') {
        change =
          git.status === 'unchanged'
            ? { added: 0, removed: 0, binary: false }
            : moves.changes.get(old)
      } else {
        change = blobDiffCounts(kitDir, kitPin.get(old).oid, kitTarget.get(home.path).oid)
      }
    }
    return {
      path: home.path,
      ...kind,
      ...(kind.kind === 'sealed' ? { tier: tierOf(module, exportsOf(kind.package)) } : {}),
      source: home.source,
      ...(home.split ? { split: home.split } : {}),
      status: git.status,
      score: home.score,
      kitChange: change ?? null,
    }
  }
  return { homeOf, disagreements, moves }
}

/** The text of a blob, or null for a binary (by the pin's rule) or a missing one. */
const textOf = (buf, isBinary) => (buf === undefined || isBinary(buf) ? null : buf.toString('utf8'))

/** The line counts from blob `buf` to text `text` (null: binary or missing). */
function textChange(buf, text) {
  if (!buf || buf.includes(0) || text === null) return { added: 0, removed: 0, binary: true }
  return { ...diffCounts(createFilePatch('file', buf.toString('utf8'), text)), binary: false }
}

/** Added and removed lines of a unified diff. */
function diffCounts(patch) {
  let added = 0
  let removed = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) added += 1
    else if (line.startsWith('-')) removed += 1
  }
  return { added, removed }
}

/** The line-comment openers of a file kind, by extension: null for a kind whose comments are not read. */
function commentStarts(rel) {
  if (/\.(?:[cm]?[jt]sx?|css)$/.test(rel)) return ['//', '/*', '*']
  if (/\.(?:toml|ya?ml|sh)$/.test(rel) || /(^|\/)\.(?:gitignore|env[\w.]*)$/.test(rel)) return ['#']
  return null
}

/**
 * True when every line a formatted diff adds or removes is a comment line or blank: a line whose
 * text starts with a comment opener of the file's kind (\`commentStarts\`). Conservative on purpose:
 * a code line with a changed trailing comment is an edit, and a \`//\` inside a string is never
 * read as one.
 */
export function commentOnlyPatch(rel, patch) {
  const starts = commentStarts(rel)
  if (!starts || !patch) return false
  const changed = patch
    .split('\n')
    .filter(l => /^[+-]/.test(l) && !/^(?:\+\+\+|---)( |$)/.test(l))
    .map(l => l.slice(1).trim())
  return changed.length > 0 && changed.every(l => l === '' || starts.some(s => l.startsWith(s)))
}

/** A markdown file: the only kind the rename's domain swap is folded in (never code). */
const MARKDOWN_RE = /\.mdx?$/i

/**
 * Compare many kit/copy pairs: `pairs` of `{ key, rel, kit, copy, kitOid, copyOid }` where `kit`
 * and `copy` are Buffers (or undefined). Answers key → `{ identical, via, kitText, copyText,
 * kitNormal, copyNormal, patch }`: `via` is `bytes`, `translated`, `formatted`, `whitespace`,
 * `domain` (a markdown file differing only by the rename's exact domain swap, with `domains`:
 * `compareDomains`) or `comments`
 * for an identical pair, and `patch` the formatted diff of an edited one. `comments`:
 * the copy changed comment lines only (\`commentOnlyPatch\`); the pair keeps its \`patch\`, so the
 * report shows what 1.0's file drops.
 */
export function comparePairs(pairs, { translate, isBinary, formatter, domains = [] }) {
  // The rename's domain swap in the kit's own prose (the app's domain where the kit named its
  // own) is no edit of the app's: a markdown file is compared with the domains made one, exactly
  // (a host's labels kept). A code file never is: a host there is configuration.
  const fold = t => whitespaceFold(foldDomains(t, domains))
  const results = new Map()
  const toFormat = []
  for (const p of pairs) {
    if (p.kitOid && p.kitOid === p.copyOid) {
      results.set(p.key, { identical: true, via: 'bytes' })
      continue
    }
    const kitText = textOf(p.kit, isBinary)
    const copyText = textOf(p.copy, isBinary)
    if (kitText === null || copyText === null) {
      results.set(p.key, {
        identical: false,
        via: null,
        binary: true,
        patch: '',
        edit: { added: 0, removed: 0 },
      })
      continue
    }
    const translated = translate(p.rel, kitText)
    if (translated === copyText) {
      results.set(p.key, { identical: true, via: 'translated' })
      continue
    }
    toFormat.push({ ...p, translated, copyText })
  }
  const formatted = formatter.formatAll(
    toFormat.flatMap(p => [
      { key: `k\0${p.key}`, rel: p.rel, text: p.translated },
      { key: `c\0${p.key}`, rel: p.rel, text: p.copyText },
    ])
  )
  for (const p of toFormat) {
    const kitNormal = formatted.get(`k\0${p.key}`)
    const copyNormal = formatted.get(`c\0${p.key}`)
    const hashes = { kitNormal: textHash(kitNormal), copyNormal: textHash(copyNormal) }
    if (kitNormal === copyNormal) {
      results.set(p.key, { identical: true, via: 'formatted', ...hashes })
    } else if (whitespaceFold(kitNormal) === whitespaceFold(copyNormal)) {
      results.set(p.key, { identical: true, via: 'whitespace', ...hashes })
    } else if (domains.length && MARKDOWN_RE.test(p.rel) && fold(kitNormal) === fold(copyNormal)) {
      results.set(p.key, { identical: true, via: 'domain', ...hashes })
    } else {
      const patch = createFilePatch(p.rel, kitNormal, copyNormal)
      if (commentOnlyPatch(p.rel, patch)) {
        results.set(p.key, {
          identical: true,
          via: 'comments',
          ...hashes,
          patch,
          edit: diffCounts(patch),
        })
        continue
      }
      results.set(p.key, {
        identical: false,
        via: null,
        ...hashes,
        patch,
        edit: diffCounts(patch),
        kitNormal,
        copyNormal,
      })
    }
  }
  return results
}

/**
 * The inventory of one copy. Options: `copy` (its path), `kitDir` (a kit checkout with the pin and
 * 1.0 in its history), `to` (1.0's ref), `ref` (read this commit of the copy, through git alone, instead
 * of its checkout), `pin` (overrides the provenance), `layout` (old path → the
 * layout's 1.0 path or null), `testHomes` (old path → its `test-homes.json` row), `pluginSources`
 * (local clones of plugin repositories), `biome` (the Biome binary), `biomeConfig` (the
 * workbench's `biome.json`, parsed).
 */
export async function takeInventory(options) {
  const started = Date.now()
  const copy = path.resolve(options.copy)
  const kitDir = path.resolve(options.kitDir ?? KIT_ROOT)
  const to = options.to ?? 'HEAD'
  if (!existsSync(copy)) throw new InventoryError(`no such directory: ${copy}`)
  const top = tryGit(copy, ['rev-parse', '--show-toplevel'])
  if (!top.ok || realpathSync(top.out.trim()) !== realpathSync(copy)) {
    throw new InventoryError(`${copy} is not the root of a git repository`)
  }
  // `ref`: one commit read through git alone (the replant's carry reads the copy's branch point
  // from the replant worktree, which shares its objects); the working tree is then never looked at.
  let atRef = options.ref ? commitOf(copy, options.ref) : null
  if (options.ref && !atRef) throw new InventoryError(`${options.ref} is not a commit in ${copy}`)
  // `main`: the branch the replant starts from, as `check` and `plant` read it. With that branch
  // checked out, the checkout is read as before (its uncommitted work reported); with another out,
  // the branch's tip is read through git alone, as `ref` is.
  let read = null
  let branchRead = null
  if (!options.ref && options.main) {
    const tip = commitOf(copy, `refs/heads/${options.main}`)
    if (!tip) {
      throw new InventoryError(
        `${copy} has no branch ${options.main}: name the branch the replant starts from with --main <branch>`
      )
    }
    const out = tryGit(copy, ['symbolic-ref', '--quiet', '--short', 'HEAD']).out.trim() || null
    if (out !== options.main) {
      atRef = tip
      branchRead = options.main
      read = `the checkout has ${out ?? 'a detached HEAD'} out; ${options.main} was read, as check and plant read it`
    }
  }
  const status = atRef
    ? { head: atRef, branch: branchRead, changed: [], untracked: [], unmerged: [] }
    : workingStatus(copy)
  if (!status.head) throw new InventoryError(`${copy} has no commit to read`)
  const copyTree = lsTree(copy, status.head)
  const readCopy = oids => readBlobs(copy, oids)
  const prov = findProvenance(copyTree, readCopy)
  if (!prov) {
    throw new InventoryError(
      `${copy} has no provenance file (a root .<name>.json with a kit block): not a copy of the kit`
    )
  }
  if (isKitRepository(prov.manifest)) {
    throw new InventoryError(
      `${copy} is the kit itself (its provenance file's app is null), not a copy`
    )
  }
  const app = prov.manifest.app
  if (!app?.slug) throw new InventoryError(`${prov.path} has no app.slug`)
  const pin = resolvePin(kitDir, prov.manifest.kit, options.pin)
  if (pin.error) throw new InventoryError(pin.error)
  const target = commitOf(kitDir, to)
  if (!target) throw new InventoryError(`--to ${to} is not a commit in ${kitDir}`)

  const kitPin = lsTree(kitDir, pin.commit)
  const kitTarget = lsTree(kitDir, target)
  const readKit = oids => readBlobs(kitDir, oids)
  const pinManifestEntry = kitPin.get(KIT_PROVENANCE)
  const pinManifest = pinManifestEntry
    ? JSON.parse(readKit([pinManifestEntry.oid]).get(pinManifestEntry.oid).toString('utf8'))
    : {}

  const lib = await loadPinRename(kitDir, pin.commit)
  try {
    const kitOnly = lib.upgrade?.kitOnlyGlobs
      ? lib.upgrade.kitOnlyGlobs(pinManifest)
      : (pinManifest.kitOnly ?? [])
    const isKitOnly = lib.upgrade?.matchesAny
      ? p => lib.upgrade.matchesAny(p, kitOnly)
      : () => false
    const names = lib.rename.deriveNames(app.slug, app.display, { domain: app.domain })
    const translate = pinTranslator(lib, names, {
      kitOnly,
      kitVersion: pinManifest.kit?.version ?? pin.version,
    })
    const isBinary = buf => lib.rename.isBinary(buf)
    const formatter = createFormatter({
      biome: options.biome ?? path.join(KIT_ROOT, 'node_modules', '.bin', 'biome'),
      config: normaliserConfig(
        options.biomeConfig ?? JSON.parse(readFileSync(path.join(KIT_ROOT, 'biome.json'), 'utf8'))
      ),
    })

    // ---- the kit's own move from the pin to 1.0, and the layout's prediction beside it
    const testHomes = options.testHomes ?? new Map()
    // The examples the plant adds (its examples phase): their files' homes are the app's.
    const examplesAdded = examplesToAdd(
      treeSurfaces(kitDir, kitTarget),
      prov.manifest.surfaces,
      p => copyTree.has(p)
    )
    const { homeOf, disagreements } = createHomes({
      kitDir,
      pin: pin.commit,
      target,
      kitPin,
      kitTarget,
      layout: options.layout,
      isKitOnly,
      examples: examplesAdded,
    })

    // ---- the plugins the copy records
    const kitRepo = repoKey(prov.manifest.kit?.repo ?? pinManifest.kit?.repo)
    const pinPluginIds = new Set(
      (pinManifest.surfaces ?? []).filter(s => s.kind === 'plugin').map(s => s.id)
    )
    // The copy's remotes, and a local-path remote's own (a scratch clone of the copy).
    const copyRepos = copyRepoKeys(copy, dir => {
      const r = tryGit(dir, ['remote', '-v'])
      return r.ok ? r.out : null
    })
    const plugins = (prov.manifest.surfaces ?? [])
      .filter(s => s.kind === 'plugin')
      .map(s => ({ ...s, origin: pluginOrigin(s, { kitRepo, pinPluginIds, copyRepos }) }))
    const sources = pluginSourcesOf(options.pluginSources ?? [])

    // ---- every copy file: the rule that decides, or a comparison to make
    const files = []
    const kitPairs = []
    const pluginPairs = []
    const pending = new Map()
    for (const [p, entry] of [...copyTree].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (p === prov.path) {
        files.push(record(p, 'carry', { seam: 'provenance', evidence: { copyOid: entry.oid } }))
        continue
      }
      const plugin = pluginOf(p, plugins)
      if (plugin && plugin.origin !== 'kit') {
        pending.set(p, { plugin, entry })
        if (plugin.origin === 'external') pluginPairs.push({ p, plugin, entry })
        continue
      }
      const carry = carryOf(p)
      const kitEntry = kitPin.get(p)
      if (carry?.always) {
        files.push(
          record(p, 'carry', {
            seam: carry.seam,
            evidence: { copyOid: entry.oid, kitOid: kitEntry?.oid ?? null },
          })
        )
        continue
      }
      if (!kitEntry || isKitOnly(p)) {
        files.push(
          record(p, plugin ? 'plugin' : 'own', {
            ...(plugin
              ? { plugin: { id: plugin.id, origin: plugin.origin, status: 'own' } }
              : { kind: ownKind(p) }),
            evidence: { copyOid: entry.oid },
          })
        )
        continue
      }
      pending.set(p, { plugin, entry, kitEntry, carry })
      kitPairs.push({ p, entry, kitEntry })
    }

    // ---- one read per side, then one comparison pass with one Biome run
    const kitBlobs = readKit(
      kitPairs.filter(x => x.kitEntry.oid !== x.entry.oid).map(x => x.kitEntry.oid)
    )
    const copyBlobs = readCopy(
      [...kitPairs.filter(x => x.kitEntry.oid !== x.entry.oid), ...pluginPairs].map(
        x => x.entry.oid
      )
    )
    const upstream = readUpstream(pluginPairs, sources)
    const pairs = [
      ...kitPairs.map(x => ({
        key: x.p,
        rel: x.p,
        kit: kitBlobs.get(x.kitEntry.oid),
        copy: copyBlobs.get(x.entry.oid),
        kitOid: x.kitEntry.oid,
        copyOid: x.entry.oid,
      })),
      ...pluginPairs
        .filter(x => upstream.has(x.p) && upstream.get(x.p).buf !== undefined)
        .map(x => ({
          key: `plugin\0${x.p}`,
          rel: x.p,
          kit: upstream.get(x.p).buf,
          copy: copyBlobs.get(x.entry.oid),
          kitOid: upstream.get(x.p).oid,
          copyOid: x.entry.oid,
        })),
    ]
    const compared = comparePairs(pairs, {
      translate,
      isBinary,
      formatter,
      domains: compareDomains(names.domain),
    })

    // ---- the verdicts
    const guidanceFiles = []
    for (const [p, item] of pending) {
      const { plugin, entry } = item
      if (plugin && plugin.origin !== 'kit') {
        files.push(pluginRecord(p, plugin, entry, upstream.get(p), compared.get(`plugin\0${p}`)))
        continue
      }
      const c = compared.get(p)
      const evidence = {
        kitPath: p,
        kitOid: item.kitEntry.oid,
        copyOid: entry.oid,
        via: c.via,
        ...(c.kitNormal !== undefined
          ? { kitNormal: textHash(c.kitNormal), copyNormal: textHash(c.copyNormal) }
          : {}),
        ...(c.binary ? { binary: true } : {}),
      }
      const extra = { evidence, ...(c.patch ? { patch: c.patch, edit: c.edit } : {}) }
      if (plugin) {
        files.push(
          record(p, 'plugin', {
            plugin: { id: plugin.id, origin: 'kit', status: c.identical ? 'identical' : 'edited' },
            home: homeOf(p),
            ...extra,
          })
        )
        continue
      }
      if (c.identical) {
        // Comment lines only: identical, the copy's comments kept in its diff for the report.
        const comments = c.via === 'comments' ? { patch: c.patch, edit: c.edit } : {}
        files.push(record(p, 'identical', { area: areaOf(p), evidence, ...comments }))
        continue
      }
      const regen = regeneratedKind(p)
      if (regen) {
        files.push(record(p, 'regenerated', { kind: regen, ...extra }))
      } else if (item.carry) {
        files.push(record(p, 'carry', { seam: item.carry.seam, home: homeOf(p), ...extra }))
      } else if (isGuidancePath(p)) {
        // The kit's text comes with the fresh tree; what the replant carries is the copy's own
        // blocks, into the app's file beside it.
        const rec = record(p, 'guidance', { appFile: appFileFor(p), ...extra })
        guidanceFiles.push({ rec, copyText: copyBlobs.get(entry.oid)?.toString('utf8') ?? '' })
        files.push(rec)
      } else if (isTestPath(p)) {
        const rows = testHomes.get(p) ?? []
        files.push(
          record(p, 'test', {
            home: homeOf(p),
            testHomes: rows.map(t => ({ home: t.home, kind: t.kind, to: t.to, rule: t.rule })),
            disposition: testDisposition(rows),
            ...extra,
          })
        )
      } else {
        const home = homeOf(p)
        files.push(
          record(p, 'edited', {
            area: editedArea(p),
            home,
            seams: seamTagsOf(p),
            reappliesWithoutJudgement: home.path !== null && isSmallKitChange(home.kitChange),
            ...extra,
          })
        )
      }
    }

    // ---- guidance: the copy's own text, against every kit release up to the pin
    splitGuidance(guidanceFiles, {
      kitDir,
      pin,
      translate,
      domains: compareDomains(names.domain),
    })

    // ---- kit files the copy does not have
    const surfaces = pinManifest.surfaces ?? []
    for (const [p, entry] of kitPin) {
      if (copyTree.has(p) || isKitOnly(p)) continue
      if (p === KIT_PROVENANCE) continue
      const surface = surfaceOf(p, surfaces)
      files.push(
        record(p, 'deleted', {
          surface,
          leaveOut: surface?.kind === 'migrations' ? 'ignored' : 'surface',
          evidence: { kitOid: entry.oid },
        })
      )
    }

    markFormerKit(files, { kitDir, pin, kitPin, copyTree, readCopy, readKit, translate })

    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.class < b.class ? -1 : 1))
    const ids = new Set()
    for (const f of files) {
      if (ids.has(f.id)) throw new InventoryError(`two files share the id ${f.id}`)
      ids.add(f.id)
    }

    const removedSurfaces = surfacesRemoved(surfaces, copyTree, isKitOnly)
    const report = {
      schema: 1,
      tool: 'replant inventory',
      copy: {
        path: copy,
        head: status.head,
        branch: status.branch,
        read,
        provenance: prov.path,
        app: { slug: app.slug, display: names.display, domain: names.domain },
        tracked: copyTree.size,
        uncommitted: {
          changed: status.changed,
          untracked: status.untracked,
          unmerged: status.unmerged,
        },
        midUpgrade: atRef
          ? { active: false, lines: [], rejects: [], unmerged: [], upgradeFolder: false }
          : midUpgrade(copy, status, prov.manifest.kit?.version ?? null),
      },
      kit: {
        dir: kitDir,
        pin: {
          ref: pin.ref,
          commit: pin.commit,
          version: pin.version,
          source: pin.source,
          notes: pin.notes,
        },
        target: { ref: to, commit: target },
      },
      examplesAdded,
      replant: replantGate(pin.version),
      plugins: pluginSummary(plugins, files),
      surfacesRemoved: removedSurfaces,
      disagreements,
      summary: summarise(files, copyTree.size),
      files,
      elapsedMs: 0,
    }
    report.elapsedMs = Date.now() - started
    return report
  } finally {
    lib.cleanup()
  }
}

export class InventoryError extends Error {}

/** One file's record: id, path, class and whatever the class carries. */
function record(p, cls, fields) {
  return { id: itemId(cls, p), path: p, class: cls, ...fields }
}

/** What an identical file is, for the table's breakdown. */
function areaOf(p) {
  if (regeneratedKind(p)) return regeneratedKind(p)
  if (isGuidancePath(p)) return 'guidance'
  if (isTestPath(p)) return 'test'
  return editedArea(p)
}

/**
 * What happens to a changed kit test (R11), by its `test-homes` rows (two for a test cut in two):
 * an app-homed half is kept as the app's; a package-homed one goes with a direct edit of the package, or
 * is dropped and reported; an example's goes with the example.
 */
export function testDisposition(rows) {
  const list = [rows ?? []].flat()
  if (list.length === 0) return 'unknown-home'
  if (list.some(r => r.home === 'app' && r.kind !== 'example')) return 'kept-as-the-apps'
  if (list.some(r => r.home === 'app')) return 'with-the-example'
  if (list.every(r => r.home === 'kit-only')) return 'dropped'
  return 'with-an-edit-else-dropped'
}

/** `package.json` `exports` keys of each sealed package at 1.0, read once per package. */
function packageExports(kitDir, tree) {
  const cache = new Map()
  return id => {
    if (cache.has(id)) return cache.get(id)
    const entry = tree.get(`packages/${id}/package.json`)
    let keys = null
    if (entry) {
      try {
        const pkg = JSON.parse(readBlobs(kitDir, [entry.oid]).get(entry.oid).toString('utf8'))
        keys = Object.keys(pkg.exports ?? {})
      } catch {
        keys = null
      }
    }
    cache.set(id, keys)
    return keys
  }
}

/** Each `--plugin-source` clone by the key of its `origin` remote. */
function pluginSourcesOf(dirs) {
  const out = new Map()
  for (const d of dirs) {
    const dir = path.resolve(d)
    const r = tryGit(dir, ['remote', 'get-url', 'origin'])
    const key = repoKey(r.ok ? r.out.trim() : null)
    if (key) out.set(key, dir)
  }
  return out
}

/** The upstream blobs of external plugins' files: path → `{ oid, buf }`, or `{ reason }`. */
function readUpstream(pairs, sources) {
  const out = new Map()
  const byPlugin = new Map()
  for (const x of pairs) {
    if (!byPlugin.has(x.plugin.id)) byPlugin.set(x.plugin.id, { plugin: x.plugin, items: [] })
    byPlugin.get(x.plugin.id).items.push(x)
  }
  for (const { plugin, items } of byPlugin.values()) {
    const dir = sources.get(repoKey(plugin.source?.repo))
    const commit = plugin.source?.commit ?? null
    let reason = null
    if (!dir)
      reason = `no local clone of ${plugin.source?.repo ?? 'its repository'} (--plugin-source)`
    else if (!commit) reason = 'the install recorded no commit'
    else if (!commitOf(dir, commit)) reason = `commit ${commit} is not in ${dir}`
    if (reason) {
      for (const x of items) out.set(x.p, { reason })
      continue
    }
    const tree = lsTree(dir, commit)
    const want = items.map(x => ({
      x,
      up: pluginUpstreamPath(x.p, plugin.id, plugin.source?.subdir ?? ''),
    }))
    const blobs = readBlobs(
      dir,
      want.filter(w => tree.has(w.up)).map(w => tree.get(w.up).oid)
    )
    for (const { x, up } of want) {
      const e = tree.get(up)
      out.set(
        x.p,
        e
          ? { oid: e.oid, buf: blobs.get(e.oid), upstreamPath: up }
          : { upstreamPath: up, missing: true }
      )
    }
  }
  return out
}

/** The record of an app-owned or external plugin's file. */
function pluginRecord(p, plugin, entry, up, c) {
  const base = { id: plugin.id, origin: plugin.origin }
  if (plugin.origin === 'app') {
    return record(p, 'plugin', {
      plugin: { ...base, status: 'own' },
      evidence: { copyOid: entry.oid },
    })
  }
  if (!up || up.reason) {
    return record(p, 'plugin', {
      plugin: { ...base, status: 'not-compared', reason: up?.reason ?? 'not read' },
      evidence: { copyOid: entry.oid },
    })
  }
  if (up.missing) {
    return record(p, 'plugin', {
      plugin: { ...base, status: 'not-upstream', upstreamPath: up.upstreamPath },
      evidence: { copyOid: entry.oid },
    })
  }
  const manifest = /\/plugin\.json$/.test(p)
  return record(p, 'plugin', {
    plugin: {
      ...base,
      status: c.identical ? 'identical' : manifest ? 'manifest' : 'edited',
      upstreamPath: up.upstreamPath,
    },
    evidence: {
      kitOid: up.oid,
      copyOid: entry.oid,
      via: c.via,
      ...(c.kitNormal !== undefined
        ? { kitNormal: textHash(c.kitNormal), copyNormal: textHash(c.copyNormal) }
        : {}),
    },
    ...(c.patch ? { patch: c.patch, edit: c.edit } : {}),
  })
}

/**
 * The copy's own files at a path the kit had in an earlier release and removed before the pin: an
 * old upgrade that never deleted them left them (three to fifty-seven per copy in the survey: old
 * tests, provisioning helpers). Each such \`own\` record gains \`formerKit: { release, same }\`:
 * the last release before the pin that had the path, and whether the copy's text is one an
 * earlier release had, in the copy's names. The loop offers them for dropping (\`former-kit\`); they are still
 * carried as the app's, so nothing is lost until the agent drops them. In place.
 */
export function markFormerKit(
  files,
  { kitDir, pin, kitPin, copyTree, readCopy, readKit, translate }
) {
  const own = files.filter(f => f.class === 'own' && !kitPin.has(f.path))
  if (!own.length) return
  const tags = releaseTags(kitDir).filter(
    t => pin.version === null || compareVersions(t, pin.version) < 0
  )
  const last = new Map()
  const oids = new Map()
  const wanted = new Set(own.map(f => f.path))
  for (const tag of tags) {
    const tree = lsTree(kitDir, tag)
    for (const p of wanted) {
      const e = tree.get(p)
      if (!e) continue
      last.set(p, tag)
      oids.set(p, new Set([...(oids.get(p) ?? []), e.oid]))
    }
  }
  if (!last.size) return
  const marked = own.filter(f => last.has(f.path))
  const kitBlobs = readKit([...new Set(marked.flatMap(f => [...oids.get(f.path)]))])
  const copyBlobs = readCopy(marked.map(f => copyTree.get(f.path).oid))
  for (const f of marked) {
    const copyOid = copyTree.get(f.path).oid
    const copyText = copyBlobs.get(copyOid)?.toString('utf8')
    // The same as ANY earlier release had it: a copy keeps the text of the release it last took.
    const same = [...oids.get(f.path)].some(oid => {
      if (oid === copyOid) return true
      const kitText = kitBlobs.get(oid)?.toString('utf8')
      return (
        kitText !== undefined && copyText !== undefined && translate(f.path, kitText) === copyText
      )
    })
    f.formerKit = { release: last.get(f.path), same }
  }
}

/** Guidance split, in place: each record gains `guidance: { appChars, editedChars, kitBlocks, … }`. */
function splitGuidance(items, { kitDir, pin, translate, domains = [] }) {
  if (items.length === 0) return
  const tags = releaseTags(kitDir).filter(
    t => pin.version === null || compareVersions(t, pin.version) <= 0
  )
  // The pin's own commit too, unless a tag already names it (a pin between releases).
  const tagged = pin.version !== null && commitOf(kitDir, pin.version) === pin.commit
  const refs = tagged ? tags : [...tags, pin.commit]
  const specs = items.flatMap(({ rec }) => refs.map(r => `${r}:${rec.path}`))
  const blobs = readSpecs(kitDir, specs)
  for (const { rec, copyText } of items) {
    const kitTexts = refs
      .map(r => blobs.get(`${r}:${rec.path}`))
      .filter(Boolean)
      .map(b => translate(rec.path, b.toString('utf8')))
    const s = separateNormalised(copyText ?? '', kitTexts, { domains })
    const chars = blocks => blocks.reduce((n, b) => n + b.text.length, 0)
    rec.guidance = {
      releases: kitTexts.length,
      appBlocks: s.app.length,
      appChars: chars(s.app),
      editedBlocks: s.edited.length,
      editedChars: chars(s.edited),
      kitBlocks: s.kit,
      agentGuidance:
        /(^|\/)(CLAUDE|AGENTS|KIT)\.md$/.test(rec.path) || rec.path.startsWith('.claude/rules/'),
    }
  }
}

/** The pin's surfaces (examples, features, plugins) whose every file the copy lacks. */
function surfacesRemoved(surfaces, copyTree, isKitOnly) {
  const out = []
  for (const s of surfaces) {
    if (s.kind === 'migrations') continue
    const anchor = s.anchor ?? null
    if (anchor && !copyTree.has(anchor) && !isKitOnly(anchor))
      out.push({ id: s.id, kind: s.kind, anchor })
  }
  return out
}

/**
 * Signs the copy is in the middle of a 0.x upgrade: `check`'s own predicate (`upgradeInFlight`),
 * so the two never disagree, plus unmerged paths. A leftover `.upgrade/` folder, an empty
 * `.upgrade/decisions/` among it, is no upgrade.
 */
function midUpgrade(copy, status, version) {
  const lines = upgradeInFlight(copy, version)
  const rejects = status.untracked.filter(p => p.endsWith('.rej'))
  return {
    active: lines.length > 0 || status.unmerged.length > 0,
    lines,
    rejects,
    unmerged: status.unmerged,
    upgradeFolder: existsSync(path.join(copy, '.upgrade')),
  }
}

/** Per plugin: origin, files and how they compare. */
function pluginSummary(plugins, files) {
  return plugins.map(s => {
    const own = files.filter(f => f.class === 'plugin' && f.plugin.id === s.id)
    const by = st => own.filter(f => f.plugin.status === st).length
    const reasons = [...new Set(own.map(f => f.plugin.reason).filter(Boolean))]
    return {
      id: s.id,
      itemId: itemId('plugin', s.id),
      origin: s.origin,
      source: s.source
        ? {
            repo: s.source.repo ?? null,
            commit: s.source.commit ?? null,
            version: s.source.version ?? null,
          }
        : null,
      files: own.length,
      identical: by('identical'),
      edited: by('edited'),
      manifest: by('manifest'),
      notUpstream: by('not-upstream'),
      notCompared: by('not-compared'),
      own: by('own'),
      reason: reasons[0] ?? null,
    }
  })
}

/**
 * The counts of Part 1's table for one copy, and the estimate of the loop's size: what `next`
 * takes in from this inventory, one item each. Every edited kit file (code and config) is an item,
 * an edit item or a carry's leftover in its place, however small or seam-tagged (`quick` counts
 * those, which settle fastest); every changed kit test; every guidance file with text resembling
 * the kit's (a review item: the app's own text is carried without one); every edited file of a kit
 * example plugin, and every file the copy edited or added in a published plugin (\`pluginsPublished\`:
 * the plugins step installs its package and makes each an item, re-made on the package, unless
 * the agent carries the plugin as the app's own). The rewriter's import items are counted when it runs (`status`).
 */
export function summarise(files, tracked) {
  const count = pred => files.filter(pred).length
  const byClass = Object.fromEntries(CLASSES.map(c => [c, count(f => f.class === c)]))
  const inCopy = files.filter(f => f.class !== 'deleted')
  const edited = files.filter(f => f.class === 'edited')
  const code = edited.filter(f => f.area === 'code')
  const homeCount = (list, kind) => list.filter(f => f.home?.kind === kind).length
  const sealedBy = {}
  for (const f of code) {
    if (f.home?.kind === 'sealed') sealedBy[f.home.package] = (sealedBy[f.home.package] ?? 0) + 1
  }
  const guidance = files.filter(f => f.class === 'guidance')
  const tests = files.filter(f => f.class === 'test')
  const quick = code.filter(f => f.seams.length > 0 || f.reappliesWithoutJudgement)
  const withAppText = guidance.filter(
    f => (f.guidance?.appBlocks ?? 0) + (f.guidance?.editedBlocks ?? 0) > 0
  )
  const agentGuidance = guidance.filter(f => (f.guidance?.editedBlocks ?? 0) > 0)
  // An edit to a kit example plugin is an item, re-made on its package; so is each file the copy
  // edited or added in a published plugin (\`plugins\` installs the package and lists them).
  const agentPlugins = files.filter(
    f => f.class === 'plugin' && f.plugin.status === 'edited' && f.plugin.origin === 'kit'
  )
  const publishedPlugins = files.filter(
    f =>
      f.class === 'plugin' &&
      f.plugin.origin === 'external' &&
      (f.plugin.status === 'edited' || f.plugin.status === 'not-upstream')
  )
  const agentItems =
    edited.length +
    tests.length +
    agentGuidance.length +
    agentPlugins.length +
    publishedPlugins.length
  return {
    tracked,
    classes: byClass,
    identical: {
      all: byClass.identical,
      share: tracked === 0 ? 0 : round(byClass.identical / tracked),
      via: countBy(
        files.filter(f => f.class === 'identical'),
        f => f.evidence.via
      ),
      tests: count(f => f.class === 'identical' && f.area === 'test'),
      guidance: count(f => f.class === 'identical' && f.area === 'guidance'),
    },
    own: countBy(
      files.filter(f => f.class === 'own'),
      f => f.kind
    ),
    formerKit: {
      all: count(f => f.class === 'own' && f.formerKit),
      same: count(f => f.class === 'own' && f.formerKit?.same),
    },
    edited: {
      all: edited.length,
      code: code.length,
      config: edited.length - code.length,
      scaffold: homeCount(code, 'scaffold'),
      sealed: homeCount(code, 'sealed'),
      gone: homeCount(code, 'gone'),
      pluginPackage: homeCount(code, 'plugin-package'),
      seamTagged: code.filter(f => f.seams.length > 0).length,
      kitSideSmall: code.filter(f => f.reappliesWithoutJudgement).length,
      changedLines: code.reduce((n, f) => n + (f.edit?.added ?? 0) + (f.edit?.removed ?? 0), 0),
      sealedByPackage: sealedBy,
    },
    tests: {
      changed: tests.length,
      packageHomed: tests.filter(f => f.disposition === 'with-an-edit-else-dropped').length,
      appHomed: tests.filter(f => f.disposition === 'kept-as-the-apps').length,
      other: tests.filter(
        f => f.disposition !== 'with-an-edit-else-dropped' && f.disposition !== 'kept-as-the-apps'
      ).length,
      own: count(f => f.class === 'own' && f.kind === 'test'),
    },
    guidance: {
      edited: guidance.length,
      withAppText: withAppText.length,
      appChars: guidance.reduce((n, f) => n + (f.guidance?.appChars ?? 0), 0),
      editedChars: guidance.reduce((n, f) => n + (f.guidance?.editedChars ?? 0), 0),
    },
    regenerated: countBy(
      files.filter(f => f.class === 'regenerated'),
      f => f.kind
    ),
    carry: countBy(
      files.filter(f => f.class === 'carry'),
      f => f.seam
    ),
    plugin: countBy(
      files.filter(f => f.class === 'plugin'),
      f => f.plugin.status
    ),
    deleted: countBy(
      files.filter(f => f.class === 'deleted'),
      f => f.surface?.id ?? 'other'
    ),
    agentItems: {
      all: agentItems,
      edited: edited.length,
      quick: quick.length,
      tests: tests.length,
      guidance: agentGuidance.length,
      plugins: agentPlugins.length,
      pluginsPublished: publishedPlugins.length,
    },
    mechanicalShare: inCopy.length === 0 ? 1 : round(1 - agentItems / inCopy.length),
  }
}

const round = x => Math.round(x * 1000) / 1000

function countBy(list, key) {
  const out = {}
  for (const x of list) {
    const k = key(x) ?? 'none'
    out[k] = (out[k] ?? 0) + 1
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)))
}

const pct = x => `${Math.round(x * 100)}%`
const kv = obj =>
  Object.entries(obj)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ') || 'none'

/** The report for a person: Part 1's table for one copy, then what needs a look. */
/**
 * What to do about a published plugin whose files could not be compared with the release the
 * copy installed: give a clone holding that commit, or, when there is none to give (an
 * unreachable repository, an install that recorded no commit), carry it as the app's own.
 */
export function notComparedAdvice(id, reason) {
  return `not compared${reason ? ` (${reason})` : ''}: give --plugin-source <a clone holding the installed commit>, or, when none can be had (an unreachable repository, no recorded commit), carry it as the app's own: \`plugins --own ${id}\`. A plugin whose recorded repository is the app's own is the app's: the inventory reads it from the copy's remotes (and a local-path remote's own), so a clone with no remote naming that repository reads it as published: add the repository's URL as a fetch-only remote, or carry it with \`plugins --own ${id}\``
}

export function renderReport(report) {
  const s = report.summary
  const lines = []
  const { pin, target } = report.kit
  lines.push(
    `Replant inventory: ${report.copy.app.display} (${report.copy.app.slug}) at ${report.copy.head.slice(0, 12)}` +
      `${report.copy.branch ? ` on ${report.copy.branch}` : ''}`,
    `Pin ${pin.version ?? '?'} (${pin.commit.slice(0, 12)}, from ${pin.source}) -> 1.x at ${target.ref} (${target.commit.slice(0, 12)})`,
    'Read-only: the copy was read through git; nothing in it was written or checked out.',
    ''
  )
  if (report.copy.read) lines.push(`note: ${report.copy.read}`)
  for (const n of pin.notes) lines.push(`note: ${n}`)
  if (!report.replant.allowed) lines.push(`REPLANT WILL REFUSE: ${report.replant.reason}`)
  const u = report.copy.uncommitted
  if (u.changed.length + u.untracked.length + u.unmerged.length > 0) {
    lines.push(
      `Uncommitted (not read; HEAD was): ${u.changed.length} changed, ${u.untracked.length} untracked, ` +
        `${u.unmerged.length} unmerged`
    )
  }
  if (report.copy.midUpgrade.active) {
    const m = report.copy.midUpgrade
    lines.push(
      `MID-UPGRADE: ${[...m.lines, ...(m.unmerged.length ? [`${m.unmerged.length} unmerged path(s)`] : [])].join('; ')}: ` +
        'finish or abandon that upgrade first'
    )
  }
  lines.push(
    '',
    '| Measure | Count |',
    '|---|---|',
    `| Tracked files | ${s.tracked} |`,
    `| (a) identical, dropped | ${s.identical.all} (${pct(s.identical.share)}; ${kv(s.identical.via)}) |`,
    `| (b) own, carried | ${Object.values(s.own).reduce((a, b) => a + b, 0)} (${kv(s.own)}) |`,
    `|  at a former kit path (offered for dropping) | ${s.formerKit.all} (${s.formerKit.same} as an earlier release had it) |`,
    `| (c) edited kit code and config | ${s.edited.all} (code ${s.edited.code}, config ${s.edited.config}) |`,
    `|  code by 1.x home | scaffold ${s.edited.scaffold}, kit package ${s.edited.sealed}, gone ${s.edited.gone}${s.edited.pluginPackage ? `, plugin package ${s.edited.pluginPackage}` : ''} |`,
    `|  code seam-tagged / kit side <= 10 lines | ${s.edited.seamTagged} / ${s.edited.kitSideSmall} |`,
    `|  code changed lines (formatted) | ${s.edited.changedLines} |`,
    `|  in a kit package, by package | ${kv(s.edited.sealedByPackage)} |`,
    `| Changed kit tests: package-homed / app-homed / other | ${s.tests.packageHomed} / ${s.tests.appHomed} / ${s.tests.other} |`,
    `| Kit tests unchanged (dropped) / own tests | ${s.identical.tests} / ${s.tests.own} |`,
    `| Edited guidance (with the app's text) | ${s.guidance.edited} (${s.guidance.withAppText}; ${s.guidance.appChars} chars own, ${s.guidance.editedChars} chars edited kit text) |`,
    `| Regenerated, never carried | ${kv(s.regenerated)} |`,
    `| Mechanical carries | ${kv(s.carry)} |`,
    `| Plugin files | ${kv(s.plugin)} |`,
    `| Kit files the copy deleted | ${kv(s.deleted)} |`,
    `| Agent items (estimate) | ${s.agentItems.all}: what \`next\` takes in from this inventory (edited files ${s.agentItems.edited}, ${s.agentItems.quick} of them seam-tagged or small on the kit side; changed tests ${s.agentItems.tests}; guidance to review ${s.agentItems.guidance}; kit example plugin edits ${s.agentItems.plugins}; files edited or added in published plugins ${s.agentItems.pluginsPublished}, re-made on their packages). The rewriter's import items come on top, counted when it runs |`,
    `| Mechanical share of the tree | ${pct(s.mechanicalShare)} |`,
    ''
  )
  if (report.plugins.length > 0) {
    lines.push('Plugins:')
    for (const p of report.plugins) {
      lines.push(
        `  ${p.id} (${p.origin}): ${p.files} files; identical ${p.identical}, edited ${p.edited}, ` +
          `manifest ${p.manifest}, not upstream ${p.notUpstream}, own ${p.own}, not compared ${p.notCompared}` +
          `${p.reason ? ` (${p.reason})` : ''}`
      )
      // Its release could not be read (no clone given, an unreachable repository, an install that
      // recorded no commit): what it diverged by is unknown, and it may never be comparable.
      if (p.notCompared > 0) lines.push(`    ${notComparedAdvice(p.id, p.reason)}`)
    }
    lines.push('')
  }
  if (report.surfacesRemoved.length > 0) {
    lines.push(
      `Surfaces the copy removed (leave out of the fresh tree): ${report.surfacesRemoved.map(s => `${s.id} (${s.kind})`).join(', ')}`,
      ''
    )
  }
  const look = report.files.filter(
    f =>
      ['edited', 'test', 'guidance', 'carry', 'regenerated'].includes(f.class) &&
      f.patch !== undefined
  )
  if (look.length > 0) {
    lines.push('Edited kit files:')
    for (const f of look) {
      const h = f.home
      const where = f.appFile
        ? ` -> app file ${f.appFile}`
        : !h
          ? ''
          : h.kind === 'sealed'
            ? ` -> kit package ${h.package} ${h.module ?? h.path} (${h.tier ?? '?'})`
            : h.kind === 'gone'
              ? ' -> gone'
              : ` -> ${h.kind} ${h.path}`
      const kc = h?.kitChange ? `, kit +${h.kitChange.added}/-${h.kitChange.removed}` : ''
      const tag = f.seam
        ? ` [carry: ${f.seam}]`
        : f.kind
          ? ` [${f.kind}]`
          : f.seams?.length
            ? ` [${f.seams.join(', ')}]`
            : ''
      lines.push(
        `  ${f.id}  ${f.class.padEnd(11)} ${f.path}${where} (copy +${f.edit?.added ?? 0}/-${f.edit?.removed ?? 0}${kc})${tag}`
      )
    }
    lines.push('')
  }
  if (report.disagreements.length > 0) {
    const trusted = countBy(report.disagreements, d => d.trusted)
    lines.push(
      `Rename map vs layout, over every kit file at the pin: ${report.disagreements.length} ` +
        `disagreement(s), ${kv(trusted)} trusted (the JSON lists each).`
    )
  }
  lines.push(`Took ${(report.elapsedMs / 1000).toFixed(1)} s.`)
  return lines.join('\n')
}

/** The report's JSON: every file, without the diffs (they go to `diffs/`). */
export function reportJson(report) {
  return {
    ...report,
    files: report.files.map(({ patch, ...f }) =>
      patch ? { ...f, diff: `diffs/${f.id}.diff` } : f
    ),
  }
}

/**
 * Where the report goes, or `{ error }`: never inside the copy, and inside the kit checkout only
 * where git ignores it.
 */
export function reportDir({ out, kitDir, copy, slug }) {
  const dir = path.resolve(out ?? path.join(kitDir, '.upgrade', 'replant', slug))
  const real = p => {
    let cur = p
    const rest = []
    while (!existsSync(cur)) {
      rest.unshift(path.basename(cur))
      cur = path.dirname(cur)
    }
    return path.join(realpathSync(cur), ...rest)
  }
  const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`)
  const target = real(dir)
  if (inside(target, realpathSync(copy)))
    return { error: `the report must be written outside the copy, not in ${dir}` }
  const kit = realpathSync(kitDir)
  if (inside(target, kit)) {
    const rel = path.relative(kit, path.join(target, 'inventory.json'))
    if (!tryGit(kit, ['check-ignore', '-q', rel]).ok) {
      return {
        error: `${dir} is inside the kit checkout and not ignored by git: copy-derived content stays out of the kit's tracked files`,
      }
    }
  }
  return { dir }
}

/** Write `inventory.json`, `inventory.md` and one diff per edited file under `dir`. */
export function writeReport(report, dir) {
  mkdirSync(path.join(dir, 'diffs'), { recursive: true })
  for (const f of report.files)
    if (f.patch) writeFileSync(path.join(dir, 'diffs', `${f.id}.diff`), f.patch)
  writeFileSync(
    path.join(dir, 'inventory.json'),
    `${JSON.stringify(reportJson(report), null, 2)}\n`
  )
  writeFileSync(path.join(dir, 'inventory.md'), `${renderReport(report)}\n`)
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
  if (!args.copy) {
    err(`error: the copy's path is required\n${USAGE}`)
    return 2
  }
  const kitDir = path.resolve(args.kit ?? KIT_ROOT)
  const main = args.main ?? 'main'
  try {
    const { layout, tests } = await kitLayoutHome(KIT_ROOT, {
      pin: pinOfRef(path.resolve(args.copy), kitDir, {
        ref: `refs/heads/${main}`,
        override: args.pin,
      }),
      target: args.to ?? 'HEAD',
    })
    const report = await takeInventory({
      copy: args.copy,
      kitDir,
      to: args.to,
      main,
      pin: args.pin,
      layout,
      testHomes: tests,
      pluginSources: args.pluginSources,
    })
    const where = reportDir({ out: args.out, kitDir, copy: args.copy, slug: report.copy.app.slug })
    if (where.error) {
      err(`error: ${where.error}`)
      return 1
    }
    writeReport(report, where.dir)
    if (args.json) out(JSON.stringify(reportJson(report), null, 2))
    else out(`${renderReport(report)}\nReport: ${where.dir}/inventory.md (inventory.json, diffs/)`)
    return 0
  } catch (e) {
    if (e instanceof InventoryError) {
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
