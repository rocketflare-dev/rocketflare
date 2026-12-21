/**
 * What the replant's two sorting commands share (`guidance` and `tests`): the replant worktree
 * with its state, the copy's inventory, the kit's texts at the pin in the copy's names, the kit's
 * own moves from the pin to 1.0 (a path map), and the one write they make: files in the worktree,
 * checked against what the plant left there, committed with a `Replant-Item` trailer for each item
 * the commit finishes.
 *
 * **The inputs.** The worktree is the one `plant` made (its plant phase done). The inventory is
 * the JSON `replant inventory` wrote, by default `<workbench>/.upgrade/replant/<slug>/inventory.json`;
 * it must have been taken at the commit the replant branched from (`state.copy.base`), so the
 * files it names are the ones the branch started from. The copy's texts are read by blob id from
 * the worktree's own repository (the copy's object store: nothing of the copy's checkout is read
 * or written); the kit's from the kit checkout the inventory read (`report.kit.dir`).
 *
 * **The write.** Each file to write is compared with the worktree's HEAD and with the plant
 * commit: equal to what it would be → `unchanged` (a second run writes nothing); HEAD still as the
 * plant left it (or absent in both) → `write`; anything else → `conflict` (someone changed it
 * since the plant), never overwritten. The worktree must have no uncommitted change to a tracked
 * file, so the commit holds this command's writes only; each is staged by its path.
 *
 * Kit repository only (`kitOnly`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { resolveHome } from './classify.mjs'
import { git as gitIn, gitOut, TRAILER } from './common.mjs'
import { exampleHomes } from './example-homes.mjs'
import {
  commitOf,
  compareVersions,
  lsTree,
  pathsDecisionsRemoved,
  readBlobs,
  readSpecs,
  releaseTags,
  renameMap,
} from './git-read.mjs'
import { kitLayoutHome } from './inventory.mjs'
import { loadPinRename, pinTranslator } from './normalise.mjs'
import { phaseOf } from './state.mjs'
import { loadWorktreeState } from './status.mjs'

const KIT_PROVENANCE = '.rocketflare.json'

/** The default inventory of a replant: where `replant inventory` writes it, in the workbench. */
export const inventoryPathOf = state =>
  path.join(state.workbench, '.upgrade', 'replant', state.copy.app.slug, 'inventory.json')

/**
 * The replant worktree, its state and the inventory: `{ wt, state, report, plant, notes }` or
 * `{ problem }`. `inventory` overrides the inventory's path.
 */
export function loadSortInputs(wtPath, { inventory } = {}) {
  const loaded = loadWorktreeState(path.resolve(wtPath))
  if (loaded.problem) return { problem: loaded.problem }
  const { state, wt, notes } = loaded
  const plant = phaseOf(state, 'plant')
  if (plant?.state !== 'done' || !plant.commit) {
    return { problem: `${wt}: the plant phase is not done yet (run plant --apply first)` }
  }
  const file = path.resolve(inventory ?? inventoryPathOf(state))
  if (!existsSync(file)) {
    return {
      problem: `no inventory at ${file}: run \`node scripts/replant.mjs inventory ${state.copy.root ?? '<copy>'}\` first (or pass --inventory <file>)`,
    }
  }
  let report
  try {
    report = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    return { problem: `${file} is not readable JSON: ${err.message}` }
  }
  if (report?.schema !== 1 || !Array.isArray(report.files)) {
    return { problem: `${file} is not a replant inventory this tool reads (schema 1)` }
  }
  if (state.copy.base && report.copy?.head !== state.copy.base) {
    return {
      problem:
        `the inventory was taken at ${String(report.copy?.head).slice(0, 12)}, and the replant ` +
        `branched from ${state.copy.base.slice(0, 12)}: take the inventory again at that commit`,
    }
  }
  return { wt, state, report, plant: plant.commit, notes, inventoryFile: file }
}

/**
 * The kit's side, read lazily: the pin's translation into the copy's names, the kit's texts of a
 * path at every release up to the pin, and the path map from the pin to 1.0. `close()` removes the
 * pin's unpacked library.
 */
export async function kitSide(report, { layout } = {}) {
  const kitDir = report.kit.dir
  const pin = report.kit.pin
  const target = report.kit.target.commit
  const pinTree = lsTree(kitDir, pin.commit)
  const targetTree = lsTree(kitDir, target)
  const entry = pinTree.get(KIT_PROVENANCE)
  const pinManifest = entry
    ? JSON.parse(readBlobs(kitDir, [entry.oid]).get(entry.oid).toString('utf8'))
    : {}
  const lib = await loadPinRename(kitDir, pin.commit)
  const kitOnly = lib.upgrade?.kitOnlyGlobs
    ? lib.upgrade.kitOnlyGlobs(pinManifest)
    : (pinManifest.kitOnly ?? [])
  const app = report.copy.app
  const names = lib.rename.deriveNames(app.slug, app.display, { domain: app.domain })
  const translate = pinTranslator(lib, names, {
    kitOnly,
    kitVersion: pinManifest.kit?.version ?? pin.version,
  })

  // Every release tag up to the pin, and the pin's own commit unless a tag names it.
  const tags = releaseTags(kitDir).filter(
    t => pin.version === null || compareVersions(t, pin.version) <= 0
  )
  const tagged = pin.version !== null && commitOf(kitDir, pin.version) === pin.commit
  const releases = tagged ? tags : [...tags, pin.commit]

  /** The kit's text of `rel` at every release up to the pin, translated: `[{ release, text }]`. */
  function releaseTexts(rel) {
    const blobs = readSpecs(
      kitDir,
      releases.map(r => `${r}:${rel}`)
    )
    return releases
      .map(r => ({ r, b: blobs.get(`${r}:${rel}`) }))
      .filter(x => x.b && !lib.rename.isBinary(x.b))
      .map(x => ({
        release: /^\d+\.\d+\.\d+$/.test(x.r)
          ? x.r
          : `${pin.version ?? 'pin'} (${x.r.slice(0, 12)})`,
        text: translate(rel, x.b.toString('utf8')),
      }))
  }

  /** The kit's text of `rel` at the pin, translated, or null. */
  function pinText(rel) {
    const e = pinTree.get(rel)
    if (!e) return null
    const b = readBlobs(kitDir, [e.oid]).get(e.oid)
    return b && !lib.rename.isBinary(b) ? translate(rel, b.toString('utf8')) : null
  }

  let map = null
  const lazyMap = async () => {
    if (map) return map
    const homes = layout ? { layout } : await kitLayoutHome()
    // The examples the inventory found the plant adds (none recorded by an older inventory).
    const examples = exampleHomes({
      kitDir,
      kitTarget: targetTree,
      ids: report.examplesAdded ?? [],
    })
    map = pathMap({
      moves: renameMap(kitDir, pin.commit, target),
      layout: old => GUIDE_MOVES[old] ?? homes.layout?.(old) ?? null,
      pinFiles: [...pinTree.keys()],
      exists: p => targetTree.has(p),
      example: examples.homeOf,
    })
    return map
  }

  return {
    kitDir,
    pin,
    target,
    pinTree,
    targetTree,
    releases,
    translate,
    releaseTexts,
    pinText,
    pathMap: lazyMap,
    close: () => lib.cleanup(),
  }
}

/**
 * The guides 1.x took out of `docs/`, each merged or rewritten in its new home, so git pairs none
 * of them: the app's own text that names one is given the new path, not listed as stale.
 */
export const GUIDE_MOVES = Object.freeze({
  'docs/ADAPTING.md': '.claude/skills/rf-adapt/adapting.md',
  'docs/DEPLOYER.md': '.claude/skills/rf-provision/deployer.md',
  'docs/EVALS.md': '.claude/skills/rf-evals/reference.md',
  'docs/NEON-DRIVER.md': 'packages/kit-core/src/db/README.md',
  'docs/SECURITY-AUDIT.md': '.claude/skills/rf-security/guide.md',
})

/**
 * The kit's own moves as a lookup: `file(old)` → `{ path, split? }` (path null: gone), `dir(old)`
 * → the folder's 1.0 path when every file of it that survives moved by the same prefix, else null.
 * The rule is the inventory's (`resolveHome`): the layout where its path exists in 1.0, else git;
 * a file of an example the replant added is where the add wrote it (`example(old, gitTo)`, the
 * inventory's `exampleHomes`).
 */
export function pathMap({ moves, layout, pinFiles, exists, example = () => null }) {
  const files = new Map()
  const fileHome = old => {
    if (files.has(old)) return files.get(old)
    const r = moves.renamed.get(old)
    const git = r
      ? { status: 'renamed', to: r.to, score: r.score }
      : moves.deleted.has(old)
        ? { status: 'deleted', to: null, score: null }
        : { status: 'unchanged', to: old, score: null }
    const added = example(old, git.to)
    const home = added ?? resolveHome(git, layout ? layout(old) : null, exists)
    const out = { path: home.path, ...(home.split ? { split: home.split } : {}) }
    files.set(old, out)
    return out
  }
  const pinSet = new Set(pinFiles)
  const dirs = new Map()
  const dirHome = oldDir => {
    const d = oldDir.replace(/\/$/, '')
    if (dirs.has(d)) return dirs.get(d)
    let to
    let seen = 0
    let consistent = true
    for (const f of pinFiles) {
      if (!f.startsWith(`${d}/`)) continue
      const h = fileHome(f)
      if (h.path === null) continue
      const rest = f.slice(d.length + 1)
      if (!h.path.endsWith(`/${rest}`) && h.path !== rest) {
        consistent = false
        break
      }
      const candidate = h.path.slice(0, h.path.length - rest.length - 1)
      if (to === undefined) to = candidate
      else if (to !== candidate) {
        consistent = false
        break
      }
      seen += 1
    }
    const out = consistent && seen > 0 ? to : null
    dirs.set(d, out)
    return out
  }
  const isPinDir = d => pinFiles.some(f => f.startsWith(`${d.replace(/\/$/, '')}/`))
  return { file: fileHome, dir: dirHome, isPinFile: p => pinSet.has(p), isPinDir }
}

/** The worktree's trees: the plant commit's and HEAD's, path → `{ oid }`. */
export function worktreeTrees(wt, plant) {
  return { plantTree: lsTree(wt, plant), headTree: lsTree(wt, 'HEAD') }
}

/** The text of a blob in the worktree's repository (the copy's objects), or null. */
export function blobText(wt, oid) {
  if (!oid) return null
  return readBlobs(wt, [oid]).get(oid)?.toString('utf8') ?? null
}

/** The bytes of a blob in the worktree's repository, or null. */
export function blobBytes(wt, oid) {
  if (!oid) return null
  return readBlobs(wt, [oid]).get(oid) ?? null
}

/**
 * Each planned write judged against the worktree: `{ ...write, action: 'write'|'unchanged'|
 * 'conflict'|'removed' }`. `write.content` is a string or a Buffer. `removed`: a closed decision
 * deleted or moved the path since this step wrote it, and it is not at HEAD; never written back.
 */
export function judgeWrites(wt, writes, { plantTree, headTree }) {
  const removed = pathsDecisionsRemoved(wt)
  const oids = []
  for (const w of writes) {
    const h = headTree.get(w.path)
    const p = plantTree.get(w.path)
    if (h) oids.push(h.oid)
    if (p) oids.push(p.oid)
  }
  const blobs = readBlobs(wt, oids)
  return writes.map(w => {
    const h = headTree.get(w.path)
    const p = plantTree.get(w.path)
    const want = Buffer.isBuffer(w.content) ? w.content : Buffer.from(w.content, 'utf8')
    const head = h ? blobs.get(h.oid) : null
    if (head?.equals(want)) return { ...w, action: 'unchanged' }
    if (!h && removed.has(w.path)) return { ...w, action: 'removed' }
    if ((!h && !p) || (h && p && h.oid === p.oid)) return { ...w, action: 'write' }
    return { ...w, action: 'conflict' }
  })
}

/** Uncommitted changes to tracked files of the worktree (`.upgrade/` is ignored), as paths. */
export function dirtyPaths(wt) {
  const r = gitIn(wt, ['status', '--porcelain=v1', '-z', '--untracked-files=no'])
  return r.out
    .split('\0')
    .filter(Boolean)
    .map(l => l.slice(3))
}

/**
 * Write `writes` (those judged `write`) into the worktree and commit them with `message`, a
 * `Replant-Item` trailer for each id in `done`. Returns the commit's hash, or null when there was
 * nothing to commit.
 */
/**
 * The subject of a guidance or tests step's commit, as every workbench wrote it: before the steps
 * carried a `Replant-Phase` trailer, a step that finished no item committed with no trailer, and
 * `finish` read it as a hand fix.
 */
export const STEP_SUBJECT = /^Replant \S+: the copy's (own guidance text|tests sorted) /

export function commitWrites(wt, writes, { subject, body, done, phase }) {
  const todo = writes.filter(w => w.action === 'write')
  if (todo.length === 0) return null
  for (const w of todo) {
    const abs = path.join(wt, w.path)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, w.content)
  }
  gitOut(wt, ['add', '--', ...todo.map(w => w.path)], { env: { GIT_LITERAL_PATHSPECS: '1' } })
  const trailers = [
    ...(phase ? [`${TRAILER.phase}: ${phase}`] : []),
    ...[...new Set(done)].map(id => `${TRAILER.item}: ${id}`),
  ]
  const message = [subject, '', ...(body.length ? [...body, ''] : []), ...trailers].join('\n')
  gitOut(wt, ['commit', '--no-verify', '-q', '-F', '-'], { input: `${message}\n` })
  return gitOut(wt, ['rev-parse', 'HEAD']).trim()
}

/** Write `text` beside the state, under `<state dir>/<rel>` (ignored by git). */
export function writeBesideState(stateDir, rel, text) {
  const abs = path.join(stateDir, rel)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, text)
  return abs
}
