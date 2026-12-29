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

/**
 * Delete every snapshot older than the journal's last migration's. Answers the names removed and,
 * when that migration's snapshot is missing, its name: nothing is removed then, because the newest
 * of the others is all there is to generate from.
 */
export function pruneSnapshots(migrationsDir) {
  const meta = path.join(migrationsDir, 'meta')
  const journal = JSON.parse(fs.readFileSync(path.join(meta, '_journal.json'), 'utf8'))
  const last = journal.entries.at(-1)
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
