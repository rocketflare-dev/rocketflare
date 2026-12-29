/** Hand-written types for `rolling-snapshot.mjs` (the workspace has no `allowJs`). Keep in step with the exports there. */

export function pruneSnapshots(migrationsDir: string): {
  removed: string[]
  /** The newest migration's snapshot, when it is not there: nothing was removed. */
  missing: string | null
}
