/** Hand-written types for `legacy-lock.mjs` (the workspace has no `allowJs`). */

export const LEGACY_LOCK_FILE: string

/** The retired lock's two parts still read, once, by the upgrade that deletes it. */
export interface LegacyLock {
  /** Each held package file, with the release it was merged from. */
  held: Record<string, string>
  /** Each plugin row's hash of the plugin's `release.json`, and its version. */
  plugins: Record<string, { manifest: string | null; version: string | null }>
}

export function readLegacyLock(root: string): LegacyLock | { error: string } | null
