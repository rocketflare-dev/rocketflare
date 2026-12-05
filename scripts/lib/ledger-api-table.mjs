/**
 * The API table's generator: the rows of the ledger a plugin may import, written to
 * `packages/kit-tools/api.json` so an app can compare a plugin's recorded hashes (the reader and
 * the comparison: `packages/kit-tools/src/plugins/internal/api-table.mjs`). Kit repository only
 * (`kitOnly`); driven by `scripts/kit-ledger.mjs`, in the same run as the ledger.
 *
 * **Which members.** What a plugin may import, keyed as its `uses` spells it:
 *
 * - every row of the plugin entries' ledger (`@/plugins/api#…`, `@rocketflare/shared/…#…`,
 *   `@testkit/…#…`, the CLI's two entries): what every plugin published today records;
 * - every PUBLIC row of the declared package entries (`DECLARED_PACKAGE_ENTRIES`: kit-sdk,
 *   kit-contracts, the test kit's public entries, kit-cli's plugin entries), keyed
 *   `@rocketflare/<package>/<subpath>#<name>`: what a plugin package will record. Kit-internal and
 *   private modules never, and no package a plugin may not import.
 *
 * **Which hash.** The ledger's row hash, unchanged. A member's `refs` are resolved through the
 * ORIGIN of each name its shape mentions (`refOrigins`, the declaration the name stands for), not
 * the name: a member's ref is THE member that writes that declaration (a kit package's first,
 * then by key; every re-export of it points there), else a
 * kit-internal ledger row (`through`, followed transitively), else nothing hashes it and the ref
 * is dropped (counted as `unhashed`). So two kit types sharing a name are never confused, and the
 * table holds only the types a member actually reaches.
 *
 * **Deprecated and removed.** From the previous release's table (`prior`, read at its tag): a
 * member deprecated there keeps its `since` (null there becomes that release); a member it had and
 * this tree has not is `removed`, `in: null` (this release), with the replacement its deprecation
 * named; earlier removals are carried. A member that comes back leaves `removed`.
 */

import {
  API_TABLE_FILE,
  API_TABLE_FORMAT,
  entryOf,
  parseApiTable,
} from '../../packages/kit-tools/src/plugins/internal/api-table.mjs'
import { DECLARED_PACKAGE_ENTRIES } from '../../packages/kit-tools/src/plugins/internal/surface.mjs'
import { PACKAGE_SCOPE } from '../../packages/kit-tools/src/repository/source-roots.mjs'
import { SHAPE_VERSION } from './ledger-hash.mjs'

export { API_TABLE_FILE }

const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** `kit-sdk/./ai#toolCtx` → `{ pkg: 'kit-sdk', subpath: 'ai', name: 'toolCtx' }`. */
function splitPackageKey(key) {
  const hash = key.lastIndexOf('#')
  const head = key.slice(0, hash)
  const slash = head.indexOf('/')
  return {
    pkg: head.slice(0, slash),
    subpath: head.slice(slash + 1).replace(/^\.\//, ''),
    name: key.slice(hash + 1),
  }
}

/**
 * True when a plugin-entry row's signature is the COMPOSITION of the app: a name its shape
 * mentions is declared in an app file (`refOrigins` reaching outside the kit packages and the
 * declared entry files themselves), as `allTables` reaches every installed unit's tables. Such a
 * member changes with what the app installs, so it is compared by name only (no hash), whatever
 * its own declaration's file. `entryFiles` is the set of `LEDGER_ENTRIES` files.
 */
export function composesTheApp(row, entryFiles) {
  for (const origins of Object.values(row.refOrigins ?? {})) {
    for (const origin of origins) {
      const file = origin.slice(0, origin.lastIndexOf('#'))
      if (!file.startsWith('packages/kit-') && !entryFiles.has(file)) return true
    }
  }
  return false
}

/** True when a package row's module is one a plugin may import (`DECLARED_PACKAGE_ENTRIES`). */
export function isDeclaredPackageModule(pkg, subpath, declared = DECLARED_PACKAGE_ENTRIES) {
  const file = `packages/${pkg}/src${subpath ? `/${subpath}` : ''}`
  return declared.some(e => file === e || file.startsWith(`${e}/`))
}

/** The member key a public package row has in a plugin's `uses`. */
export function packageMemberKey(pkg, subpath, name) {
  return `${PACKAGE_SCOPE}${pkg}${subpath ? `/${subpath}` : ''}#${name}`
}

/** Kit-package member keys first: the canonical spelling a ref resolves to. */
const rank = key => (key.startsWith(`${PACKAGE_SCOPE}kit-`) ? 0 : 1)
const canonicalOrder = (a, b) => rank(a) - rank(b) || byKey(a, b)

/**
 * Entries that hold exactly another entry's members (the same names, each the same declaration,
 * hash and deprecation): `Map<alias, target>`, the target a kit-package entry where one fits. The
 * app's re-export stubs (`@rocketflare/shared/<x>` over `@rocketflare/kit-contracts/<x>`, `@testkit/<x>`
 * over `@rocketflare/kit-testkit/<x>`) are aliases; the table writes their members once.
 */
function entryAliases(members) {
  const byEntry = new Map()
  for (const [key, m] of members) {
    const entry = entryOf(key)
    if (!byEntry.has(entry)) byEntry.set(entry, new Map())
    byEntry.get(entry).set(key.slice(entry.length + 1), m)
  }
  const signature = names =>
    [...names]
      .sort(([a], [b]) => byKey(a, b))
      .map(
        ([n, m]) =>
          `${n}\u0000${m.row.origin ?? ''}\u0000${m.hash}\u0000${JSON.stringify(m.row.deprecated ?? null)}`
      )
      .join('\u0001')
  const bySignature = new Map()
  for (const [entry, names] of byEntry) {
    if (names.size === 0) continue
    // A member with no declaration to compare cannot prove two entries hold the same thing.
    if ([...names.values()].some(m => !m.row.origin)) continue
    const sig = signature(names)
    if (!bySignature.has(sig)) bySignature.set(sig, [])
    bySignature.get(sig).push(entry)
  }
  const aliases = new Map()
  for (const group of bySignature.values()) {
    if (group.length < 2) continue
    const [target, ...rest] = [...group].sort((a, b) => canonicalOrder(`${a}#`, `${b}#`))
    for (const alias of rest) aliases.set(alias, target)
  }
  return aliases
}

/**
 * The table: `{ members, aliases, through, removed, counts }`, the maps sorted by key. `members`
 * holds every member, aliases' included (what `parseApiTable` reads back); `aliases` says which
 * entries the file writes as a pointer. `pluginRows` are the plugin entries' rows
 * (`generatePluginEntries`), `packageRows` the packages' (`generate`), both with `refOrigins` and
 * `origin`; `prior` is `{ version, text }` of the previous release's table, or null.
 */
export function buildApiTable({ pluginRows, packageRows, prior = null, declared }) {
  const members = new Map()
  for (const r of pluginRows) {
    members.set(r.key, { hash: r.hash ?? null, row: r })
  }
  const packageByKey = new Map()
  const packageByOrigin = new Map()
  let packageMembers = 0
  for (const r of packageRows) {
    packageByKey.set(r.key, r)
    if (r.origin && typeof r.hash === 'string') {
      if (!packageByOrigin.has(r.origin)) packageByOrigin.set(r.origin, [])
      packageByOrigin.get(r.origin).push(r.key)
    }
    if (r.tier !== 'public') continue
    const { pkg, subpath, name } = splitPackageKey(r.key)
    if (!isDeclaredPackageModule(pkg, subpath, declared)) continue
    members.set(packageMemberKey(pkg, subpath, name), { hash: r.hash ?? null, row: r })
    packageMembers += 1
  }
  for (const list of packageByOrigin.values()) list.sort(byKey)
  const aliases = entryAliases(members)

  // origin → the member keys that hash it, canonical first: what a ref resolves to. An alias
  // entry's keys are left out, so a ref names the entry the file writes.
  const memberByOrigin = new Map()
  for (const [key, m] of members) {
    const origin = m.row.origin
    if (!origin || m.hash === null || aliases.has(entryOf(key))) continue
    if (!memberByOrigin.has(origin)) memberByOrigin.set(origin, [])
    memberByOrigin.get(origin).push(key)
  }
  for (const list of memberByOrigin.values()) list.sort(canonicalOrder)

  const through = new Map()
  const unhashed = new Set()
  const pending = []
  const resolve = origin => {
    const own = memberByOrigin.get(origin)
    if (own) return own[0]
    const internal = packageByOrigin.get(origin)?.[0]
    if (internal) {
      if (!through.has(internal)) {
        through.set(internal, { hash: packageByKey.get(internal).hash, refs: null })
        pending.push(internal)
      }
      return internal
    }
    unhashed.add(origin)
    return null
  }
  const refsOf = (key, row) => {
    const out = new Set()
    for (const origins of Object.values(row.refOrigins ?? {})) {
      for (const origin of origins) {
        if (origin === row.origin) continue
        const ref = resolve(origin)
        if (ref && ref !== key) out.add(ref)
      }
    }
    return [...out].sort(byKey)
  }
  const memberRows = new Map()
  for (const key of [...members.keys()].sort(byKey)) {
    const m = members.get(key)
    const canonical = m.hash === null ? null : (memberByOrigin.get(m.row.origin)?.[0] ?? null)
    memberRows.set(key, {
      hash: m.hash,
      refs: m.hash === null ? [] : refsOf(key, m.row),
      deprecated: m.row.deprecated ? { use: m.row.deprecated.use ?? null, since: null } : null,
      // The member that writes this declaration's row, when it is another one (a re-export).
      same: canonical && canonical !== key ? canonical : null,
    })
  }
  while (pending.length > 0) {
    const key = pending.pop()
    through.get(key).refs = refsOf(key, packageByKey.get(key))
  }

  // The previous release: deprecations keep their first release, removals are recorded.
  const removed = new Map()
  const before = prior ? parseApiTable(prior.text, { kitVersion: prior.version }).table : null
  if (prior && !before) throw new Error(`the API table at ${prior.version} cannot be read`)
  if (before) {
    for (const [key, row] of memberRows) {
      const was = before.members.get(key)?.deprecated
      if (row.deprecated && was) row.deprecated.since = was.since ?? prior.version
    }
    for (const [key, gone] of before.removed) {
      if (!memberRows.has(key)) removed.set(key, { in: gone.in ?? prior.version, use: gone.use })
    }
    for (const [key, row] of before.members) {
      if (!memberRows.has(key)) removed.set(key, { in: null, use: row.deprecated?.use ?? null })
    }
  }

  const sortedThrough = new Map([...through.keys()].sort(byKey).map(k => [k, through.get(k)]))
  const sortedRemoved = new Map([...removed.keys()].sort(byKey).map(k => [k, removed.get(k)]))
  return {
    members: memberRows,
    aliases: new Map([...aliases].sort(([a], [b]) => byKey(a, b))),
    through: sortedThrough,
    removed: sortedRemoved,
    counts: {
      members: memberRows.size,
      fromPluginEntries: pluginRows.length,
      fromPackages: packageMembers,
      aliasEntries: aliases.size,
      unhashedMembers: [...memberRows.values()].filter(r => r.hash === null).length,
      through: sortedThrough.size,
      removed: sortedRemoved.size,
      deprecated: [...memberRows.values()].filter(r => r.deprecated).length,
      unhashedRefs: unhashed.size,
    },
  }
}

const sameDeprecation = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** `Map<key, row>` → `Map<entry, Map<name, row>>`, both sorted. */
function grouped(rows) {
  const out = new Map()
  for (const [key, row] of rows) {
    const entry = entryOf(key)
    if (!out.has(entry)) out.set(entry, new Map())
    out.get(entry).set(key.slice(entry.length + 1), row)
  }
  return out
}

/**
 * The file's text: fixed key order, members grouped by entry and sorted, one member per line, so
 * two runs over one tree write identical bytes and a diff names the member that moved. A member is
 * its hash alone (`"name": "<hash>"`, or `null`) unless it has refs or a deprecation; a ref inside
 * its own entry is its bare name. A re-export with refs is the key of the member that writes its
 * declaration (`"name": "<entry>#<name>"`). An alias entry is written as the entry it equals.
 */
export function renderApiTable({ members, aliases = new Map(), through, removed }) {
  const q = JSON.stringify
  const rowText = (entry, r) => {
    const refs = (r.refs ?? []).map(k => (entryOf(k) === entry ? k.slice(entry.length + 1) : k))
    if (refs.length === 0 && !r.deprecated) return q(r.hash)
    // A re-export with refs: a pointer to the member that writes the declaration, when that row
    // says everything this one would.
    const same = r.same ? members.get(r.same) : null
    if (same && sameDeprecation(same.deprecated, r.deprecated)) return q(r.same)
    const fields = [`"hash": ${q(r.hash)}`]
    if (refs.length) fields.push(`"refs": ${q(refs)}`)
    if (r.deprecated) fields.push(`"deprecated": ${q(r.deprecated)}`)
    return `{ ${fields.join(', ')} }`
  }
  const groups = (rows, skip = new Map()) => {
    const blocks = []
    const byEntry = grouped(rows)
    const entries = [...new Set([...byEntry.keys(), ...skip.keys()])].sort(byKey)
    for (const entry of entries) {
      if (skip.has(entry)) {
        blocks.push(`    ${q(entry)}: ${q(skip.get(entry))}`)
        continue
      }
      const lines = [...byEntry.get(entry)].map(([n, r]) => `      ${q(n)}: ${rowText(entry, r)}`)
      blocks.push(`    ${q(entry)}: {\n${lines.join(',\n')}\n    }`)
    }
    return `{${blocks.length ? `\n${blocks.join(',\n')}\n  ` : ''}}`
  }
  const removedLines = [...removed].map(
    ([k, r]) => `    ${q(k)}: { "in": ${q(r.in)}, "use": ${q(r.use)} }`
  )
  return `{
  "$purpose": ${q('Every kit member a plugin may import, with its signature hash: read by `pnpm plugin check|add|upgrade|list` and `pnpm kit:upgrade`, replaced whole by an upgrade. Generated: never edit it.')},
  "generatedBy": "node scripts/kit-ledger.mjs",
  "format": ${API_TABLE_FORMAT},
  "shapeVersion": ${SHAPE_VERSION},
  "members": ${groups(members, aliases)},
  "through": ${groups(through)},
  "removed": {${removedLines.length ? `\n${removedLines.join(',\n')}\n  ` : ''}}
}
`
}
