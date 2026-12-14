/**
 * The retired `.rocketflare.lock.json`, read once: by the upgrade that takes an app from a release
 * that wrote it (1.0–1.5) to one that has none, which deletes it. Nothing else reads or writes it.
 *
 * Only two of its parts still mean anything. `held`: a kit or plugin package file an older upgrade
 * kept against a conflict, with the release it was merged from (`base`), which may be older than
 * the release the app is on now; the upgrade merges each such file from that base, so no change it
 * missed is lost. `plugins`: each row's `manifest`, the hash of the plugin's `release.json` as the
 * row was written; a plugin whose `release.json` no longer hashes so is said once. The rest (the
 * packages' digests, the scaffold's hashes) is derived from the releases now, and dropped.
 *
 * Uses only `node:` modules (`bin/upgrade.mjs` runs from a release tree with no `node_modules`).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

/** A release, `X.Y.Z` (as `./internal/upgrade-lib.mjs` says; not imported: the release manifest's
 * module imports this one, and that library imports it in turn). */
const VERSION_RE = /^\d+\.\d+\.\d+$/

/** The retired lock's path, from the app's root. */
export const LEGACY_LOCK_FILE = '.rocketflare.lock.json'

/**
 * The retired lock at `root`: null when there is none, `{ error }` when it cannot be read, else
 * `{ held: { [path]: base }, plugins: { [pluginId]: { manifest, version } } }`. A `held` record
 * without a release for its base is an error: the file's base cannot be known, so it cannot be
 * merged without losing what it missed.
 */
export function readLegacyLock(root) {
  let text
  try {
    text = readFileSync(path.join(root, LEGACY_LOCK_FILE), 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    return { error: `${LEGACY_LOCK_FILE} cannot be read: ${err?.message ?? err}` }
  }
  let lock
  try {
    lock = JSON.parse(text)
  } catch (err) {
    return { error: `${LEGACY_LOCK_FILE} is not JSON: ${err?.message ?? err}` }
  }
  if (!lock || typeof lock !== 'object' || Array.isArray(lock))
    return { error: `${LEGACY_LOCK_FILE} is not an object` }
  const held = {}
  for (const [rel, record] of Object.entries(lock.held ?? {})) {
    const base = record?.base
    if (typeof base !== 'string' || !VERSION_RE.test(base))
      return {
        error: `${LEGACY_LOCK_FILE} \`held\` records ${rel} with no release to merge it from (${JSON.stringify(base ?? null)})`,
      }
    held[rel] = base
  }
  const plugins = {}
  for (const [id, row] of Object.entries(lock.plugins ?? {})) {
    if (!row || typeof row !== 'object') continue
    plugins[id] = {
      manifest: typeof row.manifest === 'string' ? row.manifest : null,
      version: typeof row.version === 'string' ? row.version : null,
    }
  }
  return { held, plugins }
}
