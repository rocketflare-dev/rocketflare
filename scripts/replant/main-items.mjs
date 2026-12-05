/**
 * The items `main`'s commits make after the plant: one per file each commit changed, so the
 * replant carries the app's later work like the rest of it. `refresh` records them; `status`
 * lists them again when it rebuilds a lost state. See `refresh.mjs` for the rule.
 */
import { git, gitOut } from './common.mjs'

/** The item id of a file a commit on `main` changed. */
export const mainItemId = (sha, rel) => `main:${sha.slice(0, 12)}:${rel}`

/**
 * The items `main`'s commits since `base` make, oldest commit first, leaving out any the replant
 * branch (`branch`) already holds (after the hand-over's merge, all of them): `{ items, commits,
 * problem? }`. `problem` when `base` is no longer in `main`'s history (it was rewritten).
 */
export function mainItems(cwd, base, mainTip, branch = base) {
  if (!mainTip || mainTip === base) return { items: [], commits: [] }
  if (!git(cwd, ['merge-base', '--is-ancestor', base, mainTip]).ok) {
    return {
      items: [],
      commits: [],
      problem: `main (${mainTip.slice(0, 12)}) no longer contains the branch point ${base.slice(0, 12)}: its history was rewritten`,
    }
  }
  const listed = gitOut(cwd, [
    'log',
    '--reverse',
    '--topo-order',
    '--format=%H%x1f%P%x1f%s%x1e',
    mainTip,
    `^${base}`,
    `^${branch}`,
  ])
  const items = []
  const commits = []
  for (const record of listed.split('\x1e')) {
    const [sha, parents, subject] = record.trim().split('\x1f')
    if (!sha) continue
    const merge = parents.trim().split(' ').length > 1
    commits.push({ sha, subject, merge })
    if (merge) {
      // A merge's own changes: what its resolution did beyond its parents (empty for a clean one).
      const cc = gitOut(cwd, ['diff-tree', '--cc', '--name-only', '-z', '--no-commit-id', sha])
        .split('\0')
        .filter(Boolean)
      if (cc.length) {
        items.push({
          id: `main:${sha.slice(0, 12)}`,
          kind: 'main-merge',
          paths: cc,
          source: { commit: sha, subject, status: 'merge' },
        })
      }
      continue
    }
    const changed = gitOut(cwd, [
      'diff-tree',
      '-r',
      '-M',
      '--name-status',
      '-z',
      '--no-commit-id',
      '--root',
      sha,
    ])
      .split('\0')
      .filter(Boolean)
    for (let i = 0; i < changed.length; ) {
      const status = changed[i++]
      const paths = /^[RC]/.test(status) ? [changed[i++], changed[i++]] : [changed[i++]]
      const rel = paths.at(-1)
      items.push({
        id: mainItemId(sha, rel),
        kind: 'main-change',
        paths,
        source: { commit: sha, subject, status: status[0] },
      })
    }
  }
  return { items, commits }
}
