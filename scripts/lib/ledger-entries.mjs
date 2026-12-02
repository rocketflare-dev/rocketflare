/**
 * Which modules of each kit package are ledger ENTRIES, and in which tier
 * (docs/plans/hybrid-kit-1-0-step-8.md §1, §5). Kit repository only (`kitOnly`); read by
 * `scripts/kit-ledger.mjs`.
 *
 * The lists are the boundary map's (`kit-packages.mjs`): `PACKAGE_ENTRIES` (public) and
 * `INTERNAL_ENTRIES` (kit-internal) per package, resolved to today's files by its
 * `packageEntries(id)`. This file only gathers them for every package, so the ledger and the
 * boundary lint can never disagree on what an entry is.
 *
 * **The subpath is the row's key**, never the file: it is the module's future subpath
 * (`./services/jobs`), the key of its package's `exports`. A file that moves to
 * `packages/<id>/src/<subpath>` keeps its key.
 */

import * as packages from './kit-packages.mjs'

/** The two tiers: `public` carries the deprecation rule, `kit-internal` is recorded only. */
export const TIERS = Object.freeze(['public', 'kit-internal'])

/**
 * `Map<package, [{ subpath, file, tier }]>` for every package of `KIT_PACKAGES`, in map order,
 * each list sorted by subpath. `lists` is injectable for fixtures. Throws (through the map) when
 * an entry names no file of its package, or two.
 */
export function packageEntries(repoRoot, { lists = packages } = {}) {
  return new Map(
    lists.KIT_PACKAGES.map(({ id }) => [
      id,
      lists
        .packageEntries(id, { repoRoot })
        .map(({ subpath, file, tier }) => ({ subpath, file, tier }))
        .sort((a, b) => (a.subpath < b.subpath ? -1 : a.subpath > b.subpath ? 1 : 0)),
    ])
  )
}
