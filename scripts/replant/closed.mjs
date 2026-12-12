/**
 * The item loop's closes that change no file: recorded, never an empty commit.
 *
 * An item closed with nothing to change (`done --nothing`, an obsolete close that deletes nothing,
 * a rule's close at `next`, a test copy the tests step found mechanical, a `done --made-in` whose
 * change an earlier commit holds) is a record in `.upgrade/replant-<version>/closed.json`, beside
 * the state. A real replant closed hundreds of items that way, and each was an empty commit of
 * its own; the branch read as noise.
 *
 * **Never lost.** The file holds only the records no commit carries yet. The next commit the loop
 * makes (a `done` that changes files, a set-aside, `finish`'s report) takes them all: each as
 * `Replant-Item: <id>` and `Replant-Closed: <record as JSON>`, with a line each in the body, and
 * the file is emptied. So the branch stays the durable record, and a record waits at most until
 * the next close that changes something. `status`, `next`, `done`, `refresh` and `finish` read
 * the file's records after the branch's history (`pendingCommit`): an item it names is done.
 *
 * Why not commit the file itself: `.upgrade/` is ignored (it holds the workbench's paths and the
 * run's logs), a tracked file there would reach the app's `main` at the hand-over, and every step
 * that refuses a dirty tree would need to forget it. Trailers have none of those costs.
 *
 * A record: `{ id, note, rung?, nothing?, testsFailing?, madeIn?, auto?, files?, with? }`.
 * `files`: how many files the commit carrying it changed for it (a batch's acting decisions);
 * absent, it changed none there. `madeIn`: the commit that holds its change. `with`: the decision
 * it was closed with (an `--also` item). Kit repository only.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { TRAILER } from './common.mjs'

/** The trailer that carries a record, its value the record as one line of JSON. */
export const CLOSED_TRAILER = 'Replant-Closed'
export const CLOSED_FORMAT = 1

/** `<worktree>/.upgrade/replant-<version>/closed.json`. */
export const closedPathOf = (wt, version) =>
  path.join(wt, '.upgrade', `replant-${version}`, 'closed.json')

/** The records no commit carries yet, oldest first (empty when there is no file). */
export function readClosed(wt, version) {
  const file = closedPathOf(wt, version)
  if (!existsSync(file)) return []
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(data?.records) ? data.records.filter(r => typeof r?.id === 'string') : []
  } catch {
    return []
  }
}

function writeClosed(wt, version, records) {
  const file = closedPathOf(wt, version)
  if (records.length === 0) {
    rmSync(file, { force: true })
    return
  }
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify({ format: CLOSED_FORMAT, records }, null, 2)}\n`)
  renameSync(tmp, file)
}

/** Add `records` (a record for an id already there replaces it). */
export function addClosed(wt, version, records) {
  const ids = new Set(records.map(r => r.id))
  writeClosed(wt, version, [...readClosed(wt, version).filter(r => !ids.has(r.id)), ...records])
}

/** Take the records of `ids` out (an item reopened before a commit carried its record). */
export function dropClosed(wt, version, ids) {
  const gone = new Set(ids)
  const kept = readClosed(wt, version)
  if (kept.some(r => gone.has(r.id)))
    writeClosed(
      wt,
      version,
      kept.filter(r => !gone.has(r.id))
    )
}

/** Empty the file: a commit carries every record now. */
export function clearClosed(wt, version) {
  writeClosed(wt, version, [])
}

/** A record with only its set fields, as the trailer and the file hold it. */
export function closedRecord(fields) {
  const out = { id: fields.id, note: String(fields.note ?? '').trim() }
  for (const k of ['rung', 'testsFailing', 'madeIn', 'auto', 'with']) {
    if (fields[k]) out[k] = fields[k]
  }
  if (fields.nothing) out.nothing = true
  if (fields.files) out.files = fields.files
  return out
}

/** The trailer lines of `records`: `Replant-Item` and `Replant-Closed` for each. */
export function closedTrailers(records) {
  return records.flatMap(r => [
    `${TRAILER.item}: ${r.id}`,
    `${CLOSED_TRAILER}: ${JSON.stringify(closedRecord(r))}`,
  ])
}

/** A record's line for a commit body or a printout. */
export function closedLine(r) {
  const how = [
    r.auto ? `by rule ${r.auto}` : null,
    r.rung ? `rung ${r.rung}` : null,
    r.madeIn ? `made in ${r.madeIn.slice(0, 12)}` : null,
    r.files ? `${r.files} file(s)` : 'nothing changed',
  ].filter(Boolean)
  return `- ${r.id} (${how.join(', ')}): ${r.note}`
}

/**
 * The `Replant-Closed` records of one commit, by id. A value that is not a record (a hand-made
 * trailer) is skipped.
 */
export function closedOf(trailers) {
  const out = {}
  for (const v of trailers?.[CLOSED_TRAILER] ?? []) {
    try {
      const r = JSON.parse(v)
      if (typeof r?.id === 'string') out[r.id] = r
    } catch {}
  }
  return out
}

/**
 * The records no commit carries yet, as one commit with no sha, to read after the branch's own
 * (`replantHistory`'s shape): null when there are none.
 */
export function pendingCommit(records) {
  if (!records.length) return null
  const trailers = {}
  for (const line of closedTrailers(records)) {
    const at = line.indexOf(': ')
    const key = line.slice(0, at)
    trailers[key] ??= []
    trailers[key].push(line.slice(at + 2))
  }
  return { sha: null, pending: true, subject: '', trailers }
}

/**
 * `message` (a commit message whose last paragraph is its trailers, or none) with `records`
 * added: a line each at the end of the body, their trailers before the message's own, so a
 * commit that closes one of them again wins.
 */
export function foldClosed(message, records) {
  if (!records.length) return message
  const text = message.replace(/\n+$/, '')
  const at = text.lastIndexOf('\n\n')
  const last = at === -1 ? '' : text.slice(at + 2)
  const isTrailers = last !== '' && last.split('\n').every(l => /^[A-Za-z-]+: /.test(l))
  const head = isTrailers ? text.slice(0, at) : text
  const own = isTrailers ? last.split('\n') : []
  return [
    head,
    '',
    `Closed with no change of their own, recorded with this commit (${records.length}):`,
    ...records.map(closedLine),
    '',
    ...closedTrailers(records),
    ...own,
    '',
  ].join('\n')
}

/**
 * Commit `message` carrying every record the file holds, then empty the file: `commit(message)`
 * makes the commit (and throws when it fails, leaving the file as it was). Returns its answer.
 */
export function commitCarrying(wt, version, message, commit) {
  const records = readClosed(wt, version)
  const out = commit(foldClosed(message, records))
  if (records.length) clearClosed(wt, version)
  return out
}

/**
 * Apply the file's records to `state`'s items: each named item is done, with no commit yet.
 * The ids changed, for a note.
 */
export function applyClosed(state, records) {
  const changed = []
  for (const r of records) {
    let item = state.items.find(i => i.id === r.id)
    if (!item) {
      item = { id: r.id, kind: 'recorded', paths: [], state: 'todo' }
      state.items.push(item)
    }
    const before = JSON.stringify(item)
    Object.assign(item, {
      state: 'done',
      note: r.note,
      ...(r.rung ? { rung: r.rung } : {}),
      ...(r.auto ? { auto: r.auto } : {}),
      ...(r.madeIn ? { madeIn: r.madeIn } : {}),
    })
    if (r.testsFailing) item.testsFailing = r.testsFailing
    else delete item.testsFailing
    delete item.commit
    delete item.reason
    if (JSON.stringify(item) !== before) changed.push(r.id)
  }
  return changed
}
