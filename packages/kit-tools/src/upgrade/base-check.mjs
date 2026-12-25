/**
 * Whether the commit `pnpm kit:upgrade --base` names is the kit the app holds. The merge trusts it:
 * a file the kit changed before that commit, and the app never took, counts as the app's own edit,
 * so the change would be left out with no conflict to show for it.
 *
 * The app's package files say it, not the history: a scratch or a squashed release has no ancestor
 * in common with the commit an app holds. A file that is neither the base's nor the release's is
 * the app's edit, or the sign of a wrong base. **It is the sign when it is, byte for byte, the file
 * of another commit of the kit** (`other`): nobody's edit writes that. The rest (`own`) only a
 * person can tell, so the upgrade lists them.
 *
 * Uses only `node:` modules and its own relative files (`bin/upgrade.mjs` runs from a release tree
 * with no `node_modules`).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { readReleaseManifest } from './release-manifest.mjs'
import { readEntry } from './upgrade-plan.mjs'

const PACKAGES = 'packages'
/** How many commits are weighed to name the one the app most likely holds. */
const WEIGHED = 200

/** A file's id as git names it. */
const blobId = entry =>
  createHash('sha1').update(`blob ${entry.bytes.length}\0`).update(entry.bytes).digest('hex')

function gitIn(dir) {
  return (...args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 })
    return { status: r.status, out: r.status === 0 ? r.stdout : '' }
  }
}

const packageFiles = tree => {
  const read = readReleaseManifest(tree.dir)
  if ('error' in read) return []
  return Object.entries(read.manifest.packages).flatMap(([id, p]) =>
    Object.keys(p.files).map(f => ({ id, rel: `${PACKAGES}/${id}/${f}` }))
  )
}

/** Every version of the kit's package files the mirror's history holds, newest commit first. */
function historyOf(git, refs) {
  const { out } = git(
    'log',
    '--all',
    '--format=commit %H',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--diff-merges=first-parent',
    '-z',
    ...refs,
    '--',
    PACKAGES
  )
  // With -z: `commit <id>`, then `:<modes> <old> <new> <letter>` and its path, each ended by a NUL.
  const versions = []
  let commit = ''
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i].trim()
    if (part.startsWith('commit ')) commit = part.slice('commit '.length)
    else if (part.startsWith(':')) {
      i += 1
      versions.push({ commit, rel: parts[i], blob: part.split(' ')[3] })
    }
  }
  return versions
}

/**
 * The app's kit package files that are neither the base's nor the target's, and what they say:
 * `other`, each with the newest `commit` that wrote that version; `own`, with `missing` for a file
 * the app does not have; `holds`, the commit most like the app (null without an `other`); and
 * `ancestor`, whether the base is in the release's history. `declared`: the paths the person said
 * are the app's own (`--own`).
 *
 * @param {{ root: string, gitDir: string, declared: readonly string[],
 *   base: { dir: string, commit: string }, target: { dir: string, commit: string } }} input
 */
export function checkBase({ root, gitDir, base, target, declared }) {
  const git = gitIn(gitDir)
  const listed = new Map([...packageFiles(base), ...packageFiles(target)].map(f => [f.rel, f.id]))
  const same = (a, b) => (a === null ? b === null : b !== null && a.bytes.equals(b.bytes))
  const unmatched = []
  const held = new Map()
  for (const [rel, id] of [...listed].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // A package the app does not have at all is a removed one, or a new one.
    if (!existsSync(path.join(root, PACKAGES, id))) continue
    const mine = readEntry(root, rel)
    if (mine) held.set(rel, blobId(mine))
    if (same(mine, readEntry(base.dir, rel)) || same(mine, readEntry(target.dir, rel))) continue
    unmatched.push(rel)
  }
  const ancestor = git('merge-base', '--is-ancestor', base.commit, target.commit).status === 0
  const asked = unmatched.filter(rel => !declared.includes(rel))
  const versions = asked.some(rel => held.has(rel))
    ? historyOf(git, [base.commit, target.commit])
    : []
  const wrote = new Map()
  for (const v of versions) {
    const key = `${v.rel}\0${v.blob}`
    if (!wrote.has(key)) wrote.set(key, v.commit)
  }
  const other = []
  const own = []
  for (const rel of unmatched) {
    const commit = asked.includes(rel) ? wrote.get(`${rel}\0${held.get(rel)}`) : undefined
    if (commit) other.push({ path: rel, commit })
    else own.push({ path: rel, missing: !held.has(rel) })
  }
  return { other, own, ancestor, holds: other.length ? nearest(git, versions, held) : null }
}

/** The commit whose package files are most like the app's, among those that wrote a version it holds. */
function nearest(git, versions, held) {
  const commits = new Set(versions.filter(v => held.get(v.rel) === v.blob).map(v => v.commit))
  let best = null
  for (const commit of [...commits].slice(0, WEIGHED)) {
    let matches = 0
    for (const line of git('ls-tree', '-r', '-z', commit, '--', `${PACKAGES}/`).out.split('\0')) {
      const [meta, rel] = line.split('\t')
      if (rel && held.get(rel) === meta.split(' ')[2]) matches += 1
    }
    if (!best || matches > best.matches) best = { commit, matches }
  }
  return best?.commit ?? null
}
