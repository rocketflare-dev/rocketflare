/**
 * Which modules of each kit package are ledger ENTRIES, and in which tier
 * (docs/plans/hybrid-kit-1-0-step-8.md §1, §5). Kit repository only (`kitOnly`); read by
 * `scripts/kit-ledger.mjs`.
 *
 * **One function, `packageEntries`, is the whole contract** between the ledger and the entry
 * lists. A package whose public modules are LISTED in `PACKAGE_ENTRIES` (`kit-packages.mjs`;
 * kit-ui's today) takes its entries from the list: `public` for each listed module, and
 * `kit-internal` for each module of `INTERNAL_ENTRIES` when that list exists. A package with no
 * list is MEASURED: every module of it that a file outside the package imports (the boundary
 * analyser's edges), `public` when the shell, an app domain or a plugin imports it or when it is a
 * declared plugin entry (`DECLARED_ENTRIES` in `surface.mjs`: the shared contracts, the plugin
 * API, `@testkit/*`), else `kit-internal`. So when every package has its lists, the measure is no
 * longer used and nothing here changes.
 *
 * **The subpath is the row's key**, never the file: a listed entry IS its subpath (`./<entry>`),
 * and a measured module's subpath is its path under the package's source root (`SUBPATH_ROOTS`,
 * first match). A file that moves keeps its key as long as the list maps the same subpath to it.
 */

import fs from 'node:fs'
import path from 'node:path'
import { analyse } from './kit-boundaries.mjs'
import * as packages from './kit-packages.mjs'
import { isDeclaredEntry, LEDGER_ENTRIES, normaliseModulePath } from './surface.mjs'

/** The two tiers: `public` carries the deprecation rule, `kit-internal` is recorded only. */
export const TIERS = Object.freeze(['public', 'kit-internal'])

/**
 * Today's source roots, most specific first: a measured module's subpath is its path under the
 * first that matches, with the prefix given. The test kit's helpers and the neutral fakes get a
 * folder of their own so they cannot collide with a module of the same name in `src/`.
 */
export const SUBPATH_ROOTS = Object.freeze([
  ['apps/web/src/api/services/', ''],
  ['apps/web/src/api/', ''],
  ['apps/web/src/ui/', ''],
  ['apps/web/src/plugins/api/', ''],
  ['apps/web/src/', ''],
  ['apps/web/tests/kit/', ''],
  ['apps/web/tests/helpers/', 'helpers/'],
  ['apps/web/tests/mocks/', 'testing/'],
  ['apps/web/scripts/', ''],
  ['scripts/', ''],
  ['packages/shared/src/', ''],
  ['apps/cli/src/', ''],
  ['apps/evals/kit/', ''],
])

const EXTENSIONS = /\.(?:d\.mts|d\.ts|tsx?|mts|cts|mjs|cjs|jsx?)$/

/** `./<path under the first matching root>`, without extension or trailing `/index`. */
export function subpathOf(file, roots = SUBPATH_ROOTS) {
  for (const [prefix, into] of roots) {
    if (!file.startsWith(prefix)) continue
    const rest = file
      .slice(prefix.length)
      .replace(EXTENSIONS, '')
      .replace(/\/index$/, '')
    return `./${into}${rest}`
  }
  throw new Error(`${file}: under no source root (SUBPATH_ROOTS)`)
}

const PROBES = ['.ts', '.tsx', '.mts', '.mjs', '/index.ts', '/index.tsx']

/** The file a listed entry names under `root`, or null. */
function listedFile(repoRoot, root, entry) {
  for (const p of PROBES) {
    const rel = `${root}/${entry}${p}`
    if (fs.existsSync(path.join(repoRoot, rel))) return rel
  }
  return null
}

/**
 * `Map<package, [{ subpath, file, tier }]>` for every package of `KIT_PACKAGES`, in map order,
 * each list sorted by subpath. `analysis` is `analyse(repoRoot)` (taken when given, so a caller
 * that already ran it pays once). Throws on two modules of one package with one subpath.
 *
 * L2's lists drop in here: `PACKAGE_ENTRIES[pkg] = { root, entries }` (public) and, when it
 * exists, `INTERNAL_ENTRIES[pkg] = { root, entries }` (kit-internal), entries as module paths
 * under `root` without extension, exactly as `KIT_UI_ENTRIES`; an entry is its own subpath
 * (`./<entry>`). A package whose files sit under several roots today gives an array of lists.
 */
export function packageEntries(repoRoot, { analysis, lists = packages } = {}) {
  const publicLists = lists.PACKAGE_ENTRIES ?? {}
  const internalLists = lists.INTERNAL_ENTRIES ?? {}
  const out = new Map(lists.KIT_PACKAGES.map(p => [p.id, new Map()]))
  const add = (pkg, subpath, file, tier) => {
    const list = out.get(pkg)
    const prev = list.get(subpath)
    if (prev && prev.file !== file) {
      throw new Error(`${pkg}: ${prev.file} and ${file} share the subpath ${subpath}`)
    }
    // Public wins: a module both lists name is public.
    if (!prev || (tier === 'public' && prev.tier !== 'public'))
      list.set(subpath, { subpath, file, tier })
  }

  const listed = new Set()
  for (const [tier, source] of [
    ['public', publicLists],
    ['kit-internal', internalLists],
  ]) {
    for (const [pkg, lists] of Object.entries(source)) {
      if (!out.has(pkg)) throw new Error(`entry list for unknown package ${pkg}`)
      listed.add(pkg)
      // One list, or several when the package's files sit under more than one root today.
      for (const { root, entries } of [lists].flat()) {
        for (const entry of entries) {
          const file = listedFile(repoRoot, root, entry)
          if (!file) throw new Error(`${pkg}: listed entry ${entry} names no file under ${root}`)
          add(pkg, `./${entry}`, file, tier)
        }
      }
    }
  }

  const result = analysis ?? analyse(repoRoot)
  const where = new Map(result.files.map(f => [f.file, f]))
  for (const e of result.edges) {
    if (e.fromGroup === e.toGroup || e.to.includes('#')) continue
    const to = where.get(e.to)
    if (to?.kind !== 'package' || listed.has(to.group) || !out.has(to.group)) continue
    const from = where.get(e.from)
    const declared = isDeclaredEntry(normaliseModulePath(e.to))
    const tier = declared || (from && from.kind !== 'package') ? 'public' : 'kit-internal'
    add(to.group, subpathOf(e.to), e.to, tier)
  }
  // The plugin surface's entries that are package files are public, imported or not.
  for (const { file } of LEDGER_ENTRIES) {
    const at = where.get(file)
    if (at?.kind === 'package' && !listed.has(at.group))
      add(at.group, subpathOf(file), file, 'public')
  }

  return new Map(
    [...out].map(([pkg, list]) => [
      pkg,
      [...list.values()].sort((a, b) =>
        a.subpath < b.subpath ? -1 : a.subpath > b.subpath ? 1 : 0
      ),
    ])
  )
}
