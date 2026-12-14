/**
 * The one switch between the kit repository and an app made from it, and the severity a check
 * takes on each side of it.
 *
 * The kit repository is the checkout whose `.rocketflare.json` has `app: null`; the rename writes
 * the `app` block when a copy is born. A checkout with no readable manifest is NOT the kit: an
 * unknown state is not a licence to behave like it. A fresh clone before the rename answers `true`
 * and so holds itself to the kit's checks, which is accepted (`docs/CONCEPTS.md` §13, Known gaps).
 *
 * Every tool that asks "is this the kit?" asks here; `apps/web/tests/kit-only/kit-switch.test.ts`
 * fails on a new inline read of `app`. Zero dependencies but Node's own, so any kit tool can
 * import it without a cycle.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

/** The provenance file. Not renamed by the rename (`rename-lib.mjs`'s `cfgdir` rule spares it). */
const MANIFEST = '.rocketflare.json'

/** The manifest itself: read from `root` when given a path, else the object (or null) given. */
function manifestOf(rootOrManifest) {
  if (typeof rootOrManifest !== 'string') return rootOrManifest ?? null
  try {
    return JSON.parse(readFileSync(path.join(rootOrManifest, MANIFEST), 'utf8'))
  } catch {
    return null
  }
}

/**
 * True in the kit repository: `rootOrManifest` is a checkout's root (its `.rocketflare.json` is
 * read) or an already-read manifest (null when there is none).
 */
export function isKitRepository(rootOrManifest) {
  const manifest = manifestOf(rootOrManifest)
  return manifest != null && typeof manifest === 'object' && manifest.app == null
}

/**
 * What a check is, for `checkSeverity`:
 * - `harm`: a hole a user meets (tenant isolation, secrets, a Node API in the Worker…);
 * - `limit`: a real platform limit (a Worker's size, a binding's shape);
 * - `kit-choice`: a number or an opinion the kit picked (a bundle ceiling, the look), which an
 *   app may choose differently.
 */
export const CHECK_KINDS = Object.freeze(['harm', 'limit', 'kit-choice'])

/**
 * `'fail'` or `'warn'`: harm and limits fail everywhere; a kit choice fails only in the kit
 * repository and warns in an app (`.claude/rules/kit/code-quality.md`, "In an app").
 */
export function checkSeverity(kind, rootOrManifest) {
  if (kind === 'harm' || kind === 'limit') return 'fail'
  if (kind === 'kit-choice') return isKitRepository(rootOrManifest) ? 'fail' : 'warn'
  throw new TypeError(
    `checkSeverity: unknown kind ${JSON.stringify(kind)} (${CHECK_KINDS.join(', ')})`
  )
}
