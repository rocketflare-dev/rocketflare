/**
 * The build map's folder, `.rocketflare/build/` (git-ignored), and the only code that writes it:
 *
 * - `state.json`: the build (destination, rules, decisions, features, tickets, phase, owner). It
 *   is written whole to a temporary file then renamed, under `state.lock`; a lock older than
 *   `LOCK_STALE_MS` is a crashed writer's and is broken
 * - `request.md`: the person's words, appended only (the request at `start`, each `said`)
 * - `reports/T<n>.md`: one per ticket, written by `done`
 *
 * Finishing or stopping moves the folder to `.rocketflare/builds/<date>-<slug>/`. One open build
 * per checkout. Node modules only: the hooks import this on every turn, so it stays light.
 * Tests: `packages/kit-tools/tests/config/map-lib.test.ts`.
 */
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

export const BUILD_DIR = '.rocketflare/build'
export const BUILDS_DIR = '.rocketflare/builds'
export const STATE_FILE = `${BUILD_DIR}/state.json`
export const REQUEST_FILE = `${BUILD_DIR}/request.md`
export const LOCK_FILE = `${BUILD_DIR}/state.lock`
export const STATE_VERSION = 1
export const LOCK_STALE_MS = 60_000

/** Whether a build is open in `root`. */
export const buildOpen = root => existsSync(path.join(root, STATE_FILE))

/** The open build's state, or null when there is none (or it cannot be read). */
export function readState(root) {
  try {
    return JSON.parse(readFileSync(path.join(root, STATE_FILE), 'utf8'))
  } catch {
    return null
  }
}

/** Writes `text` to `file` through a temporary file and a rename, so a reader never sees half. */
export function writeAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  writeFileSync(temp, text)
  renameSync(temp, file)
}

/** Writes the state whole (atomically). Callers hold the lock (`withLock`). */
export function writeState(root, state) {
  writeAtomic(path.join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`)
}

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * Runs `fn` holding `state.lock`. A lock older than `staleMs` is broken; a fresh one is waited on
 * for up to `waitMs`, then the call throws.
 * @template T
 * @param {string} root
 * @param {() => T} fn
 * @param {{ staleMs?: number, waitMs?: number, now?: () => number }} [options]
 * @returns {T}
 */
export function withLock(
  root,
  fn,
  { staleMs = LOCK_STALE_MS, waitMs = 5000, now = Date.now } = {}
) {
  const lock = path.join(root, LOCK_FILE)
  mkdirSync(path.dirname(lock), { recursive: true })
  const deadline = now() + waitMs
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'))
      break
    } catch (error) {
      if (/** @type {any} */ (error).code !== 'EEXIST') throw error
      let age = 0
      try {
        age = now() - statSync(lock).mtimeMs
      } catch {
        continue
      }
      if (age > staleMs) {
        rmSync(lock, { force: true })
        continue
      }
      if (now() > deadline) throw new Error(`${LOCK_FILE} is held by another pnpm map; try again`)
      pause(50)
    }
  }
  try {
    return fn()
  } finally {
    rmSync(lock, { force: true })
  }
}

/**
 * Reads the state under the lock, hands it to `change`, and writes what it returns (nothing is
 * written when it returns null or undefined). Returns `change`'s result.
 */
export function updateState(root, change) {
  return withLock(root, () => {
    const state = readState(root)
    if (!state) throw new Error('no open build')
    const next = change(state)
    if (next) writeState(root, next)
    return next
  })
}

/** Appends the person's words to `request.md`, a marker comment before each later entry. */
export function appendRequest(root, words, { at = new Date().toISOString(), first = false } = {}) {
  const file = path.join(root, REQUEST_FILE)
  mkdirSync(path.dirname(file), { recursive: true })
  const text = words.trim()
  appendFileSync(file, first ? `${text}\n` : `\n<!-- said ${at} -->\n${text}\n`)
}

export function readRequest(root) {
  try {
    return readFileSync(path.join(root, REQUEST_FILE), 'utf8')
  } catch {
    return ''
  }
}

export function writeReport(root, name, text) {
  writeAtomic(path.join(root, BUILD_DIR, 'reports', `${name}.md`), `${text.trim()}\n`)
}

/** A short kebab slug of the destination, for the archive's folder name. */
export function slugOf(text) {
  const slug = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return slug || 'build'
}

/**
 * Moves the open build to `.rocketflare/builds/<date>-<slug>/` (a `-2`, `-3`… suffix when taken).
 * Returns the archive's path, relative to `root`.
 */
export function archiveBuild(root, state, { date = new Date() } = {}) {
  const day = date.toISOString().slice(0, 10)
  const base = `${BUILDS_DIR}/${day}-${slugOf(state?.destination ?? 'build')}`
  let rel = base
  for (let n = 2; existsSync(path.join(root, rel)); n++) rel = `${base}-${n}`
  mkdirSync(path.join(root, BUILDS_DIR), { recursive: true })
  rmSync(path.join(root, LOCK_FILE), { force: true })
  renameSync(path.join(root, BUILD_DIR), path.join(root, rel))
  return rel
}

// ---------------------------------------------------------------- lines the hooks share

/** "5 min ago", "3 h ago", "2 days ago". */
export function ago(iso, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} days ago`
}

/** The open build and how to go on: what `start` refuses with and SessionStart prints. */
export function openBuildLine(state, now = Date.now()) {
  return `Build open: "${state.destination}" (phase ${state.phase}, started ${ago(state.startedAt, now)}). pnpm map next resumes it; pnpm map stop "<reason>" closes it.`
}

/** For each rule, the tests and the not-built reasons the done tickets recorded. */
export function ruleCoverage(state) {
  const tests = new Map(state.rules.map(r => [r.id, []]))
  const reasons = new Map(state.rules.map(r => [r.id, []]))
  for (const t of state.tickets) {
    for (const [id, c] of Object.entries(t.coverage ?? {})) {
      tests.get(id)?.push(...c.tests)
      reasons.get(id)?.push(...c.notBuilt)
    }
  }
  return { tests, reasons }
}

/** A one-line status for the person, from the state alone. */
export function statusLine(state) {
  const open = state.tickets.filter(t => t.status !== 'done').length
  const { tests } = ruleCoverage(state)
  const untested = state.rules.filter(r => !tests.get(r.id).length).length
  const s = n => (n === 1 ? '' : 's')
  return `Build "${state.destination}": phase ${state.phase}, ${open} open ticket${s(open)}, ${untested} rule${s(untested)} without a test.`
}
