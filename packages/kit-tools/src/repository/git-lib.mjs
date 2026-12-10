/**
 * The IMPURE half the porting scripts share: git wrappers, the blobless bare mirror, the artifact
 * writer and the release-note reader (D31, Phase B step 1).
 *
 * `scripts/upgrade.mjs` grew all four while it was the only thing that ported a repository into
 * this one. `packages/kit-tools/bin/plugin.mjs` ports a second kind — a plugin's repository — through exactly the
 * same pipeline (mirror → notes → classify → translate → artifacts → apply), so either they are
 * shared or they are copied, and a copied `ensureMirror` is the sort of thing that grows a
 * different fallback on one side and nowhere else.
 *
 * `upgrade-lib.mjs` stays pure and untouched; this file is where the `child_process` and `fs` calls
 * live. `git-lib.d.mts` beside it is the hand-written type surface (no `allowJs`).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { containedPath } from './repo-paths.mjs'

/** The `-z` field separator every `--name-status` / `--numstat` read below splits on. */
const NUL = '\0'

/**
 * `{ git, quiet }` bound to one working directory. `git` throws on a non-zero status (the caller
 * wants the failure); `quiet` returns `{ ok, out, err }` for the calls whose failure is an ANSWER —
 * "this ref does not resolve", "there is no remote" — rather than an error.
 */
export function makeGit(cwd) {
  const git = (args, opts = {}) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      ...opts,
    })
  const quiet = (args, opts = {}) => {
    try {
      // stdin is a pipe only when there is `input` to write to it.
      const stdin = opts.input === undefined ? 'ignore' : 'pipe'
      return { ok: true, out: git(args, { stdio: [stdin, 'pipe', 'pipe'], ...opts }) }
    } catch (err) {
      return { ok: false, out: '', err }
    }
  }
  return { git, quiet }
}

/**
 * True when `repo` answers `git ls-remote` — one quiet round trip that never prompts for
 * credentials. Asked before a FIRST clone, so a repo that leads nowhere fails once, at once,
 * instead of through `ensureMirror`'s two clone attempts and git's own error text.
 */
export function repoReachable(repo, cwd = process.cwd()) {
  if (typeof repo !== 'string' || repo === '') return false
  const r = spawnSync('git', ['ls-remote', '-q', repo, 'HEAD'], {
    cwd,
    stdio: 'ignore',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeout: 60_000,
  })
  return r.status === 0
}

/**
 * The repository to record for a local checkout: its `origin` URL, else its absolute path. Never
 * the path as typed: a relative one names something else from inside a mirror, and a later
 * `ensureMirror` refuses the mirror cloned from the absolute one.
 */
export function checkoutRemote(dir) {
  const resolved = path.resolve(dir)
  return makeGit(resolved).quiet(['remote', 'get-url', 'origin']).out.trim() || resolved
}

/** True when the working tree at `cwd` has no uncommitted change. Returns the porcelain text. */
export function dirtyTree(cwd) {
  return makeGit(cwd).quiet(['status', '--porcelain']).out.trim()
}

/**
 * Where a PLUGIN repository's mirror lives, relative to the repository root. One constant, because
 * `packages/kit-tools/bin/plugin.mjs` and `scripts/release.mjs` mirror the same repositories: a second spelling
 * would mean two clones of one plugin, and whichever the release read would be the stale one.
 */
export const PLUGIN_MIRROR_ROOT = path.join('.upgrade', 'plugins')

/**
 * `<root>/<last path segment of repo>.git` — the directory a repository's bare mirror occupies.
 *
 * Shared for the same reason as the constant above. `root` is absolute; the caller decides which
 * work directory it is mirroring into. A local checkout (an absolute path) is mirrored as
 * `<root>/.local/<name>-<8 hex of the path>.git`, apart from any remote or other checkout of the
 * same name: `plugin add <path>@<ref>` records the checkout's `origin`, and the next `plugin
 * upgrade` mirrors that URL, which `ensureMirror` refuses in a directory cloned from the path.
 */
export function mirrorDirFor(repo, root) {
  const name = String(repo)
    .replace(/\.git$/, '')
    .split(/[/:]/)
    .filter(Boolean)
    .pop()
  if (!path.isAbsolute(String(repo))) return path.join(root, `${name}.git`)
  const tag = createHash('sha256').update(String(repo)).digest('hex').slice(0, 8)
  return path.join(root, '.local', `${name}-${tag}.git`)
}

/**
 * A blobless bare mirror of `repo` at `dir`, reused across runs — never a remote on the host
 * repository, whose tags would collide with the mirrored one's and whose objects the host would
 * push. `rm -rf .upgrade` is a complete uninstall.
 *
 * Throws with `exitCode: 3` when the remote cannot be reached and there is no usable cache, which
 * is the one failure a caller reports differently from a genuine error.
 *
 * `fresh` makes a failed fetch that same failure even when a cache exists: `plugin list --available`
 * reports what the remote holds NOW, and a stale mirror read as if it were current is exactly the
 * stale list it exists to replace. `quiet` keeps git's own output off the terminal and never lets it
 * prompt for credentials — a repository the person cannot read is an answer there, not a prompt.
 */
export function ensureMirror(
  repo,
  dir,
  { fetch = true, fresh = false, quiet = false, cwd = process.cwd(), warn = () => {} } = {}
) {
  const spawnOpts = quiet
    ? { cwd, stdio: 'ignore', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }
    : { cwd, stdio: 'inherit' }
  if (!existsSync(dir)) {
    if (!fetch) throw new Error(`no cached mirror at ${dir} and --no-fetch was given`)
    mkdirSync(path.dirname(dir), { recursive: true })
    const clone = spawnSync(
      'git',
      [...NO_COMMIT_GRAPH, 'clone', '--bare', '--filter=blob:none', '--no-tags', repo, dir],
      spawnOpts
    )
    if (clone.status !== 0) {
      // A git too old for partial clone, or a server that refuses it.
      rmSync(dir, { recursive: true, force: true })
      const plain = spawnSync('git', ['clone', '--bare', repo, dir], spawnOpts)
      if (plain.status !== 0) {
        rmSync(dir, { recursive: true, force: true })
        throw Object.assign(new Error(`cannot clone ${repo}`), { exitCode: 3 })
      }
    }
  } else {
    // The URL as recorded, not as `url.<base>.insteadOf` rewrites it (`remote get-url` would):
    // a person who fetches GitHub over SSH through that rule is still pointing at `repo`.
    const url = makeGit(cwd).quiet(['-C', dir, 'config', '--get', 'remote.origin.url']).out.trim()
    if (url && url !== repo) {
      throw new Error(`${dir} points at ${url}, not ${repo} — delete it and re-run`)
    }
  }
  // **A branch is read where the fetch moves it: the mirror's own heads.** A bare clone copies the
  // remote's branches into `refs/heads/*` once; an earlier kit then fetched into
  // `refs/remotes/origin/*`, so `--to <branch>` (and `HEAD`) resolved to the heads frozen at clone
  // time and a second upgrade to a branch that had moved read the old commit. Set on every run, so
  // a mirror an earlier kit cloned is corrected by its next fetch.
  makeGit(cwd).quiet(['-C', dir, 'config', '--replace-all', 'remote.origin.fetch', MIRROR_REFSPEC])
  disableCommitGraph(cwd, dir)
  if (fetch) {
    const fetched = makeGit(cwd).quiet(
      ['-C', dir, 'fetch', '--prune', '--tags', 'origin'],
      quiet ? { env: spawnOpts.env } : {}
    )
    if (!fetched.ok && (fresh || !existsSync(path.join(dir, 'HEAD')))) {
      throw Object.assign(new Error(`cannot reach ${repo}`), { exitCode: 3 })
    }
    if (!fetched.ok) {
      // git's own words, never hidden: a rejected tag (`would clobber existing tag`) is a release
      // tag that moved, which the caller refuses on; anything else is said as git said it.
      const said = gitStderr(fetched.err)
      warn(
        `note: fetch failed — using the cached mirror as it is${said.length ? '. git said:' : ''}`
      )
      for (const line of said) warn(`  ${line}`)
      return Object.assign(mirror(dir), {
        fetchFailure: { lines: said, clobberedTags: clobberedTags(said) },
      })
    }
  }
  return mirror(dir)
}

/** The lines git wrote to stderr for a failed command (`quiet`'s `err`), blank ones dropped. */
export function gitStderr(err) {
  const text = err?.stderr ? String(err.stderr) : (err?.message ?? '')
  return text
    .split('\n')
    .map(l => l.trimEnd())
    .filter(l => l.trim() !== '')
}

/** The tags a fetch refused to move: git's `! [rejected] <tag> -> <tag> (would clobber existing tag)`. */
export function clobberedTags(lines) {
  const out = []
  for (const line of lines) {
    const m = line.match(/!\s*\[rejected\]\s+(\S+)\s+->\s+(\S+)\s+\(would clobber existing tag\)/)
    if (m) out.push(m[2])
  }
  return out
}

/**
 * Commit-graph off in a mirror. With a blobless (`--filter=blob:none`) clone, git writes a
 * commit-graph that can name commits whose objects the partial clone never fetched, and every later
 * lazy blob fetch then dies with "in the commit graph file but not in the object database" —
 * measured with Apple Git 2.50.1 on a mirror of a repository pushed to moments earlier. The mirror
 * is a few commits deep and read-only, so the graph buys nothing: turn it off in the mirror's OWN
 * config (every command run in it inherits that) and drop any graph already written, which also
 * repairs a mirror cached by an older kit.
 */
const NO_COMMIT_GRAPH = ['-c', 'core.commitGraph=false', '-c', 'fetch.writeCommitGraph=false']

/** What a mirror fetches: the remote's branches onto its own heads, pruned with them. */
export const MIRROR_REFSPEC = '+refs/heads/*:refs/heads/*'

function disableCommitGraph(cwd, dir) {
  const { quiet } = makeGit(cwd)
  quiet(['-C', dir, 'config', 'core.commitGraph', 'false'])
  quiet(['-C', dir, 'config', 'fetch.writeCommitGraph', 'false'])
  for (const graph of ['objects/info/commit-graph', 'objects/info/commit-graphs']) {
    rmSync(path.join(dir, graph), { recursive: true, force: true })
  }
}

/**
 * The blobs among `oids` a partial clone has not fetched, fetched in one request. `rev-list
 * --missing=print` names a missing object (`?<oid>`) without fetching it, so a second run asks for
 * nothing; the ids go on stdin, never argv, because a whole release is thousands of them.
 */
function fetchMissing(quiet, oids) {
  if (oids.length === 0) return
  const listed = quiet(['rev-list', '--objects', '--missing=print', '--no-walk', '--stdin'], {
    input: `${oids.join('\n')}\n`,
  })
  const missing = listed.ok
    ? listed.out
        .split('\n')
        .filter(l => l.startsWith('?'))
        .map(l => l.slice(1).trim())
    : oids
  if (missing.length === 0) return
  quiet(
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
    { input: `${missing.join('\n')}\n` }
  )
}

/**
 * Throws when `ref` names both a tag and a branch of the mirror at different commits: git would
 * pick the tag with only a warning on stderr, and the person may have meant the branch.
 */
function refuseAmbiguous(quiet, dir, ref) {
  if (ref.startsWith('refs/')) return
  const at = kind => {
    const r = quiet(['rev-parse', '--verify', '--quiet', `refs/${kind}/${ref}^{commit}`])
    return r.ok ? r.out.trim() : null
  }
  const tag = at('tags')
  const branch = at('heads')
  if (tag && branch && tag !== branch) {
    throw new Error(
      `'${ref}' names both a tag and a branch in ${dir}, at different commits — pass refs/tags/${ref} or refs/heads/${ref}`
    )
  }
}

/** The read-only handle onto a bare mirror: everything either script asks of one. */
export function mirror(dir) {
  const { git, quiet } = makeGit(dir)
  return {
    dir,
    run: args => git(args),
    quiet,
    resolves: ref => quiet(['rev-parse', '--verify', `${ref}^{commit}`]).ok,
    commitOf: ref => git(['rev-parse', `${ref}^{commit}`]).trim(),
    show: (ref, file) => git(['show', `${ref}:${file}`]),
    /** The blob as BYTES — the only safe read for a file that may not be UTF-8. */
    showRaw: (ref, file) => git(['show', `${ref}:${file}`], { encoding: 'buffer' }),
    tryShow: (ref, file) => quiet(['show', `${ref}:${file}`]),
    /** Every file at `ref` under `prefix` ('' = the whole tree), as repo-relative paths. */
    listFiles: (ref, prefix = '') => {
      const args = ['ls-tree', '-r', '--name-only', '-z', ref]
      if (prefix !== '') args.push('--', `${prefix.replace(/\/$/, '')}/`)
      return quiet(args).out.split(NUL).filter(Boolean)
    },
    /**
     * Fetch the blobs of `paths` at `ref` in ONE round trip. A blobless mirror otherwise fetches
     * each blob lazily on first read — one request per file, which made reading eighteen small
     * files cost fifteen seconds. Best effort: on failure the reads still fetch lazily.
     */
    prefetch: (ref, paths) => {
      if (paths.length === 0) return
      const oids = quiet(['ls-tree', '-z', ref, '--', ...paths])
        .out.split(NUL)
        .filter(Boolean)
        .map(line => line.split(/\s+/)[2])
      fetchMissing(quiet, oids)
    },
    /**
     * Fetch, in ONE round trip, every blob under `prefixes` ('' or none = the whole tree) at each
     * of `refs` that the mirror does not hold yet. A whole-tree read — `git grep` over a ref, a
     * file compared against every older release — otherwise fetches each blob lazily, one request
     * apiece: `git grep` over a release took more than ten minutes on a fresh mirror, and under two
     * seconds after this. Best effort, as `prefetch`.
     */
    prefetchTrees: (refs, prefixes = []) => {
      const oids = new Set()
      const scope = prefixes.filter(Boolean).map(p => `${p.replace(/\/$/, '')}/`)
      for (const ref of refs) {
        const listed = quiet([
          'ls-tree',
          '-r',
          '-z',
          ref,
          ...(scope.length ? ['--', ...scope] : []),
        ])
        for (const line of listed.out.split(NUL)) {
          const [meta] = line.split('\t')
          const [, type, oid] = meta.split(' ')
          if (type === 'blob' && oid) oids.add(oid)
        }
      }
      fetchMissing(quiet, [...oids])
    },
    /**
     * Fetch, in ONE round trip, the blobs of `paths` (files, not directories) at each of `refs`
     * that the mirror does not hold yet: a file compared with every release (the guidance split)
     * would otherwise fetch one blob per release. Best effort, as `prefetch`.
     */
    prefetchPaths: (refs, paths) => {
      if (paths.length === 0) return
      const oids = new Set()
      for (const ref of refs) {
        for (const line of quiet(['ls-tree', '-z', ref, '--', ...paths]).out.split(NUL)) {
          const [meta] = line.split('\t')
          const [, type, oid] = meta.split(' ')
          if (type === 'blob' && oid) oids.add(oid)
        }
      }
      fetchMissing(quiet, [...oids])
    },
    /**
     * `<ref>:<path>` specs read in one `git cat-file --batch`: a Map of spec → text, null where the
     * ref has no such file. One process for hundreds of reads, where `show` is one each.
     */
    showMany: specs => {
      const out = new Map()
      if (specs.length === 0) return out
      const r = quiet(['cat-file', '--batch'], {
        // A Buffer: with `encoding: 'buffer'`, a string input is refused as an unknown encoding.
        input: Buffer.from(`${specs.join('\n')}\n`),
        encoding: 'buffer',
      })
      if (!r.ok) {
        for (const spec of specs) out.set(spec, null)
        return out
      }
      const buf = r.out
      let pos = 0
      for (const spec of specs) {
        const nl = buf.indexOf(10, pos)
        const header = buf.subarray(pos, nl).toString('utf8')
        pos = nl + 1
        const [, type, size] = header.split(' ')
        if (type !== 'blob') {
          // `<spec> missing` (no such file at that ref) carries no body.
          out.set(spec, null)
          if (/^[0-9a-f]+ \w+ \d+$/.test(header)) pos += Number(size) + 1
          continue
        }
        out.set(spec, buf.subarray(pos, pos + Number(size)).toString('utf8'))
        pos += Number(size) + 1
      }
      return out
    },
    /**
     * True when `ancestor` is reachable from `descendant` — i.e. the diff from `descendant` to
     * `ancestor` runs BACKWARDS. A target that is an ancestor of the source is almost always a
     * mistake (an untagged branch head as `--from`, so `latestTag()` picks an older release as
     * `--to`), and the report it produces reads as "the kit deleted 22 files".
     */
    isAncestor: (ancestor, descendant) =>
      quiet(['merge-base', '--is-ancestor', ancestor, descendant]).ok,
    /** Every `X.Y.Z` release tag, newest first. */
    releaseTags: () =>
      quiet(['tag', '--list', '--sort=-v:refname'])
        .out.trim()
        .split('\n')
        .filter(t => /^\d+\.\d+\.\d+$/.test(t)),
    /** Newest `X.Y.Z` tag, or null. */
    latestTag: () =>
      quiet(['tag', '--list', '--sort=-v:refname'])
        .out.trim()
        .split('\n')
        .filter(t => /^\d+\.\d+\.\d+$/.test(t))[0] ?? null,
    /**
     * The newest release of plugin `id` (#181): its own `<id>-vX.Y.Z` tag or a lockstep `X.Y.Z`
     * one, whichever is the higher version (its own on a tie). `manifest`, the plugin's
     * `rocketflare-plugin.json` path in the repository, skips a lockstep tag the plugin is not in.
     * `id` null means lockstep tags only.
     */
    latestTagFor: (id, { manifest = null } = {}) => {
      const tags = quiet(['tag', '--list']).out.trim().split('\n').filter(Boolean)
      return (
        releaseCandidates(tags, id).find(
          t =>
            !manifest ||
            parseReleaseTag(t).id !== null ||
            quiet(['ls-tree', '--name-only', t, '--', manifest]).out.trim() !== ''
        ) ?? null
      )
    },
    /**
     * A typed ref as the release it names: a bare `X.Y.Z` becomes `<id>-vX.Y.Z` when the
     * repository has that tag, so `analytics@3.15.0` keeps working after per-plugin tags; anything
     * else (a lockstep tag, a branch, a sha, a per-plugin tag) is returned as it is.
     */
    releaseRef: (id, ref) => {
      if (ref) refuseAmbiguous(quiet, dir, ref)
      if (!id || !ref || !BARE_VERSION.test(ref)) return ref
      const own = pluginReleaseTag(id, ref)
      return quiet(['rev-parse', '--verify', '--quiet', `refs/tags/${own}^{commit}`]).ok ? own : ref
    },
  }
}

// ---------------------------------------------------------------- release tags (#181)

const BARE_VERSION = /^\d+\.\d+\.\d+$/
const PLUGIN_TAG = /^([a-z][a-z0-9-]*)-v(\d+\.\d+\.\d+)$/

/**
 * A plugin repository's release tag, in either form: a lockstep `X.Y.Z` (every plugin in the
 * repository at one version, how the first-party repositories released through 3.14.0) is
 * `{ id: null, version }`; a per-plugin `<id>-vX.Y.Z` (one plugin, its own version) is
 * `{ id, version }`. Anything else — a branch, a sha, `v1.0.0`, a prerelease — is null.
 *
 * `-v` rather than `@`: `plugin add <repo>@<ref>` already splits on its LAST `@`, so
 * `<repo>@analytics@3.15.0` would read as repository `<repo>@analytics`.
 */
export function parseReleaseTag(tag) {
  if (BARE_VERSION.test(tag)) return { id: null, version: tag }
  const m = PLUGIN_TAG.exec(tag)
  return m ? { id: m[1], version: m[2] } : null
}

/**
 * What a catalogue reads in a repository with these tags: the newest lockstep `X.Y.Z` (null when
 * there is none), and in `own` each plugin whose own newest `<id>-vX.Y.Z` release replaces it: one
 * at least as new (its own tag winning a tie), or any for a plugin the lockstep tag does not hold
 * (`inLockstep(id)` false — a plugin first released on its own tags). Any other plugin is read at
 * the lockstep tag.
 */
export function newestReleases(tags, { inLockstep = () => true } = {}) {
  const lockstep = releaseCandidates(tags, null)[0] ?? null
  const own = new Map()
  for (const tag of tags) {
    const id = parseReleaseTag(tag)?.id
    if (!id || own.has(id)) continue
    const mine = releaseCandidates(tags, id).find(t => parseReleaseTag(t).id === id)
    const newest = releaseCandidates(tags, id)[0]
    if (newest === mine || !lockstep || !inLockstep(id)) own.set(id, mine)
  }
  return { lockstep, own: new Map([...own].sort(([a], [b]) => a.localeCompare(b))) }
}

/** `<id>-vX.Y.Z`, the tag one plugin's own release carries. */
export const pluginReleaseTag = (id, version) => `${id}-v${version}`

/**
 * The tags that can release plugin `id`, newest version first: its own `<id>-vX.Y.Z` and every
 * lockstep `X.Y.Z`, its own first on a tie. Another plugin's tag is never a candidate.
 */
export function releaseCandidates(tags, id = null) {
  return tags
    .map(tag => ({ tag, parsed: parseReleaseTag(tag) }))
    .filter(({ parsed }) => parsed && (parsed.id === null || parsed.id === id))
    .sort(
      (a, b) =>
        cmp(b.parsed.version, a.parsed.version) ||
        Number(b.parsed.id !== null) - Number(a.parsed.id !== null)
    )
    .map(({ tag }) => tag)
}

const CHANGE_OF = { A: 'added', M: 'modified', D: 'deleted', T: 'modified' }

/**
 * `[{ path, change }]` between two refs. `relative` limits the diff to a subdirectory AND strips
 * the prefix from every path, which is what lets a plugin live in a subdirectory of its repository
 * and still arrive at host-relative paths.
 */
export function collectChanges(m, from, to, { relative = null } = {}) {
  const rel = relative ? [`--relative=${relative.replace(/\/$/, '')}`] : []
  const nameStatus = m.run(['diff', '--no-renames', '--name-status', '-z', ...rel, from, to])
  const numstat = m.run(['diff', '--no-renames', '--numstat', '-z', ...rel, from, to])

  const binary = new Set()
  const numFields = numstat.split(NUL).filter(Boolean)
  for (let i = 0; i + 2 < numFields.length + 1; i += 3) {
    const [adds, dels, file] = [numFields[i], numFields[i + 1], numFields[i + 2]]
    if (file && adds === '-' && dels === '-') binary.add(file)
  }

  const fields = nameStatus.split(NUL).filter(Boolean)
  const changes = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const file = fields[i + 1]
    changes.push({
      path: file,
      change: binary.has(file) ? 'binary' : (CHANGE_OF[fields[i][0]] ?? 'modified'),
    })
  }
  return changes
}

/** The `-M` pass is narrative only — never bytes that are applied. */
export function collectRenames(m, from, to, { relative = null } = {}) {
  const rel = relative ? [`--relative=${relative.replace(/\/$/, '')}`] : []
  const fields = m
    .quiet(['diff', '-M', '--name-status', '-z', ...rel, from, to])
    .out.split(NUL)
    .filter(Boolean)
  const renames = []
  for (let i = 0; i < fields.length; i++) {
    if (/^R\d+$/.test(fields[i])) {
      renames.push({
        from: fields[i + 1],
        to: fields[i + 2],
        similarity: Number(fields[i].slice(1)),
      })
      i += 2
    } else if (/^[AMDT]$/.test(fields[i])) i += 1
  }
  return renames
}

/**
 * The `docs/upgrades/X.Y.Z.md` notes visible at `ref`, oldest first, bounded by version.
 *
 * `after` is exclusive (the release the host already has) and `through` inclusive (the release it
 * is moving to); either may be null, which means "no bound on that end". The files are read from
 * the TARGET tree rather than from each tag, so a note edited after its release is read in its
 * current form — the same rule `upgrade.mjs` has always used.
 */
export function notesBetween(m, ref, { after = null, through = null, dir = 'docs/upgrades' } = {}) {
  const listed = m.quiet(['ls-tree', '--name-only', `${ref}:${dir}`]).out
  const files = listed.trim() === '' ? [] : listed.trim().split('\n')
  const notes = []
  for (const f of files) {
    const version = f.match(/^(\d+\.\d+\.\d+)\.md$/)?.[1]
    if (!version) continue
    if (after && cmp(version, after) <= 0) continue
    if (through && cmp(version, through) > 0) continue
    notes.push({ version, file: `${dir}/${f}`, text: m.quiet(['show', `${ref}:${dir}/${f}`]).out })
  }
  return notes.sort((a, b) => cmp(a.version, b.version))
}

const cmp = (a, b) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++)
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1
  return 0
}

/**
 * A writer rooted at one directory: `write('added/x.ts', text)` creates the parents and writes.
 * `reset()` empties the root first, so a re-run never mixes this run's artifacts with the last.
 */
export function makeWriter(root) {
  const write = (rel, text) => {
    const abs = containedPath(root, rel.split(path.sep).join('/'))
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, text)
    return abs
  }
  return { root, write, reset: () => rmSync(root, { recursive: true, force: true }) }
}
