/**
 * The replant's own-files carry: every file the inventory classes `own` (no kit file at its path
 * at the pin, or a kit-only one), copied byte for byte from the app's branch point to the same
 * path in the replant worktree, with its mode (an executable stays one; a link is made again only
 * when it points inside the tree). One commit. Their imports are NOT rewritten here: the rewrite
 * step runs after the carries.
 *
 * A path 1.0's tree already uses (a file there, a file where a folder is needed, a folder where
 * the file goes) is an item, never an overwrite; so is a path inside a kit or plugin package (its files are the release's), and one
 * 1.0's `.gitignore` ignores (it could never be committed). Kit repository only.
 */
import { leftover } from './carry-lib.mjs'
import { linkProblem } from './release.mjs'

export const seam = {
  id: 'own',
  title: 'the app’s own files, at their paths',
  run(ctx) {
    const writes = []
    const leftovers = []
    const own = ctx.inventory.files.filter(f => f.class === 'own')
    for (const f of own) {
      const p = f.path
      if (/^packages\/(kit|plugin)-[^/]+\//.test(p)) {
        leftovers.push(
          leftover(
            `sealed:${p}`,
            p,
            `${p}: the app's own file sits inside a kit or plugin package's folder in 1.0: move it to the app (a domain), or, when it belongs in the package, add it there as a direct edit (\`pnpm kit:verify\` lists it)`,
            null,
            { inventory: f.id }
          )
        )
        continue
      }
      const mode = ctx.oldMode(p)
      const bytes = ctx.oldBytes(p)
      if (ctx.nowExists(p)) {
        const same =
          mode !== '120000' && ctx.nowBytes(p) && Buffer.compare(ctx.nowBytes(p), bytes) === 0
        if (!same)
          leftovers.push(
            leftover(
              `taken:${p}`,
              p,
              `${p}: the app's own file, at a path 1.0 now uses for its own file: not overwritten; move the app's elsewhere (its old text is at the branch point)`,
              null,
              { inventory: f.id }
            )
          )
        continue
      }
      if (mode === '120000') {
        const target = bytes.toString('utf8')
        const problem = linkProblem(p, target)
        if (problem) {
          leftovers.push(
            leftover(`link:${p}`, p, `${p}: ${problem}; not carried`, null, { inventory: f.id })
          )
          continue
        }
        writes.push({ path: p, link: target, own: f.id })
      } else writes.push({ path: p, bytes, mode: mode === '100755' ? 'exec' : 'file', own: f.id })
    }
    const notes = [
      `${own.length} own file(s): ${writes.length} to carry, ${leftovers.length} as items`,
    ]
    // The own files are not items of their own here: the rewrite step's items name them.
    return { writes, leftovers, notes, covers: [] }
  },
}
