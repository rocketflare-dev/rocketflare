/**
 * A kit release as the upgrader reads it: fetched from the kit's repository into the git-ignored
 * mirror, written out file by file with every path checked, and verified against its own release
 * manifest before anything in it is used.
 *
 * **The mirror layout** (fixed in 1.0.0: an older release's upgrader reads it):
 *
 *     .upgrade/kit.git/                a bare, blobless mirror of `.rocketflare.json` `kit.repo`
 *     .upgrade/<version>/tree/         the release's tree at its tag, as git stores it
 *     .upgrade/<version>/report.md     the upgrade's report, and `report.json` beside it
 *     .upgrade/<version>/diffs/        the kit's own changes the report points at
 *     .upgrade/<version>/stage/        scratch space for the formatter
 *     .upgrade/<version>/state.json    where an `--apply` run got to
 *
 * Two additions since, each used only where the fixed layout cannot serve:
 *
 *     .upgrade/kit-repo-<hash>.git/    the mirror of a `--repo` given for one run (a local release,
 *                                      a fork): never `kit.git`, whose remote is `kit.repo`
 *     .upgrade/<version>-<commit>/tree/  the base's tree when the target is the same version cut
 *                                      again at another commit (before 1.0.0 shipped): the target
 *                                      keeps `.upgrade/<version>/`, so a report is where it was
 *
 * **What authenticates a release.** A release is a tag `X.Y.Z` of the repository `kit.repo` names,
 * fetched over that URL's transport (https to GitHub for the kit). The tree is then checked
 * against its own `packages/kit-tools/release.json`: every file of every kit package present,
 * none extra, each hashing as listed, each package's digest recomputed, and the manifest naming
 * the version of the tag. That proves the download is whole and self-consistent; it does not prove
 * who made it. Kit tags are not signed, so a repository or a tag rewritten upstream would pass if
 * it were self-consistent. The commit the tag pointed at is recorded in `.rocketflare.json` and in
 * the report, where a person can compare it with the published release. The release the app is on
 * (the base) is held to more: its manifest's bytes must hash as the app's lock recorded.
 *
 * **Paths.** Every path in a fetched tree is checked before it is written: a plain relative path
 * (no `..`, no empty or `.` segment, no backslash or NUL, not absolute), no `.git` segment, no
 * symlink on the way to it. A submodule entry is refused. A symbolic link in the release is written
 * as a link, with its target text kept as git stores it, and only read as text afterwards.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureMirror } from '../repository/git-lib.mjs'
import { repoPathProblem, writePathProblem } from '../repository/repo-paths.mjs'
import { compareVersions, VERSION_RE } from './internal/upgrade-lib.mjs'
import {
  byteOrder,
  hashBytes,
  hashPath,
  ownManifestOf,
  PACKAGES_DIR,
  packageDigest,
  RELEASE_MANIFEST,
  readReleaseManifest,
  sealedPackageOf,
} from './release-manifest.mjs'

/** The folder every upgrade artifact lives under; the kit's `.gitignore` ignores it. */
export const UPGRADE_DIR = '.upgrade'
/** The kit's mirror, relative to the app's root. */
export const KIT_MIRROR = `${UPGRADE_DIR}/kit.git`
/** The first release the 1.x upgrader takes: an app below it replants. */
export const FIRST_UPGRADABLE = '1.0.0'

/** The mirror of a `--repo` given for one run, relative to the app's root: one per repository. */
export const repoMirrorOf = repo =>
  `${UPGRADE_DIR}/kit-repo-${createHash('sha256').update(repo).digest('hex').slice(0, 12)}.git`

/** `.upgrade/<version>-<commit>/tree`: the base's tree when the target is its version cut again. */
export const recutTreeDirOf = (root, version, commit) =>
  path.join(root, UPGRADE_DIR, `${version}-${commit.slice(0, 12)}`, 'tree')

/** `.upgrade/<version>` under `root`. */
export const workDirOf = (root, version) => path.join(root, UPGRADE_DIR, version)
/** `.upgrade/<version>/tree` under `root`: the release's files. */
export const treeDirOf = (root, version) => path.join(workDirOf(root, version), 'tree')

/** A file of the fetched release `version`, relative to the app's root: what a report points at. */
export const fetchedPath = (version, rel) => `${UPGRADE_DIR}/${version}/tree/${rel}`

/** The release tags among `tags` (`X.Y.Z`, nothing else), oldest first. */
export function releaseVersions(tags) {
  return tags.filter(t => VERSION_RE.test(t)).sort(compareVersions)
}

/**
 * The kit's mirror under `root`, fetched from `repo` (`fetch: false` uses it as it is). Throws
 * when the repository cannot be reached and there is no mirror yet. `dir` is `KIT_MIRROR` unless
 * the run was given a `--repo` (`repoMirrorOf`).
 */
export function openKitMirror(
  root,
  repo,
  { fetch = true, quiet = true, warn = () => {}, dir = KIT_MIRROR } = {}
) {
  return ensureMirror(repo, path.join(root, dir), { fetch, quiet, cwd: root, warn })
}

/** The release tags a mirror holds, oldest first. */
export function mirrorVersions(mirror) {
  const out = mirror.quiet(['tag', '--list']).out
  return releaseVersions(out.split('\n').filter(Boolean))
}

/** The commit a release tag names, or null when the mirror has no such tag. */
export function tagCommit(mirror, version) {
  const r = mirror.quiet(['rev-parse', '--verify', '--quiet', `refs/tags/${version}^{commit}`])
  return r.ok ? r.out.trim() : null
}

const MODES = Object.freeze({ 100644: 'file', 100755: 'exec', 120000: 'symlink' })

/**
 * Every entry of the tree at `ref` in the git repository `gitDir` (a bare mirror or a work tree):
 * `{ entries: [{ path, kind: 'file'|'exec'|'symlink', oid }] }`, or `{ problems }` naming every
 * path that may not be written (escaping, under `.git`, a submodule, an unknown mode). `prefix`
 * (a folder of the repository, a plugin's in a plugin repository) lists only what is under it,
 * paths still repository-relative.
 */
export function listTree(gitDir, ref, { prefix = '' } = {}) {
  const scope = prefix.replace(/^\/+|\/+$/g, '')
  const args = ['ls-tree', '-r', '-z', '--full-tree', ref, ...(scope ? ['--', `${scope}/`] : [])]
  const out = execFileSync('git', args, {
    cwd: gitDir,
    encoding: 'buffer',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const entries = []
  const problems = []
  let start = 0
  for (let i = 0; i < out.length; i += 1) {
    if (out[i] !== 0) continue
    const line = out.subarray(start, i).toString('utf8')
    start = i + 1
    const tab = line.indexOf('\t')
    const [mode, type, oid] = line.slice(0, tab).split(' ')
    const rel = line.slice(tab + 1)
    const problem = repoPathProblem(rel)
    if (problem) {
      problems.push(`${JSON.stringify(rel)} ${problem}`)
      continue
    }
    if (type === 'commit') {
      problems.push(`${rel} is a submodule, which a release cannot carry`)
      continue
    }
    const kind = MODES[mode]
    if (type !== 'blob' || !kind) {
      problems.push(`${rel} has git mode ${mode}, which a release cannot carry`)
      continue
    }
    entries.push({ path: rel, kind, oid })
  }
  return problems.length > 0 ? { problems } : { entries }
}

/**
 * Fetch, in one request, the blobs among `oids` a blobless mirror does not hold yet. Best effort:
 * `cat-file` fetches anything still missing on its own, one object at a time.
 */
function fetchMissingBlobs(gitDir, oids) {
  const listed = spawnSync(
    'git',
    ['rev-list', '--objects', '--missing=print', '--no-walk', '--stdin'],
    {
      cwd: gitDir,
      input: `${oids.join('\n')}\n`,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    }
  )
  const missing = (listed.stdout ?? '')
    .split('\n')
    .filter(l => l.startsWith('?'))
    .map(l => l.slice(1).trim())
  if (missing.length === 0) return
  spawnSync(
    'git',
    [
      '-c',
      'fetch.negotiationAlgorithm=noop',
      'fetch',
      'origin',
      '--no-tags',
      '--no-write-fetch-head',
      '--filter=blob:none',
      '--stdin',
    ],
    {
      cwd: gitDir,
      input: `${missing.join('\n')}\n`,
      stdio: ['pipe', 'ignore', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }
  )
}

/** Fetch the blobs of every tree in `refs` a blobless mirror lacks, in one request. */
export function prefetchReleases(gitDir, refs) {
  const oids = []
  for (const ref of refs) {
    const listed = listTree(gitDir, ref)
    if ('entries' in listed) oids.push(...listed.entries.map(e => e.oid))
  }
  fetchMissingBlobs(gitDir, [...new Set(oids)])
}

/** The bytes of `oids`, read in one `git cat-file --batch`: `Map<oid, Buffer>`. */
function readBlobs(gitDir, oids) {
  const unique = [...new Set(oids)]
  const blobs = new Map()
  if (unique.length === 0) return blobs
  const r = spawnSync('git', ['cat-file', '--batch'], {
    cwd: gitDir,
    input: `${unique.join('\n')}\n`,
    maxBuffer: 1024 * 1024 * 1024,
  })
  if (r.status !== 0) throw new Error(`git cat-file failed: ${String(r.stderr)}`)
  const out = r.stdout
  let at = 0
  for (const oid of unique) {
    const nl = out.indexOf(10, at)
    const header = out.subarray(at, nl).toString('utf8').split(' ')
    if (header[1] === 'missing') throw new Error(`the release is missing object ${oid}`)
    const size = Number(header[2])
    blobs.set(oid, out.subarray(nl + 1, nl + 1 + size))
    at = nl + 1 + size + 1
  }
  return blobs
}

/**
 * Write the tree at `ref` of `gitDir` to `dest` (emptied first, which must be under `root`'s
 * `.upgrade/`), every path checked. `{ commit, files: string[] }` (every path written, byte order),
 * or `{ problems }` with nothing written. `fetch: false` when `prefetchReleases` already fetched
 * its blobs (`cat-file` still fetches a missing one on its own).
 *
 * `prefix` and `into` write one folder of the repository instead of the whole tree: the entries
 * under `prefix/` (a plugin's folder in a plugin repository), each at `into/<path below prefix>`
 * (`packages/plugin-<id>`, so the tree has the layout an app has). Every path is checked as it is
 * written, after the move.
 */
export function extractTree(gitDir, ref, dest, { fetch = true, prefix = '', into = '' } = {}) {
  const scope = prefix.replace(/^\/+|\/+$/g, '')
  const base = into.replace(/^\/+|\/+$/g, '')
  const listed = listTree(gitDir, ref, { prefix: scope })
  if ('problems' in listed) return listed
  if (scope || base) {
    listed.entries = listed.entries.map(e => {
      const below = scope ? e.path.slice(scope.length + 1) : e.path
      return { ...e, path: base ? `${base}/${below}` : below }
    })
  }
  if (fetch) {
    fetchMissingBlobs(
      gitDir,
      listed.entries.map(e => e.oid)
    )
  }
  const commit = execFileSync('git', ['rev-parse', `${ref}^{commit}`], {
    cwd: gitDir,
    encoding: 'utf8',
  }).trim()
  const blobs = readBlobs(
    gitDir,
    listed.entries.map(e => e.oid)
  )
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  const problems = []
  for (const entry of listed.entries) {
    const problem = writePathProblem(dest, entry.path)
    if (problem) {
      problems.push(`${entry.path} ${problem}`)
      continue
    }
    const abs = path.join(dest, entry.path)
    mkdirSync(path.dirname(abs), { recursive: true })
    const bytes = blobs.get(entry.oid)
    if (entry.kind === 'symlink') symlinkSync(bytes.toString('utf8'), abs)
    else {
      writeFileSync(abs, bytes)
      if (entry.kind === 'exec') chmodSync(abs, 0o755)
    }
  }
  if (problems.length > 0) {
    rmSync(dest, { recursive: true, force: true })
    return { problems }
  }
  return {
    commit,
    files: listed.entries.map(e => e.path).sort(byteOrder),
    modes: Object.fromEntries(listed.entries.map(e => [e.path, e.kind])),
  }
}

/**
 * Check a release's tree against its own manifest. `files` is the tree's file list (from
 * `extractTree`), so a file under a package folder that a walk would skip (`dist/`) still counts.
 * `{ manifest, text, problems: [] }`, problems naming each mismatch; `manifest` null when the
 * manifest cannot be read at all.
 *
 * A plugin release is checked by the same rules: `read` reads its manifest
 * (`readPluginReleaseManifest(dir, 'plugin-<id>')`), `label` names it, its version is
 * `plugin.version`, and `ignore` excuses a tree path the manifest does not list (the release
 * notes beside the package); a listed file is checked whatever `ignore` says.
 * @param {string} dir
 * @param {string[]} files
 * @param {{ version?: string | null, read?: () => any, label?: string,
 *   ignore?: (rel: string) => boolean }} [options]
 */
export function verifyReleaseTree(
  dir,
  files,
  { version = null, read: reader = null, label = RELEASE_MANIFEST, ignore = null } = {}
) {
  const read = reader ? reader() : readReleaseManifest(dir)
  if ('error' in read) return { manifest: null, text: null, problems: [read.message] }
  const { manifest, text } = read
  const problems = []
  const named = manifest.kit?.version ?? manifest.plugin?.version
  if (version !== null && named !== version) {
    problems.push(`${label} names release ${named ?? 'none'}, not the tag ${version}`)
  }
  // Two paths one case-insensitive disk (macOS, Windows) cannot hold apart.
  const folded = new Map()
  for (const rel of files) {
    const key = rel.normalize('NFC').toLowerCase()
    if (folded.has(key)) {
      problems.push(
        `${folded.get(key)} and ${rel} differ only by case: a checkout on macOS or Windows holds one of them`
      )
    } else folded.set(key, rel)
  }
  const inTree = {}
  for (const rel of files) {
    const placed = sealedPackageOf(rel)
    if (!placed || placed.file === ownManifestOf(placed.id)) continue
    inTree[placed.id] ??= {}
    inTree[placed.id][placed.file] = hashPath(path.join(dir, rel))
  }
  for (const id of Object.keys(inTree)) {
    if (!(id in manifest.packages)) problems.push(`${PACKAGES_DIR}/${id} is not in the manifest`)
  }
  for (const [id, pkg] of Object.entries(manifest.packages)) {
    const tree = inTree[id] ?? {}
    for (const [file, hash] of Object.entries(pkg.files)) {
      if (!(file in tree)) problems.push(`missing ${PACKAGES_DIR}/${id}/${file}`)
      else if (tree[file] !== hash) problems.push(`changed ${PACKAGES_DIR}/${id}/${file}`)
    }
    for (const file of Object.keys(tree)) {
      if (file in pkg.files || ignore?.(`${PACKAGES_DIR}/${id}/${file}`)) continue
      problems.push(`extra ${PACKAGES_DIR}/${id}/${file}`)
    }
    if (packageDigest(pkg.files) !== pkg.digest) {
      problems.push(`${PACKAGES_DIR}/${id}: the manifest's digest does not match its own files`)
    }
  }
  return { manifest, text, problems }
}

/** sha256 of a manifest's bytes, as the lock records it. */
export function manifestHash(text) {
  return hashBytes(Buffer.from(text, 'utf8'))
}

/** True when the release folder `.upgrade/` is ignored by git at `root` (it must be). */
export function upgradeDirIgnored(root) {
  const r = spawnSync('git', ['check-ignore', '-q', `${UPGRADE_DIR}/x`], { cwd: root })
  return r.status === 0
}
