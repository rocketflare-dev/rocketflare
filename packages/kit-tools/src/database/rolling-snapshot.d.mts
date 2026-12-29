/** Hand-written types for `rolling-snapshot.mjs` (the workspace has no `allowJs`). Keep in step with the exports there. */

/** The command that puts back a migration no database has run; it drops every uncommitted one. */
export const RESTORE_MIGRATIONS: string
/** Migrations with no snapshot at all: drizzle-kit would write every table again. */
export function snapshotsLost(migrationsDir: string): boolean
export function pruneSnapshots(migrationsDir: string): {
  removed: string[]
  /** The newest migration's snapshot, when it is not there: nothing was removed. */
  missing: string | null
}
