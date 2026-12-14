/**
 * Reading `.rocketflare.json` — the ONE place the kit-vs-app question is answered (D31).
 *
 * Every tool that touches the manifest has so far re-read and re-interpreted it: `upgrade.mjs`,
 * `release.mjs`, `release-check.mjs`, `changelog-nudge.mjs` and two test files each `JSON.parse` it
 * and each decide for themselves what "this is the kit" means. Plugins make that unaffordable,
 * because a plugin is recorded as a SURFACE and there are now two files it can be recorded in:
 *
 *   - in an app, `.rocketflare.json` itself, committed, so the whole team and CI see it;
 *   - in the KIT (`app === null`), or with `--local` anywhere, the git-ignored
 *     `.rocketflare.local.json` sidecar — because a plugin installed into a kit checkout is an
 *     authoring convenience, not part of what the kit ships, and committing it would push a
 *     plugin's wiring into every copy made from that commit.
 *
 * So `readManifest()` returns the MERGED view plus the two facts a caller needs to write back
 * correctly: whether this is the kit, and whether a sidecar exists. The merged view also carries
 * the kit's own lists (`surfaces`, `kitOnly`, `core`, `guidance`, `retiredSurfaces`), which live
 * in `packages/kit-tools/kit.json` (`./kit-lists.mjs`) and never in a file a writer rewrites. Writers use `isKit` (or an
 * explicit `--local`) to choose the file; readers should not care which one a surface came from.
 *
 * Pure except for `readManifest` itself, which reads the two files.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { KIT } from '../../setup/internal/rename-lib.mjs'
import { kitManifestProblem } from '../../upgrade/release-manifest.mjs'
import { isKitRepository } from '../kit-repository.mjs'
import { mergeKitLists, readKitLists } from './kit-lists.mjs'

/**
 * Both names are BUILT from `KIT.slug` rather than written as literals, and that is not style.
 * `packages/kit-tools/bin/rename.mjs` rewrites the kit's name in every file it is not told to skip, and the
 * provenance file is deliberately NOT renamed with the app — so a literal here becomes
 * `.<slug>.json` in a renamed copy and every plugin command then fails to find a file that is
 * sitting right there. `rename-lib.mjs` is on the rename's own exclusion list (the tool has to keep
 * working after it has run), so `KIT.slug` is `rocketflare` for ever, in the kit and in every copy.
 */
export const MANIFEST_FILE = `.${KIT.slug}.json`
export const SIDECAR_FILE = `.${KIT.slug}.local.json`

/**
 * The sidecar's version: `format` in `.rocketflare.local.json`, written by `plugin --local`.
 * Absent reads as 1 (every sidecar written before it existed); a higher one is refused.
 */
export const SIDECAR_FORMAT = 1

/** Why the sidecar cannot be read by these tools, or null. */
export function sidecarProblem(sidecar) {
  const format = sidecar?.format
  if (format === undefined) return null
  if (!Number.isInteger(format) || format < 1) {
    return `${SIDECAR_FILE} \`format\` must be a whole number from 1, got ${JSON.stringify(format)}`
  }
  if (format > SIDECAR_FORMAT) {
    return `${SIDECAR_FILE} is format ${format}, newer than this kit-tools reads (${SIDECAR_FORMAT}): a later release's tools wrote it, so run those`
  }
  return null
}

/** Thrown by `readManifest` for a manifest or sidecar of a format these tools do not read. */
export class ManifestFormatError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ManifestFormatError'
  }
}

/** The repository root, from this file's location — the same anchor every other script uses. */
export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../..'
)

/**
 * Fold the sidecar into the manifest. Only `surfaces` merges: everything else in the manifest
 * (kit provenance, the app's names, the kit's lists) describes the checkout and is not something
 * a local install may restate.
 *
 * A sidecar surface with an id the manifest already has REPLACES it, because the local file is the
 * more specific statement — that is what lets an author point a vendored plugin at a working copy
 * without editing the committed manifest.
 */
export function mergeSidecar(manifest, sidecar) {
  const extra = sidecar?.surfaces ?? []
  if (!manifest || extra.length === 0) return manifest
  const overridden = new Set(extra.map(s => s.id))
  return {
    ...manifest,
    surfaces: [...manifest.surfaces.filter(s => !overridden.has(s.id)), ...extra],
  }
}

/** Every surface of `kind: 'plugin'`, in merge order. */
export function pluginSurfaces(manifest) {
  return (manifest?.surfaces ?? []).filter(s => s.kind === 'plugin')
}

function readJson(file) {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${error.message}`)
  }
}

/**
 * `{ manifest, isKit, sidecar }` for a checkout. `manifest` is `.rocketflare.json` with the kit's
 * lists (`readKitLists`) and then the sidecar folded in: a writer reads the raw file at
 * `manifestPath`, never this view.
 *
 * Throws `ManifestFormatError` when either file is of a `format` newer than these tools read.
 *
 * `manifest` is null when there is no `.rocketflare.json` at all (somebody deleted it, or this is
 * not a copy of the kit); `isKit` is then false, because an unknown state is not a licence to
 * behave like the kit. `sidecar` is the raw sidecar object or null — a caller that is about to
 * WRITE needs to know whether the file exists, which the merged manifest cannot tell it.
 */
export function readManifest(rootDir = REPO_ROOT) {
  const manifestPath = path.join(rootDir, MANIFEST_FILE)
  const sidecarPath = path.join(rootDir, SIDECAR_FILE)
  const manifest = readJson(manifestPath)
  const sidecar = readJson(sidecarPath)
  // A newer format is refused, never read and written back: a reader that does not know a key's
  // new meaning would rewrite the file in the old one.
  const problem = kitManifestProblem(manifest) ?? sidecarProblem(sidecar)
  if (problem) throw new ManifestFormatError(problem)
  return {
    manifest: mergeSidecar(mergeKitLists(manifest, readKitLists(rootDir)), sidecar),
    isKit: isKitRepository(manifest),
    sidecar,
    manifestPath,
    sidecarPath,
  }
}

/**
 * The KIT version this checkout is at — what a plugin's `minKit` floor is compared against.
 *
 * In the kit itself (`isKit`) that is the root `package.json` `version`: a kit release stamps it
 * and `kit.version` together. In a COPY it is NOT: `packages/kit-tools/bin/rename.mjs` restarts the root
 * `package.json` at the app's own `0.1.0` (`restartAppVersion`), and the kit version the copy was
 * made from — and later upgraded to — lives only in `.rocketflare.json` `kit.version`. Reading the
 * root version there compared an app's `0.1.0` with every plugin's `minKit` and refused the install.
 *
 * `read` is `readManifest()`'s result; `packageJsonVersion` the root `package.json` `version`, only
 * consulted for the kit. Throws, naming the file, when the answer is missing — never a guess.
 */
export function hostKitVersion(read, packageJsonVersion) {
  const { manifest, isKit } = read ?? {}
  if (!manifest) throw new Error(`${MANIFEST_FILE} not found — no kit version to read`)
  if (isKit) {
    if (typeof packageJsonVersion !== 'string' || packageJsonVersion === '') {
      throw new Error('the root package.json has no "version" — the kit version is read from it')
    }
    return packageJsonVersion
  }
  const version = manifest.kit?.version
  if (typeof version !== 'string' || version === '') {
    throw new Error(
      `${MANIFEST_FILE} has no kit.version — a copy's kit version is recorded there, not in its ` +
        'own package.json (which carries the app version). Restore kit.version to the kit release ' +
        'this app was made from or last upgraded to.'
    )
  }
  return version
}
