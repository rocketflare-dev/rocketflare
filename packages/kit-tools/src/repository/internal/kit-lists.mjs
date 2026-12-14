/**
 * The kit's own lists: `packages/kit-tools/kit.json`.
 *
 * What the kit ships about itself (its example and optional-feature surfaces, the surfaces a
 * release retired, the kit-only and core globs, who owns each guidance file) is a package file
 * from 1.6.0: it travels with kit-tools, an upgrade merges an app's edit to it like any package
 * file, and `.rocketflare.json` holds only the app's own keys (its names, its kit release, its
 * installed plugins, its secrets…).
 *
 * A tree from 1.0 to 1.5 (a release tree an upgrade reads as its base, an app not yet upgraded)
 * has no `kit.json`: the same keys sit in its `.rocketflare.json`, and `readKitLists` reads them
 * there. Every reader goes through here or through `readManifest()`, which folds these lists into
 * the app's manifest, so no caller asks which file a list came from.
 *
 * Zero dependencies but Node's own.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** Where the lists live, from the repository root. */
export const KIT_LISTS_FILE = 'packages/kit-tools/kit.json'

/** The provenance file an older tree keeps the lists in (`MANIFEST_FILE`, spelled here). */
const OLD_HOME = '.rocketflare.json'

/** The keys `kit.json` holds, each with its `$` note where it has one. */
export const KIT_LIST_KEYS = Object.freeze([
  'retiredSurfaces',
  'guidance',
  'surfaces',
  'kitOnly',
  'core',
])

function readJson(file) {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${error.message}`)
  }
}

/** The list keys of `object`, with their `$` notes, in `KIT_LIST_KEYS` order. */
export function pickKitLists(object) {
  const out = {}
  if (!object || typeof object !== 'object') return out
  for (const key of KIT_LIST_KEYS) {
    if (`$${key}` in object) out[`$${key}`] = object[`$${key}`]
    if (key in object) out[key] = object[key]
  }
  return out
}

/** True when the tree at `root` keeps its lists in `kit.json` (1.6.0 and later). */
export function hasKitListsFile(root) {
  return existsSync(path.join(root, KIT_LISTS_FILE))
}

/**
 * The kit's lists for the tree at `root`: `kit.json`'s keys, or, for a tree without one, the same
 * keys of its `.rocketflare.json`. `{}` when neither file is there. Throws on a file that is not
 * JSON, naming it.
 */
export function readKitLists(root) {
  const own = readJson(path.join(root, KIT_LISTS_FILE))
  if (own) return pickKitLists(own)
  return pickKitLists(readJson(path.join(root, OLD_HOME)))
}

/**
 * The app's manifest with the kit's lists folded in: each list key (and its `$` note) is the
 * kit's; `surfaces` is
 * the kit's, then the app's own by id (an app's surface with a kit id replaces the kit's, as the
 * sidecar's does). With lists read from the same file (an older tree) the result is the manifest.
 * Null when there is no manifest.
 */
export function mergeKitLists(manifest, lists) {
  if (!manifest) return manifest
  const out = { ...manifest }
  for (const key of KIT_LIST_KEYS) {
    if (`$${key}` in (lists ?? {})) out[`$${key}`] = lists[`$${key}`]
    if (key === 'surfaces' || !(key in (lists ?? {}))) continue
    out[key] = lists[key]
  }
  const kit = Array.isArray(lists?.surfaces) ? lists.surfaces : []
  const own = Array.isArray(manifest.surfaces) ? manifest.surfaces : []
  const ids = new Set(own.map(s => s?.id))
  out.surfaces = [...kit.filter(s => !ids.has(s?.id)), ...own]
  return out
}

/**
 * The merged view of the tree at `root` (`.rocketflare.json` with the kit's lists), with no
 * sidecar: what a release tree, a base or a target, says. Null without a `.rocketflare.json`.
 */
export function readTreeManifest(root) {
  return mergeKitLists(readJson(path.join(root, OLD_HOME)), readKitLists(root))
}
