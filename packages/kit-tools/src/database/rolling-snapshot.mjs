/**
 * One drizzle snapshot, not one a migration. drizzle-kit writes the whole schema again with every
 * migration (about 13,000 lines here) and diffs only against the newest, by file name; the migrator
 * reads the SQL and the journal. With the older ones removed, git sees the new file as a rename of
 * the last, so a pull request shows the lines the schema change made.
 *
 * The file keeps the name drizzle-kit gave it, so a bare `drizzle-kit generate` still diffs from it.
 *
 * drizzle-kit 1.0's `up` refuses a journal entry with no snapshot. Before that upgrade, give each one
 * an empty snapshot (no tables) with an `id`, and chain `prevId` through them to the newest: tried
 * with 1.0.0-rc.6, that converts to the same SQL files and final schema as the full history.
 */
import fs from 'node:fs'
import path from 'node:path'

const SNAPSHOT_RE = /^\d+_snapshot\.json$/

/** Puts back a migration no database has run; it drops every uncommitted one. */
export const RESTORE_MIGRATIONS =
  'git restore --staged --worktree apps/web/migrations && git clean -f apps/web/migrations'

/**
 * Commits the removed snapshots by themselves, so the first clean-up (hundreds of thousands of lines
 * in an app with many migrations) does not bury the change beside it. The last one deleted is left
 * for the migration's commit, where git shows the new snapshot as its rename. Run from the root,
 * before any `git add`.
 */
export const COMMIT_OLDER_SNAPSHOTS =
  "git ls-files -d 'apps/web/migrations/meta/*_snapshot.json' | sed '$d' | xargs -r git commit -m 'Remove the older Drizzle snapshots' --"

function journalEntries(meta) {
  const file = path.join(meta, '_journal.json')
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).entries : []
}

/**
 * Migrations with no snapshot at all: drizzle-kit would take the schema for new and write every
 * table again. It happens when the newest migration's files are deleted by hand to generate it
 * again, since the older snapshots went when it was written.
 */
export function snapshotsLost(migrationsDir) {
  const meta = path.join(migrationsDir, 'meta')
  return journalEntries(meta).length > 0 && !fs.readdirSync(meta).some(f => SNAPSHOT_RE.test(f))
}

/**
 * Delete every snapshot older than the journal's last migration's. Answers the names removed and,
 * when that migration's snapshot is missing, its name: nothing is removed then, because the newest
 * of the others is all there is to generate from.
 */
export function pruneSnapshots(migrationsDir) {
  const meta = path.join(migrationsDir, 'meta')
  const last = journalEntries(meta).at(-1)
  if (!last) return { removed: [], missing: null }
  const keep = `${last.tag.split('_')[0]}_snapshot.json`
  if (!fs.existsSync(path.join(meta, keep))) return { removed: [], missing: keep }
  const removed = fs
    .readdirSync(meta)
    .filter(f => SNAPSHOT_RE.test(f) && f < keep)
    .sort()
  for (const f of removed) fs.rmSync(path.join(meta, f))
  return { removed, missing: null }
}
