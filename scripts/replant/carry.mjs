/**
 * `replant carry <worktree> [--apply] [--only <seam>] [--json]`: phase 3 of the replant, the
 * mechanical carries. Where 1.0 has a seam for something the app did, a writer takes the value out
 * of the app's 0.x files and puts it in the right 1.0 file, with no judgement. One module per seam
 * beside this file (`carry-<seam>.mjs`, each exporting `seam = { id, title, run(ctx) }`):
 *
 *   migrations     apps/web/migrations/ whole, its role references rewritten
 *   tomls          the two wrangler tomls, the app's values on 1.0's shape
 *   dev-vars       .dev.vars.example; the steps for the untracked .dev.vars
 *   config         package.json additions; other config taken whole or proposed
 *   release        the root package.json version and CHANGELOG.md, the app's own
 *   brand          src/brand.ts and ui/brand/ from the app's brand values
 *   theme          tokens and stylesheets under the fixed theme names
 *   runtime-names  the CLI's NAMES and bin, so a login and exported variables keep working
 *   hooks          .claude/settings.json: the app's hooks and settings on 1.0's file
 *   ci             .github/workflows/: taken whole when the kit's side is unchanged
 *   assembly       the app's domain registrations (app.ts and its twins)
 *   provenance     .rocketflare.json: names verified, localEdits as items
 *   own            the app's own files, at their paths
 *
 * **Reads.** The app only through git, at the replant's recorded branch point (`state.copy.base`),
 * from the replant worktree (which shares the copy's objects), so the copy's checkout is never
 * looked at. The kit at the pin and at the release, from the release's repository. The inventory
 * (`takeInventory`, at the branch point) for classes and ids.
 *
 * **Writes.** Only inside the replant worktree, each path through the 1.x upgrader's checks
 * (`writeProblem`, `ignoredWrites`, `containedPath`), never into a kit or plugin package. Every seam is
 * computed and every write checked before the first write. Each seam is one commit with the
 * trailers `Replant-Phase: carry/<seam>` and `Replant-Item: carry:<seam>` (and the inventory ids
 * of the files it carried completely), so the state is rebuilt from history. What a seam could
 * not do becomes an item (`carry:<seam>:<key>`, kind `carry-leftover`), with a proposal file under
 * the state folder where one helps. Idempotent: a done seam is skipped. Resumable: a run killed
 * between a seam's writes and its commit is reset to the last commit and that seam done again.
 *
 * Kit repository only (`kitOnly`).
 */
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { containedPath } from '../../packages/kit-tools/src/repository/repo-paths.mjs'
import {
  biomeFormatter,
  ignoredWrites,
  writeProblem,
} from '../../packages/kit-tools/src/upgrade/upgrade-plan.mjs'
import { seam as assembly } from './carry-assembly.mjs'
import { seam as brand } from './carry-brand.mjs'
import { seam as ci } from './carry-ci.mjs'
import { seam as config } from './carry-config.mjs'
import { seam as devVars } from './carry-dev-vars.mjs'
import { seam as hooks } from './carry-hooks.mjs'
import { seam as migrations } from './carry-migrations-folder.mjs'
import { seam as runtimeNames } from './carry-names.mjs'
import { seam as own } from './carry-own.mjs'
import { seam as provenance } from './carry-provenance.mjs'
import { seam as release } from './carry-release.mjs'
import { seam as theme } from './carry-theme.mjs'
import { seam as tomls } from './carry-tomls.mjs'
import {
  consoleIo,
  EXIT,
  git,
  gitOut,
  parseArgs,
  quote,
  realish,
  TRAILER,
  WORKBENCH,
} from './common.mjs'
import {
  compareVersions,
  lsTree,
  readBlobs,
  readSpecs,
  releaseTags,
  renameMap,
} from './git-read.mjs'
import { kitLayoutHome, takeInventory } from './inventory.mjs'
import { PHASE_STEPS } from './next-lib.mjs'
import { FORMATTED_FILE_RE, loadPinRename, pinTranslator } from './normalise.mjs'
import { openRelease } from './release.mjs'
import { mergeItems, stateDirOf, writeState } from './state.mjs'
import { loadWorktreeState } from './status.mjs'

/** The seams, in the order they are committed. */
export const SEAMS = Object.freeze([
  migrations,
  tomls,
  devVars,
  config,
  release,
  brand,
  theme,
  runtimeNames,
  hooks,
  ci,
  assembly,
  provenance,
  own,
])

export const USAGE = `usage: node scripts/replant.mjs carry <worktree> [--apply] [--only <seam>] [--json]

Phase 3 of the replant: the mechanical carries, each seam one commit on the replant branch. The
app is read through git at the branch point, never from its checkout; only the worktree is written.

  --apply         write and commit (without: the plan, and nothing written)
  --only <seam>   one seam: ${SEAMS.map(s => s.id).join(', ')}
  --json          the plan as JSON

What a seam cannot do becomes an item in the state (\`status\` lists them). Run again, it resumes:
a committed seam is skipped, one stopped part way is done again from the last commit.`

/** The state item a seam's commit finishes. */
export const seamItemId = id => `carry:${id}`

/** A leftover's state id: `carry:<seam>:<key>`, the key hashed when it is long. */
export function leftoverId(seamId, key) {
  const k = key.length <= 80 ? key : createHash('sha256').update(key).digest('hex').slice(0, 12)
  return `carry:${seamId}:${k}`
}

function checkpoint(name) {
  if (process.env.REPLANT_KILL_AFTER === name) process.kill(process.pid, 'SIGKILL')
}

/**
 * Everything the seams read, built once: `{ ctx, inventory, cleanup }`. `overlay` holds the
 * writes of seams computed earlier in this run (path → text/Buffer, or null for a deletion), so a
 * later seam reads the tree as it will be.
 */
async function buildContext(state, wt, overlay) {
  const release = openRelease({
    kit: state.release.source ?? WORKBENCH,
    version: state.release.version,
    fetch: false,
  })
  if (release.problem) throw new Error(release.problem)
  if (release.commit !== state.release.commit) {
    throw new Error(
      `release ${state.release.version} is ${release.commit.slice(0, 12)} now, the replant's is ${state.release.commit.slice(0, 12)}`
    )
  }
  const kitDir = release.gitDir
  const base = state.copy.base
  const { layout, tests } = await kitLayoutHome()
  const inventory = await takeInventory({
    copy: wt,
    kitDir,
    to: state.release.commit,
    ref: base,
    layout,
    testHomes: tests,
  })
  const pin = inventory.kit.pin.commit
  const lib = await loadPinRename(kitDir, pin)
  const oldTree = lsTree(wt, base)
  const pinTree = lsTree(kitDir, pin)
  const oldBlobs = readBlobs(
    wt,
    [...oldTree.values()].map(e => e.oid)
  )
  const pinBlobs = readBlobs(
    kitDir,
    [...pinTree.values()].map(e => e.oid)
  )
  const pinManifestEntry = pinTree.get('.rocketflare.json')
  const pinManifest = pinManifestEntry
    ? JSON.parse(pinBlobs.get(pinManifestEntry.oid).toString('utf8'))
    : {}
  const kitOnly = lib.upgrade?.kitOnlyGlobs
    ? lib.upgrade.kitOnlyGlobs(pinManifest)
    : (pinManifest.kitOnly ?? [])
  const isKitOnly = lib.upgrade?.matchesAny ? p => lib.upgrade.matchesAny(p, kitOnly) : () => false
  const app = state.copy.app
  const names = lib.rename.deriveNames(app.slug, app.display, { domain: app.domain })
  const translate = pinTranslator(lib, names, {
    kitOnly,
    kitVersion: pinManifest.kit?.version ?? inventory.kit.pin.version,
  })
  const text = buf => (buf === undefined || buf === null ? null : buf.toString('utf8'))
  const oldBytes = p => (oldTree.has(p) ? (oldBlobs.get(oldTree.get(p).oid) ?? null) : null)
  const pinCache = new Map()
  const pinText = p => {
    if (!pinTree.has(p)) return null
    if (!pinCache.has(p)) {
      const buf = pinBlobs.get(pinTree.get(p).oid)
      pinCache.set(
        p,
        buf && !lib.rename.isBinary(buf) ? translate(p, buf.toString('utf8')) : text(buf)
      )
    }
    return pinCache.get(p)
  }
  /**
   * A kit file's text at every release up to the pin, in the app's names: what an app's file may
   * still hold because a 0.x upgrader never carried a later change of the kit's into it.
   */
  const historyCache = new Map()
  const pinVersion = pinManifest.kit?.version ?? inventory.kit.pin.version ?? null
  const pinHistory = p => {
    if (historyCache.has(p)) return historyCache.get(p)
    const tags = pinVersion
      ? releaseTags(kitDir).filter(t => compareVersions(t, pinVersion) <= 0)
      : []
    const blobs = readSpecs(
      kitDir,
      tags.map(t => `${t}:${p}`)
    )
    const texts = [...blobs.values()]
      .filter(b => b && !lib.rename.isBinary(b))
      .map(b => translate(p, b.toString('utf8')))
    const pinned = pinText(p)
    const out = [...new Set(pinned === null ? texts : [...texts, pinned])]
    historyCache.set(p, out)
    return out
  }
  const tracked = new Set(gitOut(wt, ['ls-files', '-z']).split('\0').filter(Boolean))
  const nowBytes = p => {
    if (overlay.has(p)) {
      const v = overlay.get(p)
      return v === null ? null : Buffer.isBuffer(v) ? v : Buffer.from(v)
    }
    try {
      if (!lstatSync(path.join(wt, p)).isFile()) return null
      return readFileSync(path.join(wt, p))
    } catch {
      return null
    }
  }
  const byPath = new Map()
  for (const f of inventory.files) if (f.class !== 'deleted') byPath.set(f.path, f)
  const ownSet = new Set(inventory.files.filter(f => f.class === 'own').map(f => f.path))
  let moves = null
  const movedTo = p => {
    const home = byPath.get(p)?.home
    if (home) return home.path
    moves ??= renameMap(kitDir, pin, state.release.commit)
    if (moves.renamed.has(p)) return moves.renamed.get(p).to
    return moves.deleted.has(p) ? null : p
  }
  const ctx = {
    root: wt,
    version: state.release.version,
    names,
    legacyRole: `${names.snake}_app`,
    expected: {
      app: { slug: app.slug, display: app.display, domain: app.domain },
      replanted: { from: state.copy.pin, legacyRole: `${names.snake}_app` },
    },
    inventory,
    provenancePath: inventory.copy.provenance,
    pinManifest,
    old: p => text(oldBytes(p)),
    oldBytes,
    oldMode: p => oldTree.get(p)?.mode ?? null,
    oldPaths: () => [...oldTree.keys()],
    pin: pinText,
    pinHistory,
    pinPaths: () => [...pinTree.keys()],
    isKitOnly,
    now: p => text(nowBytes(p)),
    nowBytes,
    nowExists: p => {
      if (overlay.has(p)) return overlay.get(p) !== null
      try {
        lstatSync(path.join(wt, p))
        return true
      } catch {
        return false
      }
    },
    nowPaths: () => {
      const all = new Set(tracked)
      for (const [p, v] of overlay) v === null ? all.delete(p) : all.add(p)
      return [...all]
    },
    isOwn: p => ownSet.has(p),
    inventoryId: p => byPath.get(p)?.id ?? null,
    carryIds: seamId =>
      inventory.files.filter(f => f.class === 'carry' && f.seam === seamId).map(f => f.id),
    pathOfId: id => inventory.files.find(f => f.id === id)?.path ?? null,
    movedTo,
  }
  return { ctx, inventory, cleanup: () => lib.cleanup() }
}

/**
 * Format the seams' text writes with the workbench's Biome (as `lint:fix` would), in as few runs
 * as the paths allow: two seams may write one file (the brand's and the theme's rules in
 * `ui/index.css`), so each run takes at most one write per path.
 */
function formatWrites(wt, writes) {
  const bin = path.join(WORKBENCH, 'node_modules', '.bin', 'biome')
  const wanted = writes.filter(
    w =>
      typeof w.text === 'string' &&
      w.format !== false &&
      FORMATTED_FILE_RE.test(w.path) &&
      path.posix.basename(w.path) !== 'biome.json'
  )
  if (!wanted.length || !existsSync(bin) || !existsSync(path.join(wt, 'biome.json'))) return
  const rounds = []
  for (const w of wanted) {
    let round = rounds.find(r => !r.has(w.path))
    if (!round) {
      round = new Map()
      rounds.push(round)
    }
    round.set(w.path, w)
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'rf-replant-carry-format-'))
  try {
    const format = biomeFormatter(wt, scratch, { bin })
    rounds.forEach((round, i) => {
      const out = format(new Map([...round].map(([p, w]) => [p, w.text])), `round-${i}`)
      for (const [p, w] of round) w.text = out.get(p) ?? w.text
    })
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** A write's kind, for the plan. */
const writeKind = w =>
  w.delete ? 'delete' : w.link !== undefined ? 'link' : w.bytes ? 'bytes' : 'text'

/**
 * The plan: every pending seam computed in order (each seeing the earlier ones' writes), every
 * write checked. `{ seams: [{ id, title, done, writes, leftovers, notes, covers }], inventory }`.
 */
export async function planCarry(state, wt, { only } = {}) {
  const done = new Set(state.items.filter(i => i.state === 'done').map(i => i.id))
  const wanted = SEAMS.filter(s => !only || s.id === only)
  const doneSeam = s => {
    const item = state.items.find(i => i.id === seamItemId(s.id))
    return {
      id: s.id,
      title: s.title,
      done: true,
      commit: item?.commit ?? null,
      writes: [],
      leftovers: [],
      notes: [],
      covers: [],
    }
  }
  // Every seam done: nothing to read.
  if (wanted.every(s => done.has(seamItemId(s.id))))
    return { seams: wanted.map(doneSeam), inventory: null }
  const overlay = new Map()
  const built = await buildContext(state, wt, overlay)
  try {
    const seams = []
    for (const s of wanted) {
      if (done.has(seamItemId(s.id))) {
        seams.push(doneSeam(s))
        continue
      }
      const r = s.run(built.ctx)
      // Every write checked before any is made; one that cannot be made is an item, never dropped.
      const deleting = new Set(r.writes.filter(w => w.delete).map(w => w.path))
      const ok = []
      for (const w of r.writes) {
        const sealed = /^packages\/(kit|plugin)-[^/]+\//.test(w.path)
        const problem = sealed
          ? "is inside a kit or plugin package (a carry writes only the app's scaffold)"
          : w.delete
            ? null
            : writeProblem(wt, w.path, { deleting })
        if (problem) {
          r.leftovers.push({
            key: `unwritable:${w.path}`,
            paths: [w.path],
            title: `${w.path} was not written: it ${problem}`,
          })
          continue
        }
        ok.push(w)
      }
      const ignored = new Set(
        ignoredWrites(
          wt,
          ok.filter(w => !w.delete).map(w => w.path)
        )
      )
      const writes = ok.filter(w => {
        if (!ignored.has(w.path)) return true
        r.leftovers.push({
          key: `ignored:${w.path}`,
          paths: [w.path],
          title: `${w.path} was not written: 1.x's .gitignore ignores it, so it could never be committed`,
        })
        return false
      })
      for (const w of writes)
        overlay.set(w.path, w.delete ? null : w.link !== undefined ? w.link : (w.bytes ?? w.text))
      seams.push({
        id: s.id,
        title: s.title,
        done: false,
        writes,
        leftovers: r.leftovers,
        notes: r.notes,
        covers: r.covers,
      })
    }
    formatWrites(
      wt,
      seams.flatMap(s => s.writes)
    )
    return { seams, inventory: built.inventory }
  } finally {
    built.cleanup()
  }
}

/** The plan as lines. */
function planLines(plan) {
  const lines = []
  for (const s of plan.seams) {
    if (s.done) {
      lines.push(`✔ ${s.id}: done${s.commit ? ` (${s.commit.slice(0, 12)})` : ''}`)
      continue
    }
    lines.push(`• ${s.id}: ${s.title}`)
    const shown = s.writes.slice(0, 12)
    for (const w of shown) lines.push(`    ${writeKind(w) === 'delete' ? '−' : '+'} ${w.path}`)
    if (s.writes.length > shown.length)
      lines.push(`    … and ${s.writes.length - shown.length} more file(s)`)
    for (const n of s.notes) lines.push(`    ${n}`)
    for (const l of s.leftovers) lines.push(`    item: ${l.title}`)
  }
  return lines
}

/**
 * The commit message of a seam, its trailers the durable record. `along` are seams that wrote
 * nothing, recorded in this commit instead of an empty one of their own. `s` null: a commit of
 * such seams alone.
 */
function seamMessage(state, s, along = []) {
  const bodyOf = x => [
    ...x.notes.map(n => `- ${n}`),
    ...(x.leftovers.length
      ? ['', 'Left as items:', ...x.leftovers.map(l => `- ${leftoverId(x.id, l.key)}: ${l.title}`)]
      : []),
  ]
  const body = [
    ...(s ? bodyOf(s) : []),
    ...along.flatMap(x => ['', `Also carry ${x.id}, which wrote nothing:`, ...bodyOf(x)]),
  ]
  const all = [...(s ? [s] : []), ...along]
  return [
    s
      ? `Replant: carry ${s.id}`
      : `Replant: carry ${along.map(x => x.id).join(', ')} (nothing to write)`,
    '',
    ...(s ? [`${s.title[0].toUpperCase()}${s.title.slice(1)}.`, ''] : []),
    ...body,
    '',
    `${TRAILER.release}: ${state.release.version}`,
    `${TRAILER.releaseCommit}: ${state.release.commit}`,
    `${TRAILER.from}: ${state.copy.pin}`,
    `${TRAILER.base}: ${state.copy.base}`,
    `${TRAILER.main}: ${state.copy.main}`,
    ...all.map(x => `${TRAILER.phase}: carry/${x.id}`),
    ...all.flatMap(x => [
      `${TRAILER.item}: ${seamItemId(x.id)}`,
      ...x.covers.map(id => `${TRAILER.item}: ${id}`),
    ]),
    '',
  ].join('\n')
}

function writeOne(wt, w) {
  const abs = containedPath(wt, w.path)
  if (w.delete) {
    rmSync(abs, { force: true })
    return
  }
  mkdirSync(path.dirname(abs), { recursive: true })
  rmSync(abs, { force: true })
  if (w.link !== undefined) symlinkSync(w.link, abs)
  else {
    writeFileSync(abs, w.bytes ?? w.text)
    if (w.mode === 'exec') chmodSync(abs, 0o755)
  }
}

/** The worktree back at its last commit (a seam stopped part way), refusing anything else. */
function resetToHead(wt, state) {
  const head = git(wt, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (!head.ok || head.out.trim() !== state.branch)
    throw new Error(`${wt} is not on ${state.branch}`)
  gitOut(wt, ['reset', '-q', '--hard', 'HEAD'])
  gitOut(wt, ['clean', '-fdq', '-e', '.upgrade'])
}

/**
 * Apply one computed seam: write, commit, record. Returns the commit. A seam that writes nothing
 * makes no commit of its own (`deferred`, an array, collects it): it is recorded in the next
 * seam's commit, or in one commit of its own kind at the end (`commitDeferred`).
 */
function applySeam(state, wt, s, deferred = []) {
  const stateDir = stateDirOf(wt, state.release.version)
  const leftovers = s.leftovers.map(l => {
    const item = {
      id: leftoverId(s.id, l.key),
      kind: 'carry-leftover',
      paths: l.paths,
      source: {
        seam: s.id,
        description: l.title,
        ...(l.detail ? { detail: l.detail } : {}),
        ...(l.inventory ? { inventory: l.inventory } : {}),
        ...(l.package ? { package: l.package } : {}),
        ...(l.dependency ? { dependency: l.dependency } : {}),
      },
    }
    if (l.proposal) {
      const rel = path.posix.join('proposals', l.proposal.path)
      const file = path.join(stateDir, rel)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, l.proposal.text)
      item.source.proposal = path.posix.join('.upgrade', `replant-${state.release.version}`, rel)
      item.source.conflicts = l.proposal.conflicts
    }
    return item
  })
  mergeItems(state, [
    {
      id: seamItemId(s.id),
      kind: 'carry',
      paths: s.writes.map(w => w.path).slice(0, 50),
      source: { seam: s.id, files: s.writes.length },
    },
  ])
  state.items.find(i => i.id === seamItemId(s.id)).state = 'doing'
  // The leftovers are recorded before the commit: a run killed after it loses none of them (the
  // commit's trailers then mark the seam done when the state is next read).
  mergeItems(state, leftovers)
  writeState(state)
  for (const w of s.writes) writeOne(wt, w)
  checkpoint(`carry:${s.id}:written`)
  if (s.writes.length) {
    gitOut(wt, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      input: `${s.writes.map(w => w.path).join('\0')}\0`,
      env: { GIT_LITERAL_PATHSPECS: '1' },
    })
  }
  const staged = !git(wt, ['diff', '--cached', '--quiet']).ok
  if (!staged) {
    deferred.push(s)
    return null
  }
  return commitSeams(state, wt, s, deferred)
}

/** Commit `s` (or null) with the seams `along` that wrote nothing, and record them all done. */
function commitSeams(state, wt, s, along) {
  gitOut(wt, ['commit', '--no-verify', '-q', '--allow-empty', '-F', '-'], {
    input: seamMessage(state, s, along),
  })
  const sha = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  const all = [...(s ? [s] : []), ...along.splice(0)]
  for (const x of all) {
    checkpoint(`carry:${x.id}`)
    Object.assign(
      state.items.find(i => i.id === seamItemId(x.id)),
      { state: 'done', commit: sha }
    )
    mergeItems(
      state,
      x.covers.map(id => ({ id, kind: 'carry', paths: [], source: { seam: x.id } }))
    )
    for (const id of x.covers)
      Object.assign(
        state.items.find(i => i.id === id),
        { state: 'done', commit: sha }
      )
  }
  state.head = sha
  writeState(state)
  return sha
}

/** Run the command: `{ exitCode, plan? }`. */
export async function carry(options, io = consoleIo()) {
  const loaded = loadWorktreeState(options.worktree)
  if (loaded.problem) {
    io.warn(`✖ ${loaded.problem}`)
    return { exitCode: EXIT.refused }
  }
  const { state, wt } = loaded
  const notDone = state.phases.filter(p => p.state !== 'done').map(p => p.id)
  if (notDone.length) {
    io.warn(
      `✖ the plant is not finished (${notDone.join(', ')}): run \`node ${quote(path.join(WORKBENCH, 'scripts/replant.mjs'))} plant <copy> --apply\` first`
    )
    return { exitCode: EXIT.refused }
  }
  if (!state.copy.base || !state.copy.app?.slug) {
    io.warn('✖ the state names no branch point or no app names: run `status` to rebuild it')
    return { exitCode: EXIT.refused }
  }
  const dirty = git(wt, ['status', '--porcelain']).out.trim() !== ''
  const doing = state.items.find(i => i.kind === 'carry' && i.state === 'doing')
  if (dirty && !(options.apply && doing)) {
    io.warn(
      `✖ ${wt} has uncommitted changes${doing ? ` (carry ${doing.id} stopped part way: \`--apply\` resets it and carries it again)` : ': commit or remove them first; the carry writes only over a clean tree'}`
    )
    return { exitCode: EXIT.refused }
  }
  if (dirty && doing) {
    io.log(
      `${doing.id} stopped part way: the worktree goes back to its last commit and it is carried again`
    )
    resetToHead(wt, state)
  }
  if (doing) doing.state = 'todo'
  let plan
  try {
    plan = await planCarry(state, wt, { only: options.only })
  } catch (err) {
    io.warn(`✖ ${err.message}`, 'Nothing was written.')
    return { exitCode: EXIT.refused }
  }
  const pending = plan.seams.filter(s => !s.done)
  if (options.json) io.log(JSON.stringify(jsonPlan(plan), null, 2))
  else
    io.log(
      `Carries for ${wt} (${state.copy.app.display}, from ${state.copy.pin} to ${state.release.version}):`,
      '',
      ...planLines(plan)
    )
  if (!options.apply) {
    if (!options.json)
      io.log(
        '',
        pending.length ? 'Nothing was written. `--apply` carries it.' : 'Every carry is done.'
      )
    return { exitCode: EXIT.ok, plan }
  }
  if (!pending.length) {
    if (!options.json) io.log('', 'Every carry is done: nothing to write.')
    return { exitCode: EXIT.ok, plan }
  }
  if (!options.json) io.log('')
  const deferred = []
  for (const s of pending) {
    const along = deferred.map(x => x.id)
    const sha = applySeam(state, wt, s, deferred)
    if (options.json) continue
    if (sha === null)
      io.log(
        `✔ ${s.id}: nothing to write (${s.leftovers.length} item(s)); recorded with the next commit`
      )
    else
      io.log(
        `✔ ${s.id}: ${sha.slice(0, 12)} (${s.writes.length} file(s), ${s.leftovers.length} item(s))${along.length ? `, also recording ${along.join(', ')}` : ''}`
      )
  }
  if (deferred.length) {
    const ids = deferred.map(x => x.id)
    const sha = commitSeams(state, wt, null, deferred)
    if (!options.json)
      io.log(`✔ ${ids.join(', ')}: recorded in ${sha.slice(0, 12)} (nothing to write)`)
  }
  if (!options.json) {
    const left = state.items.filter(i => i.kind === 'carry-leftover' && i.state === 'todo').length
    io.log(
      '',
      `Carried. ${left} item(s) for the item loop (\`status\` lists them). Next: \`next\`, which runs the steps left in order (${AFTER_CARRY.join(', ')}), then the items.`
    )
  }
  return { exitCode: EXIT.ok, plan }
}

/** The steps `next` serves after the carries, in its order (`pendingPhases`, `PHASE_STEPS`). */
const STEP_NAMES = { guidance: 'guidance', tests: 'tests', rewrite: 'the import rewrite' }
const AFTER_CARRY = [
  ...PHASE_STEPS.filter(s => s !== 'carry').map(s => STEP_NAMES[s] ?? s),
  'the plugins',
]

function jsonPlan(plan) {
  return {
    seams: plan.seams.map(s => ({
      id: s.id,
      title: s.title,
      done: s.done,
      writes: s.writes.map(w => ({ path: w.path, kind: writeKind(w) })),
      notes: s.notes,
      items: s.leftovers.map(l => ({
        id: leftoverId(s.id, l.key),
        title: l.title,
        paths: l.paths,
      })),
      covers: s.covers,
    })),
  }
}

export async function main(argv, io = consoleIo()) {
  const parsed = parseArgs(argv, { values: ['only'], flags: ['apply', 'json'] })
  if (parsed.error) {
    io.warn(`replant carry: ${parsed.error}\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.flags.help) {
    io.log(USAGE)
    return EXIT.ok
  }
  if (parsed.positional.length !== 1) {
    io.warn(`replant carry: name the replant worktree\n\n${USAGE}`)
    return EXIT.usage
  }
  if (parsed.values.only && !SEAMS.some(s => s.id === parsed.values.only)) {
    io.warn(`replant carry: no seam '${parsed.values.only}' (${SEAMS.map(s => s.id).join(', ')})`)
    return EXIT.usage
  }
  const options = {
    worktree: realish(parsed.positional[0]),
    apply: Boolean(parsed.flags.apply),
    json: Boolean(parsed.flags.json),
    only: parsed.values.only ?? null,
  }
  return (await carry(options, io)).exitCode
}
