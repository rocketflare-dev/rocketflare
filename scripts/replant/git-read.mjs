/**
 * The replant's reads of a git repository: a tree at a ref, blobs by id, the kit's own rename map
 * between two refs, a working tree's status. Read-only by construction: every call is one of
 * `ls-tree`, `cat-file`, `diff`, `rev-parse`, `status`, `archive` or `remote`, and every call runs
 * with `GIT_OPTIONAL_LOCKS=0`, so not even `git status` refreshes the index of the repository it
 * reads. Nothing here checks anything out or writes inside the repository.
 *
 * Kit repository only (`kitOnly`): the replant runs from a kit checkout against a copy's path.
 */
import { spawnSync } from 'node:child_process'

const BUFFER = 512 * 1024 * 1024
const ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }

/** `git -C <dir> <args>`: stdout (a string, or a Buffer with `{ raw: true }`), or throws. */
export function git(dir, args, { input, raw = false } = {}) {
  const r = spawnSync('git', ['-C', dir, ...args], {
    input,
    env: ENV,
    maxBuffer: BUFFER,
    encoding: raw ? 'buffer' : 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (r.error) throw r.error
  if (r.status !== 0) {
    const err = Buffer.isBuffer(r.stderr) ? r.stderr.toString('utf8') : r.stderr
    throw new Error(`git ${args.join(' ')} failed in ${dir}: ${String(err).trim()}`)
  }
  return r.stdout
}

/** `git -C <dir> <args>` that may fail: `{ ok, out }`. */
export function tryGit(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], {
    env: ENV,
    maxBuffer: BUFFER,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { ok: !r.error && r.status === 0, out: r.stdout ?? '' }
}

/** The commit `ref` names in `dir`, or null when it names none there. */
export function commitOf(dir, ref) {
  const r = tryGit(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  return r.ok ? r.out.trim() : null
}

/**
 * Every file at `ref`: path → `{ mode, oid }`. Submodules are left out (a copy has none; a commit
 * entry has no blob to compare).
 */
export function lsTree(dir, ref) {
  const out = git(dir, ['ls-tree', '-r', '-z', '--full-tree', ref], { raw: true })
  const files = new Map()
  let start = 0
  for (let i = 0; i < out.length; i += 1) {
    if (out[i] !== 0) continue
    const line = out.subarray(start, i).toString('utf8')
    start = i + 1
    const tab = line.indexOf('\t')
    const [mode, type, oid] = line.slice(0, tab).split(' ')
    if (type !== 'blob') continue
    files.set(line.slice(tab + 1), { mode, oid })
  }
  return files
}

/** Blobs by id, in one `cat-file --batch`: oid → Buffer. An id git does not have is left out. */
export function readBlobs(dir, oids) {
  const unique = [...new Set(oids)]
  const blobs = new Map()
  if (unique.length === 0) return blobs
  const out = git(dir, ['cat-file', '--batch'], {
    input: Buffer.from(`${unique.join('\n')}\n`),
    raw: true,
  })
  let pos = 0
  for (const oid of unique) {
    const nl = out.indexOf(10, pos)
    const header = out.subarray(pos, nl).toString('utf8')
    pos = nl + 1
    const [, type, size] = header.split(' ')
    if (type === 'missing' || size === undefined) continue
    if (type === 'blob') blobs.set(oid, out.subarray(pos, pos + Number(size)))
    pos += Number(size) + 1
  }
  return blobs
}

/**
 * The kit's own moves from `from` to `to`, with git's rename detection at `threshold` per cent and
 * no rename limit: `{ renamed: Map<old, { to, score }>, deleted: Set<old>, added: Set<new>,
 * changes: Map<old, { added, removed, binary }> }`. `changes` holds the line counts of every
 * modified or renamed file (a file absent from it is unchanged, or deleted).
 */
export function renameMap(dir, from, to, { threshold = 40 } = {}) {
  const flags = [`-M${threshold}%`, '-l0', '--no-ext-diff', '--no-textconv', '-z']
  const status = git(dir, ['diff', ...flags, '--name-status', from, to]).split('\0')
  const renamed = new Map()
  const deleted = new Set()
  const added = new Set()
  for (let i = 0; i < status.length; i += 1) {
    const s = status[i]
    if (!s) continue
    if (s.startsWith('R') || s.startsWith('C')) {
      if (s.startsWith('R'))
        renamed.set(status[i + 1], { to: status[i + 2], score: Number(s.slice(1)) })
      i += 2
    } else {
      if (s === 'D') deleted.add(status[i + 1])
      else if (s === 'A') added.add(status[i + 1])
      i += 1
    }
  }
  const numstat = git(dir, ['diff', ...flags, '--numstat', from, to]).split('\0')
  const changes = new Map()
  for (let i = 0; i < numstat.length; i += 1) {
    const s = numstat[i]
    if (!s) continue
    const [a, r, path] = s.split('\t')
    const binary = a === '-'
    const counts = { added: binary ? 0 : Number(a), removed: binary ? 0 : Number(r), binary }
    if (path === '') {
      // A rename: `added\tremoved\t` then the old and the new path as fields of their own.
      changes.set(numstat[i + 1], counts)
      i += 2
    } else changes.set(path, counts)
  }
  return { renamed, deleted, added, changes }
}

/** Line counts between two blobs (`git diff --numstat <a> <b>`): `{ added, removed, binary }`. */
export function blobDiffCounts(dir, a, b) {
  if (a === b) return { added: 0, removed: 0, binary: false }
  const line = git(dir, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', a, b]).trim()
  const [x, y] = line.split('\t')
  if (x === '-' || x === undefined) return { added: 0, removed: 0, binary: x === '-' }
  return { added: Number(x), removed: Number(y), binary: false }
}

/**
 * The working tree of `dir` against its HEAD, without writing anything (no index refresh):
 * `{ head, branch, changed: string[], untracked: string[], unmerged: string[] }`.
 */
export function workingStatus(dir) {
  const head = commitOf(dir, 'HEAD')
  const branch = tryGit(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']).out.trim() || null
  const fields = git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0')
  const changed = []
  const untracked = []
  const unmerged = []
  for (let i = 0; i < fields.length; i += 1) {
    const f = fields[i]
    if (!f) continue
    const xy = f.slice(0, 2)
    const rel = f.slice(3)
    if (xy === '??') untracked.push(rel)
    else if (/U|AA|DD/.test(xy)) unmerged.push(rel)
    else changed.push(rel)
    // A rename or copy is followed by its source path as a field of its own.
    if (xy[0] === 'R' || xy[0] === 'C') i += 1
  }
  return { head, branch, changed, untracked, unmerged }
}

/** The release tags `X.Y.Z` of `dir`, oldest first. */
export function releaseTags(dir) {
  return tryGit(dir, ['tag', '--list'])
    .out.split('\n')
    .filter(t => /^\d+\.\d+\.\d+$/.test(t))
    .sort(compareVersions)
}

/** -1, 0 or 1 for two `X.Y.Z` versions. */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1
  }
  return 0
}

/** `<ref>:<path>` specs in one `cat-file --batch`: spec → Buffer; an absent path is left out. */
export function readSpecs(dir, specs) {
  const out = new Map()
  if (specs.length === 0) return out
  const buf = git(dir, ['cat-file', '--batch'], {
    input: Buffer.from(`${specs.join('\n')}\n`),
    raw: true,
  })
  let pos = 0
  for (const spec of specs) {
    const nl = buf.indexOf(10, pos)
    const header = buf.subarray(pos, nl).toString('utf8')
    pos = nl + 1
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header)
    if (!m) continue
    if (m[1] === 'blob') out.set(spec, buf.subarray(pos, pos + Number(m[2])))
    pos += Number(m[2]) + 1
  }
  return out
}

/**
 * The paths a closed decision took away: every path a commit naming an item (`Replant-Item:`)
 * deleted on the replant branch, a move counted as its old path's deletion. A step that writes from a
 * snapshot taken before the loop (the rewriter's copy at 0.x, the guidance and tests steps' plans)
 * never writes one of them back while it is not in the worktree: that would undo the decision.
 */
export function pathsDecisionsRemoved(worktree) {
  const r = tryGit(worktree, [
    'log',
    '--no-renames',
    '--diff-filter=D',
    '--name-only',
    `--format=%x01%(trailers:key=Replant-Item,valueonly,separator=%x2C)`,
    'HEAD',
  ])
  const out = new Set()
  if (!r.ok) return out
  for (const block of r.out.split('\x01')) {
    const [head, ...paths] = block.split('\n')
    if (!head.trim()) continue
    for (const p of paths) if (p.trim()) out.add(p.trim())
  }
  return out
}
