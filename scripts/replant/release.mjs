/**
 * The 1.0 release a copy replants onto: read from a kit repository's tag, written out with every
 * path checked, and verified against its own `release.json` before any of it reaches the copy.
 *
 * It is the 1.x upgrader's machinery (`packages/kit-tools/src/upgrade/release-tree.mjs`):
 * `listTree` refuses an escaping path, a `.git` segment, a submodule or an unknown mode;
 * `extractTree` writes the tree to a staging folder outside the copy; `verifyReleaseTree` checks
 * every sealed file against the manifest, the manifest's version against the tag, and refuses two
 * paths that differ only by case. One rule is added here: a symbolic link must point inside the
 * tree (1.0.0 freezes "no links out"; the kit's one link is `AGENTS.md` → `CLAUDE.md`).
 *
 * The kit repository is a local git directory (a kit checkout at the tag, the workbench by
 * default) or a URL, which is mirrored into the workbench's ignored `.upgrade/replant/kit.git`.
 * Nothing here writes inside the copy.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureMirror } from '../../packages/kit-tools/src/repository/git-lib.mjs'
import { readTreeManifest } from '../../packages/kit-tools/src/repository/internal/kit-lists.mjs'
import { isKitRepository } from '../../packages/kit-tools/src/repository/kit-repository.mjs'
import {
  extractTree,
  listTree,
  verifyReleaseTree,
} from '../../packages/kit-tools/src/upgrade/release-tree.mjs'
import { git, isDir, resolveCommit, WORKBENCH } from './common.mjs'

/** Where a URL's mirror is kept: in the workbench, which ignores `.upgrade/`. */
export const WORK_DIR = path.join(WORKBENCH, '.upgrade', 'replant')

/**
 * The release `version` in the kit repository `kit`: `{ gitDir, source, version, commit, tree }`,
 * or `{ problem }`. A URL is mirrored first (`fetch: false` uses a mirror as it is).
 */
export function openRelease({ kit, version, workDir = WORK_DIR, fetch = true }) {
  let gitDir = kit
  if (!isDir(kit)) {
    if (!/^[a-z][a-z0-9+.-]*:\/\/|^[^/]+@[^:]+:/i.test(kit)) {
      return { problem: `the kit repository ${kit} is neither a folder nor a URL` }
    }
    try {
      gitDir = ensureMirror(kit, path.join(workDir, 'kit.git'), { fetch, quiet: true }).dir
    } catch (err) {
      return { problem: `cannot read the kit repository ${kit}: ${err.message}` }
    }
  } else if (!git(kit, ['rev-parse', '--git-dir']).ok) {
    return { problem: `${kit} is not a git repository` }
  }
  const commit = resolveCommit(gitDir, `refs/tags/${version}`)
  if (!commit) return { problem: `the kit repository ${kit} has no release tag ${version}` }
  const tree = git(gitDir, ['rev-parse', `${commit}^{tree}`]).out.trim()
  return { gitDir, source: kit, version, commit, tree }
}

/**
 * Why a link at `rel` whose target text is `target` may not be in a release, or null: an absolute
 * target, or one that climbs out of the tree.
 */
export function linkProblem(rel, target) {
  if (target === '' || target.includes('\0')) return `${rel} is a link with no usable target`
  if (target.startsWith('/') || /^[A-Za-z]:/.test(target) || target.includes('\\')) {
    return `${rel} is a link to an absolute path (${target}): a release links only inside itself`
  }
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), target))
  if (resolved === '..' || resolved.startsWith('../')) {
    return `${rel} is a link out of the tree (${target}): a release links only inside itself`
  }
  if (resolved.split('/').some(s => /^\.git[. ]*$/i.test(s))) {
    return `${rel} is a link into a .git directory (${target})`
  }
  return null
}

/**
 * Write the release to a new staging folder under the system's temporary folder and verify it.
 * `{ dir, files, modes, manifest, kitManifest, problems }`; with problems, the folder is already
 * removed. The caller removes `dir` (`dropStage`) when it is done with it.
 */
export function stageRelease(release) {
  const listed = listTree(release.gitDir, release.commit)
  if ('problems' in listed) return { problems: listed.problems }
  const problems = []
  for (const e of listed.entries) {
    if (e.kind !== 'symlink') continue
    const target = git(release.gitDir, ['cat-file', 'blob', e.oid]).out
    const problem = linkProblem(e.path, target)
    if (problem) problems.push(problem)
  }
  if (problems.length) return { problems }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-replant-stage-'))
  let out
  try {
    out = extractTree(release.gitDir, release.commit, dir)
  } catch (err) {
    // Two paths a case-insensitive disk folds together, one a folder: the write itself fails.
    out = { problems: [`the release cannot be written out: ${err.message}`] }
  }
  if ('problems' in out) {
    dropStage(dir)
    return { problems: out.problems }
  }
  const check = verifyReleaseTree(dir, out.files, { version: release.version })
  if (check.problems.length) {
    dropStage(dir)
    return { problems: check.problems }
  }
  let kitManifest = null
  try {
    // With the kit's lists folded in (`packages/kit-tools/kit.json` from 1.6.0).
    kitManifest = readTreeManifest(dir)
    if (!kitManifest) throw new Error('missing')
  } catch {
    dropStage(dir)
    return { problems: ['the release has no readable .rocketflare.json'] }
  }
  if (!isKitRepository(kitManifest)) {
    dropStage(dir)
    return { problems: ['the release is not the kit: its .rocketflare.json has an `app` block'] }
  }
  return {
    dir,
    files: out.files,
    modes: out.modes,
    manifest: check.manifest,
    kitManifest,
    problems: [],
  }
}

/** Remove a staging folder. */
export function dropStage(dir) {
  if (dir) rmSync(dir, { recursive: true, force: true })
}
