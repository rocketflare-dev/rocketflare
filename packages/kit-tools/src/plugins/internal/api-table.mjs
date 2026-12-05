/**
 * The API table: every kit member a plugin may import, with the hash of its signature, shipped in
 * kit-tools (`packages/kit-tools/api.json`) so every app has it. It is what lets an app compare a
 * plugin's recorded `hashes` with the kit it is about to run on; the kit repository's ledger
 * (`docs/ledger/`) never reaches an app.
 *
 * Generated in the kit repository by the same run as the ledger (`pnpm kit:ledger`), listed in the
 * release manifest like any kit-tools file, and replaced whole by `kit:upgrade`. Never edited.
 *
 * **The file** (`format` 1; a reader accepts any key it does not know, and refuses a higher format):
 *
 *     {
 *       "format": 1,
 *       "shapeVersion": 1,
 *       "members": {                  every member a plugin may import, by entry as `uses` spells it
 *         "<entry>": {
 *           "<name>": "<12 hex>" | null,
 *           "<name>": "<entry>#<name>",  a re-export: the row of the member that writes it
 *           "<name>": { "hash": "<12 hex>" | null, "refs": ["<name>" | "<entry>#<name>", …]?,
 *                       "deprecated": { "use": "<name>" | null, "since": "<x.y.z>" | null }? }
 *         },
 *         "<alias entry>": "<entry>"  the same members as another entry (a re-export stub)
 *       },
 *       "through": {                  kit-internal types a member's signature reaches, by module
 *         "<package>/./<subpath>": { "<name>": … }
 *       },
 *       "removed": {                  members a release took away, kept so a mismatch can say so
 *         "<entry>#<name>": { "in": "<x.y.z>" | null, "use": "<name>" | null }
 *       }
 *     }
 *
 * - `hash` is the ledger's own (`scripts/lib/ledger-hash.mjs`): one definition. `null` is a member
 *   whose shape the app composes (a contract over the app's units), compared by name only.
 * - `refs` name the rows the signature reaches, resolved by declaration at generation (two kit types
 *   sharing a name are never confused): a bare name is in the row's own entry, anything else is a
 *   full `<entry>#<name>` key. A changed type a member reaches is a change to that member as a
 *   plugin sees it.
 * - A member's key is `<entry>#<name>` wherever it is used (`uses`, `hashes`, `removed`).
 * - `since` and `in` are kit versions. `null` means the release this table belongs to (the version
 *   in `release.json` beside it): a generator cannot know the number of the release it is building.
 *
 * Pure apart from reading files, Node built-ins only, and nothing runs at import time:
 * `pnpm kit:upgrade` reads a TARGET release's table with the same functions.
 */

import fs from 'node:fs'
import path from 'node:path'

/** Where the table sits, repo-relative: beside the release manifest. */
export const API_TABLE_FILE = 'packages/kit-tools/api.json'

/** The format this reader writes and reads; a higher one is refused, never guessed at. */
export const API_TABLE_FORMAT = 1

/** The manifest beside the table, whose `kit.version` is the table's release. */
const RELEASE_MANIFEST_FILE = 'packages/kit-tools/release.json'

const HASH_RE = /^[0-9a-f]{12}$/
const VERSION_RE = /^\d+\.\d+\.\d+$/

const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = v => (typeof v === 'string' ? v : null)
const version = v => (typeof v === 'string' && VERSION_RE.test(v) ? v : null)

/**
 * `json` (text or a parsed object) as a table: `{ table }`, or `{ error }` naming why it cannot be
 * read. Unknown keys are ignored at every level. `kitVersion` is the release the table belongs to
 * (`null` where unknown), which `since: null` and `in: null` stand for.
 */
export function parseApiTable(json, { kitVersion = null } = {}) {
  let data = json
  if (typeof json === 'string') {
    try {
      data = JSON.parse(json)
    } catch (err) {
      return { error: `is not JSON (${err instanceof Error ? err.message : String(err)})` }
    }
  }
  if (!isObj(data)) return { error: 'is not a JSON object' }
  if (!Number.isInteger(data.format)) return { error: 'has no format number' }
  if (data.format > API_TABLE_FORMAT) {
    return {
      error: `is format ${data.format}, and this kit-tools reads format ${API_TABLE_FORMAT} — upgrade the kit first`,
    }
  }
  if (!isObj(data.members)) return { error: 'has no members' }
  // A row is a hash (or null), or `{ hash, refs?, deprecated? }`; a ref with no `#` is a name in
  // the row's own entry.
  const pointers = new Map()
  const readRow = (entry, row, key) => {
    if (typeof row === 'string' && row.includes('#')) {
      pointers.set(key, row)
      return { hash: null, refs: [], deprecated: null }
    }
    if (row === null || typeof row === 'string') {
      return {
        hash: typeof row === 'string' && HASH_RE.test(row) ? row : null,
        refs: [],
        deprecated: null,
      }
    }
    if (!isObj(row)) return null
    const hash = typeof row.hash === 'string' && HASH_RE.test(row.hash) ? row.hash : null
    const refs = (Array.isArray(row.refs) ? row.refs : [])
      .filter(r => typeof r === 'string')
      .map(r => (r.includes('#') ? r : `${entry}#${r}`))
    const deprecated = isObj(row.deprecated)
      ? { use: str(row.deprecated.use), since: version(row.deprecated.since) }
      : null
    return { hash, refs, deprecated }
  }
  const readGroups = (groups, into, aliases) => {
    for (const [entry, names] of Object.entries(groups)) {
      if (typeof names === 'string') {
        aliases?.set(entry, names)
        continue
      }
      if (!isObj(names)) return `has an entry that is not an object: ${entry}`
      for (const [name, row] of Object.entries(names)) {
        const read = readRow(entry, row, `${entry}#${name}`)
        if (!read) return `has a member that is neither a hash nor an object: ${entry}#${name}`
        into.set(`${entry}#${name}`, read)
      }
    }
    return null
  }
  const rows = new Map()
  const aliases = new Map()
  const bad = readGroups(data.members, rows, aliases)
  if (bad) return { error: bad }
  // A re-export written as the member that writes its declaration: the same row.
  for (const [key, target] of pointers) {
    const row = rows.get(target)
    if (!row || pointers.has(target))
      return { error: `has ${key} pointing at ${target}, which is not a member` }
    rows.set(key, row)
  }
  // An alias entry holds exactly its target's members (the app's re-export stubs over a package).
  for (const [alias, target] of aliases) {
    const prefix = `${target}#`
    for (const [key, row] of [...rows]) {
      if (key.startsWith(prefix)) rows.set(`${alias}#${key.slice(prefix.length)}`, row)
    }
  }
  const through = new Map()
  readGroups(isObj(data.through) ? data.through : {}, through, null)
  const removed = new Map()
  for (const [key, row] of Object.entries(isObj(data.removed) ? data.removed : {})) {
    if (!isObj(row)) continue
    removed.set(key, { in: version(row.in), use: str(row.use) })
  }
  const entries = new Set()
  for (const key of [...rows.keys(), ...removed.keys()]) entries.add(entryOf(key))
  return {
    table: {
      format: data.format,
      kitVersion: version(kitVersion),
      members: rows,
      through,
      removed,
      entries,
      /** A member or a `through` row, by key. */
      row: key => rows.get(key) ?? through.get(key) ?? null,
    },
  }
}

/**
 * This checkout's table — `null` when there is none (a kit before 1.0) or it cannot be read; the
 * reason is in `readApiTableState`. Its release is `release.json`'s `kit.version`.
 */
export function readApiTable(repoRoot) {
  return readApiTableState(repoRoot).table
}

/** `{ table, reason }`: the table, or null and why. */
export function readApiTableState(repoRoot) {
  const file = path.join(repoRoot, API_TABLE_FILE)
  if (!fs.existsSync(file)) {
    return { table: null, reason: `this kit ships no API table (${API_TABLE_FILE})` }
  }
  let kitVersion = null
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, RELEASE_MANIFEST_FILE), 'utf8'))
    kitVersion = version(manifest?.kit?.version)
  } catch {
    // No release manifest beside it: the table still reads, with no version to name.
  }
  const parsed = parseApiTable(fs.readFileSync(file, 'utf8'), { kitVersion })
  if (parsed.error) return { table: null, reason: `${API_TABLE_FILE} ${parsed.error}` }
  return { table: parsed.table, reason: null }
}

/** `<entry>` of a `<entry>#<name>` key (the entry may itself hold `#`-free spaces and quotes). */
export function entryOf(key) {
  return key.slice(0, key.lastIndexOf('#'))
}

/** Every row `key` reaches through `refs`, transitively, `key` excluded, sorted. */
export function reachedKeys(table, key) {
  const seen = new Set([key])
  const queue = [key]
  while (queue.length > 0) {
    const row = table.row(queue.pop())
    for (const ref of row?.refs ?? []) {
      if (seen.has(ref)) continue
      seen.add(ref)
      queue.push(ref)
    }
  }
  seen.delete(key)
  return [...seen].sort()
}

/**
 * What `pnpm plugin export` records as `hashes`: `{ "<key>": "<hash>" }` for every used member with
 * a hash and every row it reaches, sorted by key. `{}` with no table.
 */
export function apiTableHashes(uses, table) {
  if (!table) return {}
  const keys = new Set()
  for (const [entry, names] of Object.entries(uses ?? {})) {
    for (const name of names ?? []) {
      const key = `${entry}#${name}`
      if (!table.members.has(key)) continue
      keys.add(key)
      for (const k of reachedKeys(table, key)) keys.add(k)
    }
  }
  const out = {}
  for (const key of [...keys].sort()) {
    const hash = table.row(key)?.hash
    if (typeof hash === 'string') out[key] = hash
  }
  return out
}

/** `@rocketflare/kit-sdk` for `@rocketflare/kit-sdk/ai`: the kit package an entry names, or null. */
const kitPackageOfEntry = entry => entry.match(/^(@[^/]+\/kit-[a-z0-9-]+)(?:\/|$)/)?.[1] ?? null
const packagesOf = new WeakMap()
/** The kit packages the table holds entries of. */
function tablePackages(table) {
  if (!packagesOf.has(table)) {
    const out = new Set()
    for (const e of table.entries) {
      const pkg = kitPackageOfEntry(e)
      if (pkg) out.add(pkg)
    }
    packagesOf.set(table, out)
  }
  return packagesOf.get(table)
}

/**
 * **The comparison**: a plugin's recorded `uses` and `hashes` against an API table.
 *
 *     compareWithApiTable({ uses, hashes }, table) → {
 *       status: 'compatible' | 'incompatible' | 'unknown',
 *       reason: string | null,          why 'unknown' (no table, no recorded hashes)
 *       removed: Finding[],             gone from the table: refuse, never proceed
 *       changed: Finding[],             its own signature differs: refuse unless the person accepts it
 *       warnings: Finding[],            a type it reaches changed, deprecated (with its
 *                                       replacement), unrecorded, gone refs
 *     }
 *
 * Each finding is `{ kind, key, entry, symbol, … }`:
 *
 * - `removed` — the table records the member as removed: `in` (the release, `null` = this table's),
 *   `use` (its replacement, or null);
 * - `missing` — the table has no such member and no record of removing it: the plugin was built
 *   against a NEWER kit, or a member was removed without a record (every release before the table);
 * - `changed` — the member's own signature hash differs from the recorded one (`own: true`;
 *   `through` lists any reached rows that changed too);
 * - `reaches-changed` — the member's own hash matches, and rows it reaches changed (`through`, their
 *   keys). A warning, not a refusal: the closure of a context type spans hundreds of kit types, so
 *   refusing on every one would refuse every plugin at every release and teach people to accept
 *   blindly. The plugin's own tests and typecheck are what judge such a change;
 * - `deprecated` — `use`, `since` (null = this table's release);
 * - `unrecorded` — a used member with a hash in the table and none recorded: cannot be compared;
 * - `gone-refs` — `keys`: recorded rows a member reached that the table no longer has;
 * - `outside-api` — `entry`: a kit package the table does not cover (not part of the plugin API).
 *
 * `status` is `incompatible` when anything is removed, missing or changed. Without recorded `hashes`
 * the comparison is by name only: removed and missing members still count (a name is enough to
 * know it is gone), and the result is `unknown` when nothing is. An entry the table does not cover
 * (a host file) is never judged; a subpath of a kit package the table covers that it does not
 * hold makes each member `missing` (a whole entry gone is no less gone), and an entry of another
 * kit package is `outside-api`, a warning (nothing can compare it). Pure; never throws.
 */
export function compareWithApiTable(recorded, table) {
  const result = { status: 'unknown', reason: null, removed: [], changed: [], warnings: [] }
  if (!table) {
    result.reason = 'there is no API table to compare with'
    return result
  }
  const uses = isObj(recorded?.uses) ? recorded.uses : {}
  const hashes = isObj(recorded?.hashes) ? recorded.hashes : null
  const used = new Set()
  for (const [entry, names] of Object.entries(uses)) {
    if (!Array.isArray(names)) continue
    if (!table.entries.has(entry)) {
      // A kit package subpath the table does not hold. Of a package the table covers, the
      // subpath is gone (or never was): each member is missing, never passed. Of another kit
      // package, it is outside the API a plugin may use: said, since nothing can compare it.
      const pkg = kitPackageOfEntry(entry)
      if (!pkg) continue
      if (!tablePackages(table).has(pkg)) {
        result.warnings.push({ kind: 'outside-api', key: null, entry, symbol: null })
        continue
      }
    }
    for (const symbol of names) {
      if (typeof symbol !== 'string') continue
      const key = `${entry}#${symbol}`
      used.add(key)
      const at = { key, entry, symbol }
      const row = table.members.get(key)
      if (!row) {
        const gone = table.removed.get(key)
        if (gone) result.removed.push({ kind: 'removed', ...at, in: gone.in, use: gone.use })
        else result.removed.push({ kind: 'missing', ...at })
        continue
      }
      if (row.deprecated) {
        result.warnings.push({ kind: 'deprecated', ...at, ...row.deprecated })
      }
      if (!hashes || row.hash === null) continue
      if (!Object.hasOwn(hashes, key)) {
        result.warnings.push({ kind: 'unrecorded', ...at })
        continue
      }
      const own = row.hash !== hashes[key]
      const through = reachedKeys(table, key).filter(k => {
        const hash = table.row(k)?.hash
        return Object.hasOwn(hashes, k) && typeof hash === 'string' && hash !== hashes[k]
      })
      if (own) result.changed.push({ kind: 'changed', ...at, own, through })
      else if (through.length > 0) result.warnings.push({ kind: 'reaches-changed', ...at, through })
    }
  }
  if (hashes) {
    const gone = Object.keys(hashes)
      .filter(k => !used.has(k) && !table.row(k))
      .sort()
    if (gone.length > 0) {
      result.warnings.push({ kind: 'gone-refs', key: null, entry: null, symbol: null, keys: gone })
    }
  }
  if (result.removed.length > 0 || result.changed.length > 0) result.status = 'incompatible'
  else if (hashes) result.status = 'compatible'
  else result.reason = 'the plugin records no hashes, so its uses are compared by name only'
  return result
}

// ---------------------------------------------------------------- words

/** The release a `null` version stands for, as words. */
const release = (v, table) =>
  v ? `kit ${v}` : table?.kitVersion ? `kit ${table.kitVersion}` : 'this kit'

/** The minor after `v` (`1.2.3` → `1.3.0`): the earliest release that may remove a deprecation. */
export function nextMinor(v) {
  if (!VERSION_RE.test(v ?? '')) return null
  const [major, minor] = v.split('.').map(Number)
  return `${major}.${minor + 1}.0`
}

/**
 * One sentence per finding, naming the member and what happened to it in which release. `plugin`
 * is `{ id, version, hashesFrom }`. The caller adds where the member is used and what to do
 * (`apiFindingAdvice`).
 */
export function describeApiFinding(f, table, plugin = {}) {
  const who = `${plugin.id ?? 'the plugin'}${plugin.version ? ` ${plugin.version}` : ''}`
  const member = `\`${f.key}\``
  switch (f.kind) {
    case 'removed':
      return `${who} uses ${member}, which ${release(f.in, table)} removed${f.use ? ` (use \`${f.use}\`)` : ' (no replacement)'}`
    case 'missing':
      return `${who} uses ${member}, which ${release(null, table)} does not have${plugin.hashesFrom ? ` (the plugin was exported against kit ${plugin.hashesFrom})` : ''}`
    case 'changed':
    case 'reaches-changed': {
      const what = [
        ...(f.kind === 'changed' ? ['its own signature'] : []),
        ...f.through.map(k => `\`${k}\`, which it reaches`),
      ].join('; ')
      const since = `since the plugin was exported${plugin.hashesFrom ? ` against kit ${plugin.hashesFrom}` : ''}`
      return f.kind === 'changed'
        ? `${who} uses ${member}, whose signature changed ${since}: ${what}`
        : `${who} uses ${member}, which reaches types that changed ${since}: ${what}`
    }
    case 'deprecated': {
      const since = f.since ?? table?.kitVersion ?? null
      const until = nextMinor(since)
      return `${who} uses ${member}, deprecated since ${release(f.since, table)}${f.use ? ` — use \`${f.use}\`` : ''}${until ? `; a release from ${until} on may remove it` : ''}`
    }
    case 'unrecorded':
      return `${who} uses ${member} and recorded no hash for it, so a change to it cannot be seen`
    case 'gone-refs':
      return `${who} was exported against types this kit no longer has: ${f.keys.map(k => `\`${k}\``).join(', ')}`
    case 'outside-api':
      return `${who} imports \`${f.entry}\`, which is not part of the kit API a plugin may use (no signature hash covers it), so a kit upgrade may break it unseen`
    default:
      return `${who}: ${f.kind} ${member}`
  }
}

/**
 * What the person can do about a finding, as one sentence. `newer` is true when the plugin was
 * exported against a kit newer than this one (`hashesFrom` above the table's release).
 */
export function apiFindingAdvice(f, plugin = {}, table = null) {
  const id = plugin.id ?? '<id>'
  const newer =
    Boolean(plugin.hashesFrom && table?.kitVersion) &&
    compareVersions(plugin.hashesFrom, table.kitVersion) > 0
  const upgradePlugin = `upgrade the plugin to a release built for this kit (\`pnpm plugin upgrade ${id}\`)`
  const upgradeKit = 'upgrade the kit (`pnpm kit:upgrade`)'
  switch (f.kind) {
    case 'removed':
      return `${upgradePlugin}, or remove it (\`pnpm plugin remove ${id}\`). There is no way to install it as it is: its code calls a member this kit does not have`
    case 'missing':
      return newer
        ? `${upgradeKit}: the plugin was built against a newer kit. Or install an older release of the plugin`
        : `${upgradeKit} if the plugin needs a newer one, or ${upgradePlugin}`
    case 'changed':
      return newer
        ? `${upgradeKit}, or ${upgradePlugin}. If the release notes call the change compatible, re-run with \`--accept-changed=${f.key}\``
        : `${upgradePlugin}. If the kit's release notes call the change compatible, re-run with \`--accept-changed=${f.key}\``
    case 'reaches-changed':
      return `run the plugin's tests against this kit; its next release re-exports (\`pnpm plugin export ${id}\`)`
    case 'deprecated':
      return f.use
        ? `nothing yet; the plugin's next release moves to \`${f.use}\``
        : 'nothing yet; the plugin moves off it before the release that removes it'
    default:
      return `re-export the plugin against this kit (\`pnpm plugin export ${id}\`)`
  }
}

/** Numeric `X.Y.Z` order. */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

// ---------------------------------------------------------------- the range a plugin fits

/**
 * The oldest and newest kit release a plugin fits, by its recorded hashes: `tables` is
 * `[{ version, table }]` (any order). A release fits when the comparison is `compatible` (with
 * `acceptChanged`, also when only `changed` findings stand). `{ fits: [versions], oldest, newest,
 * results: [{ version, status, removed, changed }] }`, oldest first. `oldest`/`newest` are the ends
 * of the CONTIGUOUS run that holds the newest fitting release (a plugin that fits 1.0 and 1.3 but
 * not 1.1 is held to 1.3 alone, because the matrix tests a range). Null when none fits.
 */
export function apiRange(recorded, tables, { acceptChanged = false } = {}) {
  const sorted = [...tables].sort((a, b) => compareVersions(a.version, b.version))
  const results = sorted.map(({ version: v, table }) => {
    const r = compareWithApiTable(recorded, table)
    const fits =
      r.status === 'compatible' ||
      (acceptChanged && r.removed.length === 0 && r.status !== 'unknown')
    return {
      version: v,
      status: r.status,
      fits,
      removed: r.removed.map(f => f.key),
      changed: r.changed.map(f => f.key),
      reason: r.reason,
    }
  })
  const fits = results.filter(r => r.fits).map(r => r.version)
  let newest = null
  let oldest = null
  for (let i = results.length - 1; i >= 0; i--) {
    if (results[i].fits) {
      newest = results[i].version
      oldest = newest
      for (let j = i - 1; j >= 0 && results[j].fits; j--) oldest = results[j].version
      break
    }
  }
  return { fits, oldest, newest, results }
}
