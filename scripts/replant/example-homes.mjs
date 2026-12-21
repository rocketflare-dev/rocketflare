/**
 * Where a kit example's file lands in a replanted app. The kit's examples live in
 * `packages/kit-examples` and no app wires them: the replant's examples phase adds each one the
 * copy kept (`pnpm examples add`, `./plant.mjs`), which copies its files into the app's own tree.
 * git's rename map from a 0.x pin follows an example file into the package
 * (`apps/web/src/example-hr/server/leave.ts` → `packages/kit-examples/src/example-hr/web/server/leave.ts`),
 * so without this the inventory and the path maps would place a copy's edit to it in a kit package
 * instead of in the app's added copy.
 *
 * The rule: an old kit file git followed into an added example's package file, or whose own path
 * is where the add writes one (git paired it elsewhere, or lost it), has the add's destination as
 * its home (`exampleRootOf`). Every file of the package's example roots lands in the app, so no
 * surface's `paths` need be read: the old agent files (`example-agent-*`, under
 * `apps/web/src/api/services/agents/examples/`…) are placed through the package file git pairs
 * them with.
 */

import { copiedIdOf, rewriteForApp } from '../../packages/kit-tools/src/plugins/example-copies.mjs'
import { EXAMPLES_DIR, exampleRootOf } from '../../packages/kit-tools/src/plugins/examples-copy.mjs'
import {
  KIT_LISTS_FILE,
  pickKitLists,
} from '../../packages/kit-tools/src/repository/internal/kit-lists.mjs'
import { readBlobs } from './git-read.mjs'

/**
 * The surfaces the kit's lists name in git tree `tree` (path → `{ oid }`) of `kitDir`: its
 * `kit.json`'s, or, in a tree before 1.6 that has none, its `.rocketflare.json`'s, as
 * `readKitLists` reads a checkout. `[]` when neither parses.
 */
export function treeSurfaces(kitDir, tree) {
  for (const file of [KIT_LISTS_FILE, '.rocketflare.json']) {
    const entry = tree.get(file)
    if (!entry) continue
    try {
      const buf = readBlobs(kitDir, [entry.oid]).get(entry.oid)
      return pickKitLists(JSON.parse(buf.toString('utf8'))).surfaces ?? []
    } catch {
      return []
    }
  }
  return []
}

/**
 * Whether the copy kept the example a release ships for copying (`copyFrom`): `kept(id)` is true
 * for its own id or one of the surfaces it `replaces` (the three `example-agent-*` agents, now the
 * `example-agents` domain). The examples phase adds exactly these (`examplesToRemove`).
 */
export const copiedExampleKept = (surface, kept) =>
  kept(surface.id) || (surface.replaces ?? []).some(kept)

/**
 * The ids of the examples among `surfaces` (a release's) that the replant adds to a copy whose
 * recorded surfaces are `mine` and whose tree answers `has(path)`: each `copyFrom` example whose
 * record, or the record of one it replaces, names an anchor the copy has.
 */
export function examplesToAdd(surfaces, mine, has) {
  const byId = new Map((mine ?? []).map(s => [s.id, s]))
  const kept = id => {
    const anchor = byId.get(id)?.anchor
    return typeof anchor === 'string' && has(anchor)
  }
  return surfaces
    .filter(
      s =>
        s.kind === 'example' &&
        typeof s.copyFrom === 'string' &&
        !s.remove?.keep &&
        copiedExampleKept(s, kept)
    )
    .map(s => s.id)
}

/**
 * The app homes of the examples `ids` (every `copyFrom` example of the target when null) in git
 * tree `kitTarget` of `kitDir`. `homeOf(old, gitTo)` → `{ path, example, from, root }` or null:
 * `path` the app file the add writes, `from` the package file it copies. `appText(from)` is the
 * text the add writes for it: the package file with its specifiers rewritten for the app, in the
 * kit's names (before the app's rename and Biome), or null for a binary or missing one.
 */
export function exampleHomes({ kitDir, kitTarget, ids = null }) {
  const wanted = new Set(
    treeSurfaces(kitDir, kitTarget)
      .filter(s => typeof s.copyFrom === 'string' && (ids === null || ids.includes(s.id)))
      .map(copiedIdOf)
  )
  const byFrom = new Map()
  const byTo = new Map()
  if (wanted.size > 0) {
    for (const from of kitTarget.keys()) {
      if (!from.startsWith(`${EXAMPLES_DIR}/`)) continue
      const at = exampleRootOf(from.slice(EXAMPLES_DIR.length + 1))
      if (!at || !wanted.has(at.id)) continue
      const home = { path: at.destination, example: at.id, from, root: at.root }
      byFrom.set(from, home)
      byTo.set(at.destination, home)
    }
  }
  return {
    size: byFrom.size,
    homeOf: (old, gitTo) => (gitTo ? byFrom.get(gitTo) : undefined) ?? byTo.get(old) ?? null,
    appText(from) {
      const entry = kitTarget.get(from)
      const buf = entry ? readBlobs(kitDir, [entry.oid]).get(entry.oid) : undefined
      if (!buf || buf.includes(0)) return null
      const home = byFrom.get(from)
      return rewriteForApp(from.slice(EXAMPLES_DIR.length + 1), buf.toString('utf8'), home.root)
        .text
    },
  }
}
