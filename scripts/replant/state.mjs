/**
 * The replant's state: where the work stands, so that hours of it can stop and resume.
 *
 * **Where.** `<worktree>/.upgrade/replant-<version>/state.json`. Inside the replant worktree,
 * because the work happens there (the agent's session is opened in it, and `next` and the skill
 * read the state from where they run) and because a worktree deleted takes its state with it, so
 * undo stays one command. Under `.upgrade/`, which every 1.0 tree's `.gitignore` ignores, so it is
 * never committed and the copy's own checkout never sees it.
 *
 * **Never the only record.** Every phase's commit carries trailers (`TRAILER` in `common.mjs`),
 * and every item's commit carries `Replant-Item: <id>` (an item closed with no file changed rides
 * in the next commit, and until then in `closed.json` beside this file: `closed.mjs`). `stateFromHistory` reads them back, so a
 * lost or stale file is rebuilt from `git log`, on this machine or on another that has the
 * branch. The file adds what history cannot hold: items not done yet, the workbench's path, and a
 * phase that was running when the process stopped.
 *
 * **Written atomically**: to a temporary file beside it, then renamed over it, so a kill leaves
 * the old file or the new one, never half of one.
 *
 * The format (`STATE_FORMAT`):
 *
 *     { format, release: { version, commit, tree, source }, workbench,
 *       copy: { root, main, base, pin, app: { slug, display, domain } },
 *       branch, worktree, at,
 *       phases: [{ id: plant|install|examples, state: todo|doing|done, step?, commit?, remove?, add? }],
 *       inventory: { hash } | null, refresh: { main, at } | null,
 *       items: [{ id, kind, paths, rung?, state: todo|doing|done|deferred|owner, reason?, commit?,
 *                 source? }],
 *       head, rebuilt? }
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { git, TRAILER } from './common.mjs'

export const STATE_FORMAT = 1
/** The phases of the plant, in order. */
export const PHASES = Object.freeze(['plant', 'install', 'examples'])
/** An item's states. `owner`: waits on the app's owner. */
export const ITEM_STATES = Object.freeze(['todo', 'doing', 'done', 'deferred', 'owner'])

/** `<worktree>/.upgrade/replant-<version>`. */
export const stateDirOf = (worktree, version) =>
  path.join(worktree, '.upgrade', `replant-${version}`)
/** `<worktree>/.upgrade/replant-<version>/state.json`. */
export const statePathOf = (worktree, version) =>
  path.join(stateDirOf(worktree, version), 'state.json')

/** A new state for a plant about to start. */
export function newState({ release, workbench, copy, branch, worktree, at }) {
  return {
    format: STATE_FORMAT,
    release: {
      version: release.version,
      commit: release.commit,
      tree: release.tree,
      source: release.source,
    },
    workbench,
    copy,
    branch,
    worktree,
    at,
    phases: PHASES.map(id => ({ id, state: 'todo' })),
    inventory: null,
    refresh: null,
    items: [],
    head: null,
  }
}

/**
 * The state file of `worktree` for `version`: `{ state }`, `{ missing: true }`, or `{ problem }`
 * (unreadable, or a format this tool does not read).
 */
export function readState(worktree, version) {
  const file = statePathOf(worktree, version)
  if (!existsSync(file)) return { missing: true }
  let state
  try {
    state = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    return { problem: `${file} is not readable JSON: ${err.message}` }
  }
  if (state?.format !== STATE_FORMAT) {
    return { problem: `${file} is format ${state?.format}, and this tool reads ${STATE_FORMAT}` }
  }
  return { state }
}

/** Write `state` atomically: a temporary file beside it, then a rename over it. */
export function writeState(state) {
  const file = statePathOf(state.worktree, state.release.version)
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`)
  renameSync(tmp, file)
  return file
}

/** Remove the state file (a restart). */
export function dropState(worktree, version) {
  rmSync(statePathOf(worktree, version), { force: true })
}

/** The phase `id` of `state`. */
export const phaseOf = (state, id) => state.phases.find(p => p.id === id)

/** Set phase `id`'s fields. */
export function setPhase(state, id, fields) {
  const phase = phaseOf(state, id)
  for (const k of ['step', 'commit', 'error']) delete phase[k]
  Object.assign(phase, fields)
}

/**
 * The trailers of every commit on `ref`'s first-parent line back to (and including) the commit
 * whose `Replant-Phase` is `plant`: `{ plant, commits: [{ sha, trailers }] }`, oldest first, or
 * `{ plant: null }` when the branch has no plant commit. `trailers` maps a key to its values.
 */
/**
 * `replantHistory` per (worktree, commit): a commit's first-parent history never changes, so a
 * read named by its full sha is kept. One `next` or `done` reads it for the status and again for
 * the loop's trailers; under load each read is two git processes.
 */
const historyBySha = new Map()

export function replantHistory(cwd, ref) {
  const memo = /^[0-9a-f]{40}$/.test(ref) ? `${cwd}\0${ref}` : null
  if (memo && historyBySha.has(memo)) return historyBySha.get(memo)
  const read = readReplantHistory(cwd, ref)
  if (memo) historyBySha.set(memo, read)
  return read
}

function readReplantHistory(cwd, ref) {
  const found = git(cwd, [
    'log',
    '--first-parent',
    '-n',
    '1',
    '--format=%H',
    `--grep=^${TRAILER.phase}: plant$`,
    ref,
  ])
  const plant = found.ok ? found.out.trim() : ''
  if (!plant) return { plant: null, commits: [] }
  const log = git(cwd, [
    'log',
    '--first-parent',
    '--reverse',
    '--format=%H%x1f%(trailers:only,unfold)%x1e',
    ref,
    `^${plant}^`,
  ])
  const commits = []
  for (const record of log.out.split('\x1e')) {
    const [sha, block] = record.trim().split('\x1f')
    if (!sha) continue
    const trailers = {}
    for (const line of (block ?? '').split('\n')) {
      const m = /^([A-Za-z-]+):\s*(.*)$/.exec(line.trim())
      if (!m) continue
      trailers[m[1]] ??= []
      trailers[m[1]].push(m[2].trim())
    }
    commits.push({ sha, trailers })
  }
  return { plant, commits }
}

/**
 * What the branch's history alone says: `{ release, from, base, phases, done }` (`done`: item id →
 * commit), or null when the branch has no plant commit. A phase is done when a commit names it.
 */
export function stateFromHistory(cwd, ref) {
  const { plant, commits } = replantHistory(cwd, ref)
  if (!plant) return null
  const first = commits.find(c => c.sha === plant) ?? commits[0]
  const one = key => first?.trailers[key]?.[0] ?? null
  const phases = {}
  const done = {}
  for (const c of commits) {
    for (const p of c.trailers[TRAILER.phase] ?? []) phases[p] ??= c.sha
    for (const id of c.trailers[TRAILER.item] ?? []) done[id] = c.sha
  }
  return {
    release: { version: one(TRAILER.release), commit: one(TRAILER.releaseCommit) },
    from: one(TRAILER.from),
    base: one(TRAILER.base),
    main: one(TRAILER.main),
    plant,
    phases,
    done,
  }
}

/**
 * `state` brought into line with the branch's history (`stateFromHistory`): a phase or an item a
 * commit names is done with that commit, whatever the file said. `{ state, changed: [what] }`.
 * The history wins because it is the durable record: a file left behind by a killed run can only
 * be behind it.
 */
export function reconcile(state, history, head) {
  const changed = []
  if (!history) return { state, changed }
  for (const phase of state.phases) {
    const sha = history.phases[phase.id]
    if (sha && (phase.state !== 'done' || phase.commit !== sha)) {
      changed.push(`phase ${phase.id} is done in ${sha.slice(0, 12)}`)
      setPhase(state, phase.id, { state: 'done', commit: sha })
    }
  }
  const known = new Map(state.items.map(i => [i.id, i]))
  for (const [id, sha] of Object.entries(history.done)) {
    const item = known.get(id)
    if (!item) {
      state.items.push({ id, kind: 'recorded', paths: [], state: 'done', commit: sha })
      changed.push(`item ${id} is done in ${sha.slice(0, 12)} (known only from its commit)`)
    } else if (item.reopened?.includes(sha)) {
      // Taken back for a follow-up fix (`next --reopen`): that commit no longer closes it.
    } else if (item.state !== 'done' || item.commit !== sha) {
      item.state = 'done'
      item.commit = sha
      changed.push(`item ${id} is done in ${sha.slice(0, 12)}`)
    }
  }
  if (head && state.head !== head) {
    if (state.head) changed.push(`the branch moved from ${state.head.slice(0, 12)}`)
    state.head = head
  }
  return { state, changed }
}

/**
 * Add `items` to `state`, keeping every item it has: a known id keeps its state, reason and
 * commit, and takes the new kind, paths and source. Returns the ids added.
 */
export function mergeItems(state, items) {
  const known = new Map(state.items.map(i => [i.id, i]))
  const added = []
  for (const item of items) {
    const had = known.get(item.id)
    if (had) {
      Object.assign(had, { kind: item.kind, paths: item.paths, source: item.source })
      continue
    }
    const next = { ...item, state: item.state ?? 'todo' }
    state.items.push(next)
    known.set(item.id, next)
    added.push(item.id)
  }
  return added
}

/** `{ todo: n, doing: n, … }` over `items`. */
export function countItems(items) {
  const counts = Object.fromEntries(ITEM_STATES.map(s => [s, 0]))
  for (const i of items) counts[i.state] = (counts[i.state] ?? 0) + 1
  return counts
}
