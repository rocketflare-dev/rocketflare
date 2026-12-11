/**
 * The one rule for taking a release's package files into an app that may have edited them, shared
 * by `pnpm kit:upgrade` (the kit's packages) and `pnpm plugin upgrade` (a plugin package). Per file:
 *
 * - the release did not change it, and the app holds nothing back: nothing to do;
 * - the app's file is the base release's (untouched): the target's file is written;
 * - the app's file is already the target's: nothing to write;
 * - otherwise a three-way merge (`git merge-file`: base, the app's, the target's). A clean result
 *   is written. A conflict keeps the app's file as it is, and the file is HELD: recorded in the
 *   lock's `held` with the release it was merged from, and the merge with its conflict markers and
 *   the kit's diff are written beside the report (`diffs/packages/<path>.conflict|.diff`).
 *
 * A held file merges from its RECORDED base at every later upgrade, so every change it missed is
 * offered again, and its record goes when it takes a release cleanly. New and removed files follow
 * the scaffold's rule: a new file where the app has its own is kept (the release's beside the
 * report), a removed file the app changed is kept, one the app deleted stays deleted.
 *
 * Nothing here writes into the app: the caller turns `writes` into its plan.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createFilePatch, isBinary } from './unified-diff.mjs'

const latin1 = buf => Buffer.from(buf).toString('latin1')
const sameBytes = (a, b) => a != null && b != null && Buffer.compare(a, b) === 0

/**
 * Where the conflict and diff of a package file are written, under the report's folder: the file's
 * path follows, so they land under `diffs/packages/<id>/`.
 */
export const PACKAGE_DIFFS = 'diffs'

/** Files whose top-level declarations are counted after a merge (`duplicatedDeclarations`). */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|mts|cts)$/
const DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/
const CONFLICT_OPEN = /^<{7}(?: |$)/
const CONFLICT_CLOSE = /^>{7}(?: |$)/

/** How often each name is declared at a line's start, outside conflict markers. */
function declarationCounts(text) {
  const counts = new Map()
  let inConflict = false
  for (const line of text.split('\n')) {
    if (CONFLICT_OPEN.test(line)) inConflict = true
    else if (CONFLICT_CLOSE.test(line)) inConflict = false
    else if (!inConflict) {
      const m = line.match(DECLARATION)
      if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1)
    }
  }
  return counts
}

/**
 * The names a three-way merge declares (a function, class, const… at a line's start, outside
 * any conflict markers) more often than both the app's file and the release's do: `git merge-file`
 * can place one side's copy of a block beside the other's when the two moved it, and such a
 * duplicate sits outside the markers, where nobody looks. A code file only.
 */
export function duplicatedDeclarations(rel, merged, mine, theirs) {
  if (!CODE_FILE.test(rel)) return []
  const after = declarationCounts(latin1(merged))
  const a = declarationCounts(latin1(mine))
  const b = declarationCounts(latin1(theirs))
  const out = []
  for (const [name, count] of after) {
    if (count > Math.max(a.get(name) ?? 0, b.get(name) ?? 0)) out.push({ name, count })
  }
  return out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
}

/**
 * A three-way merge of one file: `{ state: 'same' }` when the app already holds the result,
 * `{ state: 'clean', bytes }`, `{ state: 'conflict', bytes }` (with conflict markers), or
 * `{ state: 'binary' }` when one side is not text (or git cannot run). The three inputs are written
 * under `dir` (scratch space under `.upgrade/`), never in the tree.
 *
 * @param {string} dir
 * @param {{ base: Buffer, ours: Buffer, theirs: Buffer, labels?: [string, string, string] }} input
 */
export function mergeFile(dir, { base, ours, theirs, labels = ['this app', 'base', 'release'] }) {
  const bufs = [base, ours, theirs].map(b => Buffer.from(b))
  if (bufs.some(b => isBinary(b))) return { state: 'binary' }
  mkdirSync(dir, { recursive: true })
  const [basePath, oursPath, theirsPath] = ['base', 'ours', 'theirs'].map(n => path.join(dir, n))
  writeFileSync(basePath, bufs[0])
  writeFileSync(oursPath, bufs[1])
  writeFileSync(theirsPath, bufs[2])
  const r = spawnSync(
    'git',
    [
      'merge-file',
      '-p',
      '-L',
      labels[0],
      '-L',
      labels[1],
      '-L',
      labels[2],
      oursPath,
      basePath,
      theirsPath,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }
  )
  rmSync(dir, { recursive: true, force: true })
  // The exit status is the number of conflicts (at most 127); a negative one (255) is an error.
  if (r.error || r.status === null || r.status > 127) return { state: 'binary' }
  if (r.status > 0) return { state: 'conflict', bytes: r.stdout }
  return r.stdout.equals(bufs[1]) ? { state: 'same' } : { state: 'clean', bytes: r.stdout }
}

/**
 * Decide every file of one package. `files` is every package-relative path to consider (the base's,
 * the target's and the held ones); `base` and `target` read a release's file (`{ kind, bytes }` or
 * null, or `{ unknown: true }` when the base's bytes cannot be read) and say its hash (null when
 * it does not ship it); `app(file)` reads the app's (null when missing). `held` is the lock's records of this package's held files (by repository path),
 * `heldBase(version, rel)` reads the file at a recorded base release (`{ entry }`, entry null when
 * that release had none, or `{ error }`).
 *
 * Returns `{ writes: [{ path, entry }], deletes: [path], merged, conflicts, held, deletedByApp,
 * keptRemovedByKit, appFileThere, heldBaseMissing, diffs }`; `held` is the package's records as the
 * upgrade leaves them (every other file's record gone). A held file whose recorded base cannot be
 * read is not merged at all: the app's file stays, its record keeps its old base, and it is listed
 * in `heldBaseMissing` (`{ path, base, error }`) so the person can supply that release.
 *
 * @param {{
 *   prefix: string,
 *   files: string[],
 *   base: { version: string, hash(file: string): string|null, read(file: string): any },
 *   target: { version: string, hash(file: string): string|null, read(file: string): any },
 *   app: (file: string) => any,
 *   held?: Record<string, { base: string, reason?: string }>,
 *   heldBase?: (version: string, rel: string) => { entry: any } | { error: string },
 *   scratch: string,
 * }} input
 */
export function decidePackageFiles(input) {
  const { prefix, base, target, app, scratch } = input
  const heldIn = input.held ?? {}
  const out = {
    writes: [],
    deletes: [],
    merged: [],
    conflicts: [],
    held: {},
    deletedByApp: [],
    keptRemovedByKit: [],
    appFileThere: [],
    heldBaseMissing: [],
    notes: [],
    diffs: [],
  }
  for (const file of [...new Set(input.files)].sort()) {
    const rel = `${prefix}${file}`
    const record = heldIn[rel] ?? null
    const baseHash = base.hash(file)
    const targetHash = target.hash(file)
    if (!record && baseHash === targetHash) continue
    // The base the app's file is merged from: the release it was held at, else the base release.
    let fromVersion = base.version
    let before = base.read(file)
    const after = target.read(file)
    const mine = app(file)
    if (record && record.base !== base.version) {
      const got = input.heldBase ? input.heldBase(record.base, rel) : { error: 'not readable' }
      if ('error' in got) {
        // Merging from a later base would drop every change between the two for good, and a
        // conflict would move the record forward past them. The app's file stays as it is, its
        // record at its old base, until that release can be read.
        if (mine && after && mine.kind !== 'directory' && sameBytes(mine.bytes, after.bytes))
          continue
        out.held[rel] = record
        out.heldBaseMissing.push({ path: rel, base: record.base, error: got.error })
        continue
      }
      fromVersion = record.base
      before = got.entry
    }
    const unknownBase = before?.unknown === true
    if (unknownBase) before = null
    const kitDiffPath = `${PACKAGE_DIFFS}/${rel}.diff`
    const kitDiff = () => {
      out.diffs.push({
        path: kitDiffPath,
        text: createFilePatch(
          rel,
          before ? latin1(before.bytes) : null,
          after ? latin1(after.bytes) : null
        ),
      })
      return kitDiffPath
    }
    const hold = (why, conflictBytes = null) => {
      const conflictPath = conflictBytes ? `${PACKAGE_DIFFS}/${rel}.conflict` : null
      if (conflictBytes) out.diffs.push({ path: conflictPath, bytes: conflictBytes })
      // A reason carried into a new hold was written for an earlier release: `reasonAt` says
      // which. A record from before reasonAt existed keeps none: when it was written is unknown,
      // and the report says only that it predates this upgrade.
      const reason = record?.reason ?? ''
      const reasonAt = reason ? record?.reasonAt : undefined
      out.held[rel] = { base: fromVersion, reason, ...(reasonAt ? { reasonAt } : {}) }
      out.conflicts.push({
        path: rel,
        base: fromVersion,
        why,
        conflict: conflictPath,
        diff: kitDiff(),
        ...(record ? { heldSince: record.base } : {}),
        ...(reason ? { reason } : {}),
        ...(reasonAt ? { reasonAt } : {}),
      })
    }
    if (unknownBase) {
      // The release the app's file came from cannot be read: nothing to merge from.
      if (mine && after && mine.kind !== 'directory' && sameBytes(mine.bytes, after.bytes)) continue
      if (!mine && !after) continue
      hold('the release it came from cannot be read, so it was not merged')
      continue
    }
    if (!after) {
      // The release no longer ships it.
      if (!mine || mine.kind === 'directory') continue
      if (!before || (sameBytes(mine.bytes, before.bytes) && mine.kind === before.kind)) {
        if (before) out.deletes.push(rel)
        continue
      }
      out.keptRemovedByKit.push({ path: rel, diff: kitDiff() })
      continue
    }
    if (!mine) {
      if (!before) out.writes.push({ path: rel, entry: after })
      else out.deletedByApp.push({ path: rel, diff: kitDiff() })
      continue
    }
    if (mine.kind === 'directory') {
      hold('a folder in the app where the release has a file')
      continue
    }
    if (sameBytes(mine.bytes, after.bytes)) {
      // Already the release's file (an exec bit aside): nothing to merge, and nothing held.
      if (mine.kind !== after.kind && before && mine.kind === before.kind) {
        out.writes.push({ path: rel, entry: after })
      }
      continue
    }
    if (before && sameBytes(mine.bytes, before.bytes) && mine.kind === before.kind) {
      out.writes.push({ path: rel, entry: after })
      continue
    }
    if (!before) {
      // New in the release, and the app has a file of its own there.
      const keep = `${PACKAGE_DIFFS}/${rel}.new`
      out.diffs.push({ path: keep, bytes: after.bytes })
      out.appFileThere.push({ path: rel, kit: keep })
      continue
    }
    if (mine.kind === 'symlink' || after.kind === 'symlink' || before.kind === 'symlink') {
      hold('a symbolic link on one side: not merged')
      continue
    }
    const merged = mergeFile(path.join(scratch, rel), {
      base: before.bytes,
      ours: mine.bytes,
      theirs: after.bytes,
      labels: ['this app', `release ${fromVersion}`, `release ${target.version}`],
    })
    if (merged.state === 'same') continue
    const twice =
      merged.state === 'clean' || merged.state === 'conflict'
        ? duplicatedDeclarations(rel, merged.bytes, mine.bytes, after.bytes)
        : []
    const duplicates = twice.length
      ? `the merge declares ${twice.map(d => `${d.name} ${d.count} times`).join(', ')} outside any conflict marker, more than either side (a block placed twice)`
      : null
    if (merged.state === 'clean' && duplicates) {
      hold(duplicates, merged.bytes)
      continue
    }
    if (merged.state === 'clean') {
      // The app's exec bit stands where it changed it; else the release's.
      const kind = mine.kind !== before.kind ? mine.kind : after.kind
      out.writes.push({ path: rel, entry: { kind, bytes: merged.bytes } })
      out.merged.push({ path: rel, base: fromVersion })
      continue
    }
    if (merged.state === 'binary') {
      hold('not text: not merged')
      continue
    }
    hold(
      duplicates ? `both changed the same lines; ${duplicates}` : 'both changed the same lines',
      merged.bytes
    )
  }
  return out
}
