/**
 * `pnpm kit:upgrade --held <path> --reason "<one line>" [--resolved [X.Y.Z]]`: the one way to
 * write a held package file's record in `.rocketflare.lock.json` `held` (the guard refuses a hand
 * edit to the lock). An upgrade holds a file whose merge conflicted and records the release it
 * merged from (`base`); the person then resolves it by hand, and says so here:
 *
 * - `--reason` alone: why the app keeps its file as it is; the base stays, so the next upgrade
 *   offers again every change since it.
 * - `--resolved`: the person took the release's lines into the app's file. The base moves to that
 *   release (default: the one the app is on now), so the next upgrade merges from it and offers
 *   only what came after. A file that is now that release's bytes exactly is no longer held: its
 *   record goes.
 *
 * Each record carries `reasonAt`, the release the app was on when its reason was written: an
 * upgrade that holds the file again keeps the reason and says it predates the upgrade.
 *
 * Runs in the app with its installed kit-tools, never handed over to a release; writes only the
 * lock. Uses only `node:` modules and relative paths (`bin/upgrade.mjs` runs from a release tree
 * with no `node_modules`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { compareVersions, VERSION_RE } from './internal/upgrade-lib.mjs'
import {
  formatLock,
  hashBytes,
  LOCK_FILE,
  RELEASE_MANIFEST,
  readLock,
  sealedPackageOf,
  sortedHeld,
} from './release-manifest.mjs'

export const HELD_USAGE =
  'usage: pnpm kit:upgrade --held <path> --reason "<one line>" [--resolved [X.Y.Z]]'

/** The command that writes a held file's record, as the report, the skill and the guard say it. */
export const heldCommand = (rel = '<path>', { resolved = false } = {}) =>
  `pnpm kit:upgrade --held ${rel}${resolved ? ' --resolved' : ''} --reason "<why>"`

/** `{ path, reason, resolved }` (`resolved`: null, true for the app's release, or a version) or `{ error }`. */
export function parseHeldArgs(argv) {
  const out = { path: null, reason: null, resolved: null }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--held') {
      out.path = argv[i + 1] ?? null
      i += 1
    } else if (a === '--reason') {
      out.reason = argv[i + 1] ?? null
      i += 1
    } else if (a.startsWith('--reason=')) out.reason = a.slice('--reason='.length)
    else if (a === '--resolved') {
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) {
        out.resolved = next
        i += 1
      } else out.resolved = true
    } else if (a.startsWith('--resolved=')) out.resolved = a.slice('--resolved='.length)
    else return { error: `unknown argument '${a}'\n${HELD_USAGE}` }
  }
  if (!out.path || out.path.startsWith('--')) return { error: `--held takes a path\n${HELD_USAGE}` }
  if (typeof out.reason !== 'string' || out.reason.trim() === '')
    return {
      error: `--reason "<one line>" is required: what the app keeps and why (a reason written before is not carried: it may describe an earlier release)\n${HELD_USAGE}`,
    }
  if (/[\r\n]/.test(out.reason)) return { error: '--reason is one line' }
  if (typeof out.resolved === 'string' && !VERSION_RE.test(out.resolved))
    return { error: `--resolved takes a release, X.Y.Z: '${out.resolved}'` }
  out.reason = out.reason.trim()
  return out
}

const MARKER = /^(?:<{7}(?: |$)|={7}$|>{7}(?: |$))/m

/**
 * Write the record for `path` in the lock at `root`: `{ exitCode, lines }` (0 written, 1 refused).
 * Nothing is written on a refusal.
 */
export function recordHeld(root, { path: asked, reason, resolved = null }) {
  const refuse = (...lines) => ({ exitCode: 1, lines: lines.map(l => `✖ ${l}`) })
  const read = readLock(root)
  if ('error' in read) return refuse(`${LOCK_FILE}: ${read.message ?? read.error}`)
  const lock = read.lock
  const rel = path.relative(root, path.resolve(root, asked)).split(path.sep).join('/')
  const heldNow = { ...(lock.held ?? {}) }
  const record = heldNow[rel]
  if (!record) {
    const names = Object.keys(heldNow)
    return refuse(
      `${rel} is not held in ${LOCK_FILE}`,
      names.length ? `held: ${names.join(', ')}` : 'no file is held'
    )
  }
  const current = lock.kit?.version ?? null
  if (!current || !VERSION_RE.test(current))
    return refuse(`${LOCK_FILE} names no release this app is on (kit.version)`)
  const abs = path.join(root, rel)
  if (!existsSync(abs))
    return refuse(
      `${rel} is not in the app: a held file the app deleted is settled by an upgrade, not here`
    )
  const bytes = readFileSync(abs)
  const text = bytes.toString('utf8')
  let against = null
  if (resolved !== null) {
    against = resolved === true ? current : resolved
    if (compareVersions(against, record.base) < 0)
      return refuse(
        `${against} is older than its recorded base ${record.base}: a resolution only moves forward`
      )
    if (compareVersions(against, current) > 0)
      return refuse(`${against} is newer than ${current}, the release this app is on`)
    const marker = text.match(MARKER)
    if (marker) {
      const line = text.slice(0, marker.index).split('\n').length
      return refuse(
        `${rel} still has conflict markers (line ${line}): resolve them before recording it as resolved`
      )
    }
  }
  if (against === current && isReleaseFile(root, rel, bytes)) {
    delete heldNow[rel]
    writeLock(root, lock, heldNow)
    return {
      exitCode: 0,
      lines: [
        `✔ ${rel} is release ${current}'s file exactly: it is no longer held, and its record goes`,
      ],
    }
  }
  heldNow[rel] = { ...record, base: against ?? record.base, reason, reasonAt: current }
  writeLock(root, lock, heldNow)
  return {
    exitCode: 0,
    lines: [
      against
        ? `✔ ${rel}: resolved against ${against}; the next upgrade merges it from ${against}`
        : `✔ ${rel}: reason written; still merged from ${record.base} at the next upgrade (${heldCommand(rel, { resolved: true })} once the release's lines are in)`,
      `  ${LOCK_FILE} changed: commit it with the file`,
    ],
  }
}

/** The app's file is the release's (the app's `release.json` is the release it is on). */
function isReleaseFile(root, rel, bytes) {
  const piece = sealedPackageOf(rel)
  if (!piece) return false
  try {
    const manifest = JSON.parse(readFileSync(path.join(root, RELEASE_MANIFEST), 'utf8'))
    const files = manifest.packages?.[piece.id]?.files ?? {}
    return files[piece.file] === hashBytes(bytes)
  } catch {
    return false
  }
}

function writeLock(root, lock, held) {
  const next = { ...lock }
  if (Object.keys(held).length === 0) delete next.held
  else next.held = sortedHeld(held)
  writeFileSync(path.join(root, LOCK_FILE), formatLock(next))
}
