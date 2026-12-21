/**
 * What a plugin may import from the kit, by name: the PUBLIC rows of the kit's ledger
 * (`packages/kit-tools/ledger/<package>.json`, shipped in every app), keyed as a plugin's `uses` spells them,
 * `@rocketflare/<package>/<subpath>`. A plugin is held to this kit by name only, plus its own
 * typecheck: the kit's ledger and its deprecation rule are the one
 * place the promise is enforced, so a plugin records no signature hashes.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PACKAGE_SCOPE } from '../../repository/source-roots.mjs'

/** Where the ledger lives: a kit-tools package folder from 1.6.0. */
export const LEDGER_DIR = 'packages/kit-tools/ledger'
/** Where a release from 1.0 to 1.5 kept it: read when a tree has no `LEDGER_DIR`. */
export const OLD_LEDGER_DIR = 'docs/ledger'

/**
 * The ledger folder of the tree at `root`, from the repository root: `LEDGER_DIR`, or
 * `OLD_LEDGER_DIR` for a tree from before 1.6.0; null when it has neither.
 */
export function ledgerDirOf(root) {
  for (const dir of [LEDGER_DIR, OLD_LEDGER_DIR]) {
    if (existsSync(path.join(root, dir))) return dir
  }
  return null
}

/**
 * `{ names: Map<entry, Set<name>>, deprecated: Map<'entry#name', { use }> }` over this checkout's
 * ledger, or null when it has none (a kit before 1.0, or a tree that dropped its ledger).
 */
export function readKitNames(repoRoot) {
  const rel = ledgerDirOf(repoRoot)
  if (rel === null) return null
  const dir = path.join(repoRoot, rel)
  const names = new Map()
  const deprecated = new Map()
  let files = 0
  for (const file of readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .sort()) {
    let json
    try {
      json = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
    } catch {
      continue
    }
    if (typeof json?.package !== 'string' || typeof json.rows !== 'object') continue
    files += 1
    for (const [key, row] of Object.entries(json.rows)) {
      if (row?.tier !== 'public') continue
      const entry = entryOfLedgerKey(key)
      if (!entry) continue
      const name = key.slice(key.lastIndexOf('#') + 1)
      if (!names.has(entry.specifier)) names.set(entry.specifier, new Set())
      names.get(entry.specifier).add(name)
      if (row.deprecated) deprecated.set(`${entry.specifier}#${name}`, row.deprecated)
    }
  }
  return files === 0 ? null : { names, deprecated }
}

/**
 * `kit-sdk/./access#AccessScope` → `{ specifier: '@rocketflare/kit-sdk/access' }`, a package's
 * root entry (`kit-evals/.#agentHarness`) → `{ specifier: '@rocketflare/kit-evals' }`, or null.
 */
export function entryOfLedgerKey(key) {
  const root = /^([a-z0-9-]+)\/\.#[^#]+$/.exec(key)
  if (root) return { specifier: `${PACKAGE_SCOPE}${root[1]}` }
  const m = /^([a-z0-9-]+)\/\.\/(.+)#[^#]+$/.exec(key)
  return m ? { specifier: `${PACKAGE_SCOPE}${m[1]}/${m[2]}` } : null
}

/** True when `entry` is a kit package's (`@rocketflare/kit-<x>/…`), the only entries checked here. */
export const isKitEntry = entry =>
  entry.startsWith(`${PACKAGE_SCOPE}kit-`) && entry.indexOf('/', PACKAGE_SCOPE.length) > 0

/**
 * The names a plugin's `uses` (`{ entry: [name] }`) imports from the kit that this kit's public
 * API does not have: `[{ entry, symbol }]`, sorted. Entries outside the kit (the plugin's own,
 * another plugin's, a third-party package) are not this check's.
 */
export function missingKitNames(uses, kit) {
  if (!uses || !kit) return []
  const missing = []
  for (const [entry, list] of Object.entries(uses)) {
    if (!isKitEntry(entry)) continue
    const have = kit.names.get(entry)
    for (const symbol of list ?? []) if (!have?.has(symbol)) missing.push({ entry, symbol })
  }
  return missing.sort((a, b) => `${a.entry}#${a.symbol}`.localeCompare(`${b.entry}#${b.symbol}`))
}

/** The deprecated kit names a plugin's `uses` imports: `[{ entry, symbol, use }]`, sorted. */
export function deprecatedKitNames(uses, kit) {
  if (!uses || !kit) return []
  const found = []
  for (const [entry, list] of Object.entries(uses)) {
    for (const symbol of list ?? []) {
      const d = kit.deprecated.get(`${entry}#${symbol}`)
      if (d) found.push({ entry, symbol, use: d.use ?? null })
    }
  }
  return found.sort((a, b) => `${a.entry}#${a.symbol}`.localeCompare(`${b.entry}#${b.symbol}`))
}

/** One line for a missing name. */
export const missingLine = m =>
  `uses ${m.entry} :: ${m.symbol}, which this kit's public API does not have`

/** One line for a deprecated name. */
export const deprecatedLine = d =>
  `uses ${d.entry} :: ${d.symbol}, deprecated${d.use ? `: use ${d.use}` : ' with no replacement'}`
