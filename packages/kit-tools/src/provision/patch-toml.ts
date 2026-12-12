/**
 * String-level patcher for the two wrangler tomls. `wrangler --update-config` throws on the
 * commented TOML this repo ships, and re-serialising through a TOML library would drop every
 * comment, so the ids, URLs and the routes line are patched with anchored regexes and every
 * other byte is preserved. Pure: `patchToml(text, patch)` → new text; the CLI wrapper at the
 * bottom (`tsx packages/kit-tools/src/provision/patch-toml.ts <file> --hyperdrive-id … --kv-id …`) is what
 * `cf-provision.sh --apply` calls.
 *
 * Idempotent: writing the value already present is a no-op. A DIFFERENT existing (non-placeholder)
 * id throws — an environment's Hyperdrive/KV id is not something to overwrite by accident — unless
 * `force` is set.
 *
 * The database driver is patched here too: `databaseDriver: 'postgres'` sets
 * `DATABASE_DRIVER = "postgres"` and adds the `[[hyperdrive]]` block when it is absent;
 * `databaseDriver: 'neon'` sets `"neon"` and REMOVES the block — wrangler refuses to deploy a
 * Hyperdrive binding whose id does not exist, so a Neon Worker cannot carry one.
 */
import fs from 'node:fs'
import {
  applyWorkerFirstAll,
  isWorkerFirstAll,
  settleReprovision,
  tomlArrayExtent,
  workerFirstPatterns,
} from '../plugins/internal/plugin-lib.mjs'
import { isEntry } from '../repository/repo-paths.mjs'

export type DatabaseDriver = 'neon' | 'postgres'

export interface HyperdriveBlock {
  /** A 32-hex id, or the environment's `<HYPERDRIVE[_STAGING]_ID>` placeholder. */
  id: string
  /** What `wrangler dev` connects to when the block is present (the local compose Postgres). */
  localConnectionString: string
}

export interface TomlPatch {
  /** `[vars] DATABASE_DRIVER`, plus the `[[hyperdrive]]` block it implies (see the header). */
  databaseDriver?: DatabaseDriver
  /** With `databaseDriver: 'postgres'`: the block written when the file has none. */
  hyperdriveBlock?: HyperdriveBlock
  /**
   * `[placement] region = "<provider>:<region>"`, the database's region, in place of
   * `mode = "smart"` or an earlier region. A `host` the app wrote, or no block, is left alone.
   */
  placementRegion?: string
  /**
   * `[vars] DATA_JURISDICTION`: `eu`, `us`, `fedramp`, or `''` for none. Every `[[r2_buckets]]`
   * block then carries `jurisdiction = "<it>"`, or none when blank (`syncR2Jurisdiction`).
   */
  dataJurisdiction?: string
  /** Value for `[[hyperdrive]] id = "<HYPERDRIVE[_STAGING]_ID>"`. */
  hyperdriveId?: string
  /** Value for `[[kv_namespaces]] id = "<KV_RATE_LIMIT[_STAGING]_ID>"`. */
  kvId?: string
  /** `[vars] APP_URL = "…"`. */
  appUrl?: string
  /** `[vars] EMAIL_FROM = "…"`. */
  emailFrom?: string
  /** Un-comment `# routes = [{ pattern = "…", custom_domain = true }]` with this host. */
  routeHost?: string
  /** Public-site hosts routed beside the app host (idempotent; an existing route is kept). */
  siteRouteHosts?: string[]
  /**
   * host → its zone. Given, the app and site hosts are written as zone routes
   * (`{ pattern = "host/*", zone_name }`, each needing a proxied DNS record) instead of custom
   * domains, and a custom-domain entry this script wrote earlier is converted. One Worker on
   * several custom domains of one zone answers a browser a bare 403 when it reuses one host's
   * connection for another (docs/DEPLOY.md § Zone, DNS and multiple hosts).
   */
  routeZones?: Record<string, string>
  /** Insert a `workers_dev` note after `name = …` when the file has no `workers_dev` line. */
  workersDevComment?: string
  /** Plugin binding blocks: inserted if absent, updated in place if present. */
  bindings?: BindingBlock[]
  /** `[[migrations]]` entries appended when the tag is absent; an existing tag is never rewritten. */
  migrations?: MigrationBlock[]
  /** Cron expressions appended to `[triggers] crons` (idempotent). */
  crons?: string[]
  /** `[vars]` keys appended when absent (idempotent; an existing key is left alone). */
  vars?: Array<{ key: string; value: string }>
  /** `[vars]` keys SET to these values: appended when absent, overwritten when different. */
  setVars?: Record<string, string>
  /** Route prefixes appended to `[assets] run_worker_first` as `p` and `p/*` (idempotent). */
  workerFirstPrefixes?: string[]
  /** An installed plugin serves public sites: every request but `/assets/*` reaches the Worker. */
  workerFirstAll?: boolean
  /** Overwrite a different existing id instead of throwing. */
  force?: boolean
}

/**
 * One binding block a plugin declared. `binding` is the identity — the name the
 * Worker reads off `Cloudflare.Env` — so a block carrying it is UPDATED rather than duplicated, and
 * that is what makes re-running `pnpm provision cloudflare <env>` a no-op.
 */
export interface BindingBlock {
  type: 'kv' | 'queue' | 'r2' | 'workflow' | 'durable_object' | 'images'
  binding: string
  /**
   * queue → `queue = "…"`, r2 → `bucket_name = "…"`, workflow → `name = "…"` (all account-scoped).
   * Unused for KV, which is id-referenced, and for a Durable Object, which has no resource name.
   */
  name?: string
  /** KV only: the namespace id, or a `<PLACEHOLDER>` while that environment is unprovisioned. */
  id?: string
  /** queue only: also emit a `[[queues.consumers]]` block for the same queue. */
  consumer?: boolean
  /** workflow / durable_object: the class exported from `src/worker.ts` through the sixth barrel. */
  className?: string
  /** The plugin that declared it — written into the block's comment, for a human reading the toml. */
  pluginId?: string
}

/**
 * One `[[migrations]]` entry — the record of what this Worker has already told Cloudflare about
 * its Durable Object classes. **Append-only and never renumbered**: a tag is an identity, and
 * replaying one under a different meaning loses a namespace and everything stored in it. That is
 * the same rule the SQL migrations follow, for the same reason.
 */
export interface MigrationBlock {
  tag: string
  newClasses?: string[]
  newSqliteClasses?: string[]
  deletedClasses?: string[]
  /** The plugin that declared it — written into the block's comment. */
  pluginId?: string
}

const PLACEHOLDER = /^<[A-Z0-9_]+>$/

/** The default local connection string — the compose Postgres on :5432. */
export const DEFAULT_LOCAL_CONNECTION_STRING =
  'postgresql://rocketflare:rocketflare_pass@localhost:5432/rocketflare_dev'

/** `<HYPERDRIVE_ID>` / `<HYPERDRIVE_STAGING_ID>` — the id a block carries until it is provisioned. */
export function hyperdrivePlaceholder(env: 'staging' | 'production'): string {
  return env === 'staging' ? '<HYPERDRIVE_STAGING_ID>' : '<HYPERDRIVE_ID>'
}

export class TomlPatchError extends Error {}

/**
 * The `<key> = "…"` line that follows a given `binding = "…"` line INSIDE the same block. The
 * intervening lines must each be non-empty (`[^\n]+`), which is what stops the match running past
 * a blank line into the next block and rewriting a different binding's id.
 */
function patchBindingKey(
  text: string,
  binding: string,
  key: string,
  value: string,
  force: boolean,
  idKey = 'binding'
): string {
  const re = new RegExp(
    `(${escapeRe(idKey)}\\s*=\\s*"${escapeRe(binding)}"[^\\n]*\\n(?:[^\\n]+\\n)*?${key}\\s*=\\s*")([^"]*)(")`
  )
  const m = re.exec(text)
  if (!m) throw new TomlPatchError(`no \`${key}\` line found under binding = "${binding}"`)
  const current = m[2]
  if (current === value) return text
  // A placeholder never replaces a real value: `cloudflare <env>` re-declares every plugin binding
  // in BOTH tomls on each run, and must keep the id the other environment's run already wrote.
  if (PLACEHOLDER.test(value) && !PLACEHOLDER.test(current)) return text
  if (!PLACEHOLDER.test(current) && !force) {
    throw new TomlPatchError(
      `binding "${binding}" already has ${key} "${current}" (wanted "${value}"); pass --force to overwrite`
    )
  }
  return text.slice(0, m.index) + m[1] + value + m[3] + text.slice(m.index + m[0].length)
}

/** Replace the quoted value of a top-of-line `KEY = "…"` assignment, keeping any trailing comment. */
function patchVar(text: string, key: string, value: string): string {
  const re = new RegExp(`^(${key}\\s*=\\s*")([^"]*)(")`, 'm')
  const m = re.exec(text)
  if (!m) throw new TomlPatchError(`no \`${key} = "…"\` line found`)
  if (m[2] === value) return text
  return text.slice(0, m.index) + m[1] + value + m[3] + text.slice(m.index + m[0].length)
}

interface RouteEntry {
  /** The entry's TOML source, kept as written so a hand-made route survives a rewrite. */
  raw: string
  /** The hostname the entry routes; a `zone_name` pattern's path is ignored. */
  host: string
}

const customDomain = (host: string): RouteEntry => ({
  raw: `{ pattern = "${host}", custom_domain = true }`,
  host,
})

const zoneRoute = (host: string, zone: string): RouteEntry => ({
  raw: `{ pattern = "${host}/*", zone_name = "${zone}" }`,
  host,
})

function readRoutes(text: string): { start: number; end: number; entries: RouteEntry[] } | null {
  const extent = tomlArrayExtent(text, 'routes')
  if (!extent) return null
  const source = text.slice(extent.start, extent.end).replace(/#[^\n]*/g, '')
  const entries = [...source.slice(source.indexOf('[') + 1).matchAll(/\{[^{}]*\}|"[^"]*"/g)].map(
    ([raw]) => {
      const pattern = raw.startsWith('{')
        ? (/pattern\s*=\s*"([^"]*)"/.exec(raw)?.[1] ?? '')
        : raw.slice(1, -1)
      return { raw, host: pattern.split('/')[0].toLowerCase() }
    }
  )
  return { ...extent, entries }
}

/**
 * Write the app host and every site host, dropping none. A different app host re-points the first
 * entry, unless that entry is a site host, in which case the app host goes in front of it.
 */
function patchRoutes(
  text: string,
  appHost: string | undefined,
  siteHosts: string[],
  zones?: Record<string, string>
): string {
  const active = readRoutes(text)
  const route = (host: string): RouteEntry =>
    zones?.[host] ? zoneRoute(host, zones[host]) : customDomain(host)
  // A custom domain this script wrote becomes a zone route once zones are given; a hand-written
  // entry is never touched.
  const entries = (active?.entries ?? []).map(e =>
    zones?.[e.host] && e.raw === customDomain(e.host).raw ? route(e.host) : e
  )
  const has = (host: string) => entries.some(e => e.host === host)
  if (appHost !== undefined && !has(appHost)) {
    if (entries.length > 0 && !siteHosts.includes(entries[0].host)) entries[0] = route(appHost)
    else entries.unshift(route(appHost))
  }
  for (const host of siteHosts) if (!has(host)) entries.push(route(host))
  const unchanged =
    active !== null &&
    entries.length === active.entries.length &&
    entries.every((e, i) => e.raw === active.entries[i].raw)
  if (unchanged || entries.length === 0) return text
  const line =
    entries.length === 1
      ? `routes = [${entries[0].raw}]`
      : `routes = [\n${entries.map(e => `  ${e.raw},`).join('\n')}\n]`
  if (active) return text.slice(0, active.start) + line + text.slice(active.end)
  // Commented template → un-comment and set the hosts.
  const commented = /^#\s*routes\s*=\s*\[[^\n]*\]/m.exec(text)
  if (!commented) throw new TomlPatchError('no `routes = [...]` line (active or commented) found')
  return text.slice(0, commented.index) + line + text.slice(commented.index + commented[0].length)
}

function patchWorkersDevComment(text: string, comment: string): string {
  if (/^\s*#?\s*workers_dev\s*=/m.test(text)) return text
  const nameLine = /^name\s*=\s*"[^"]*"[^\n]*\n/m.exec(text)
  if (!nameLine) throw new TomlPatchError('no `name = "…"` line found')
  const insertAt = nameLine.index + nameLine[0].length
  const lines = comment
    .split('\n')
    .map(l => `# ${l}`)
    .join('\n')
  return `${text.slice(0, insertAt)}${lines}\n${text.slice(insertAt)}`
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ---- plugin blocks and list appends -------------------------------------------------------

/**
 * The byte range of every array-of-tables block with a given header. A block runs from its header
 * line to the first BLANK line or the next `[` at column 0 — which is how these tomls are
 * written, one blank line between blocks, and it is the only structure this patcher needs. Parsing
 * the document properly would mean re-serialising it, which loses every comment (see the header).
 */
function blockRanges(text: string, header: string): Array<{ start: number; end: number }> {
  const lines = text.split('\n')
  const offsets: number[] = []
  let at = 0
  for (const line of lines) {
    offsets.push(at)
    at += line.length + 1
  }
  const out: Array<{ start: number; end: number }> = []
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== header) continue
    let j = i + 1
    while (j < lines.length && lines[j].trim() !== '' && !/^\[/.test(lines[j])) j++
    out.push({ start: offsets[i], end: offsets[j] ?? text.length })
  }
  return out
}

/** Does any block under `header` carry `key = "value"`? (How a consumer block is identified.) */
function blockHasKeyValue(text: string, header: string, key: string, value: string): boolean {
  const re = new RegExp(`^${escapeRe(key)}\\s*=\\s*"${escapeRe(value)}"\\s*(?:#.*)?$`, 'm')
  return blockRanges(text, header).some(r => re.test(text.slice(r.start, r.end)))
}

/**
 * Insert a whole block after the LAST block of the same kind, so plugin bindings gather beside the
 * built-in ones rather than at the end of the file. With no block of that kind at all — an app that
 * deleted the default R2 bucket, say — the block is appended at the end of the file instead, which is
 * valid TOML and visible in `git diff` either way.
 */
function insertBlock(text: string, header: string, body: string): string {
  const existing = blockRanges(text, header)
  const block = `${body.trimEnd()}\n`
  if (existing.length === 0) {
    const tail = text.endsWith('\n') ? text : `${text}\n`
    return `${tail}\n${block}`
  }
  const at = existing[existing.length - 1].end
  const before = text.slice(0, at)
  // `end` sits ON the blank line that terminates the block (or at EOF), so a blank line goes in
  // front of the new block and the existing one stays behind it — a block that touches its
  // neighbour would also break `blockRanges`, which reads a blank line as the terminator.
  const after = text.slice(at)
  const separated = after === '' || after.startsWith('\n') ? after : `\n${after}`
  return `${before}\n${block}${separated}`
}

/**
 * Where each binding type's block lives, how a block is IDENTIFIED inside that section, and which
 * key carries the per-environment value.
 *
 * `idKey` is not always `binding`, and that is a real wrinkle rather than a preference:
 * `[[durable_objects.bindings]]` spells the binding name as `name` (the app's own
 * `NOTIFICATIONS_HUB` is `name = "NOTIFICATIONS_HUB"`), so a patcher keyed on `binding` would
 * insert a second block beside an existing one every time it ran.
 *
 * `valueKey` is null where the block has nothing that differs per environment — a Durable Object
 * binding is byte-identical in both files, so an upsert is insert-if-absent and nothing else.
 */
const SECTION: Record<
  BindingBlock['type'],
  { header: string; idKey: string; valueKey: string | null }
> = {
  kv: { header: '[[kv_namespaces]]', idKey: 'binding', valueKey: 'id' },
  queue: { header: '[[queues.producers]]', idKey: 'binding', valueKey: 'queue' },
  r2: { header: '[[r2_buckets]]', idKey: 'binding', valueKey: 'bucket_name' },
  workflow: { header: '[[workflows]]', idKey: 'binding', valueKey: 'name' },
  durable_object: { header: '[[durable_objects.bindings]]', idKey: 'name', valueKey: null },
  images: { header: '[images]', idKey: 'binding', valueKey: null },
}

function bindingComment(block: BindingBlock): string {
  const who = block.pluginId ? `plugin ${block.pluginId}` : 'plugin'
  return `# ${who}: declared in its plugin.json; inserted by \`pnpm provision cloudflare <env>\`.`
}

/** `[images]` is one table, so an existing block under another name cannot gain a second binding. */
function refuseOtherImagesBinding(text: string, binding: string): void {
  for (const r of blockRanges(text, '[images]')) {
    const current = /^binding\s*=\s*"([^"]*)"/m.exec(text.slice(r.start, r.end))?.[1]
    if (current && current !== binding)
      throw new TomlPatchError(
        `[images] already declares binding "${current}", and it is a single table: "${binding}" cannot be added beside it`
      )
  }
}

/**
 * Insert or update one plugin binding block. Idempotent by `binding` name: a block that already
 * declares it is UPDATED in place (a different existing, non-placeholder value is refused unless
 * `force`), never duplicated — two blocks for one binding is a toml wrangler accepts and a Worker
 * cannot be reasoned about.
 */
function upsertBindingBlock(text: string, block: BindingBlock, force: boolean): string {
  const section = SECTION[block.type]
  if (!section) throw new TomlPatchError(`unsupported binding type "${block.type}"`)
  if (block.type === 'workflow' || block.type === 'durable_object') {
    if (!block.className)
      throw new TomlPatchError(
        `binding "${block.binding}": className is required for a ${block.type}`
      )
  }
  if (block.type === 'images') refuseOtherImagesBinding(text, block.binding)
  const value = block.type === 'kv' ? block.id : block.name
  if (section.valueKey !== null && value === undefined)
    throw new TomlPatchError(
      `binding "${block.binding}": ${block.type === 'kv' ? 'id' : 'name'} is required`
    )
  let out = text
  const declared = new RegExp(
    `^${escapeRe(section.idKey)}\\s*=\\s*"${escapeRe(block.binding)}"\\s*(?:#.*)?$`,
    'm'
  )
  if (blockRanges(out, section.header).some(r => declared.test(out.slice(r.start, r.end)))) {
    // Only the per-environment value is ever rewritten. `class_name` is identical in both files and
    // a plugin may not rename a class across releases (expand/contract, like every other name), so
    // patching it would be writing over something nothing is allowed to have changed.
    if (section.valueKey !== null && value !== undefined) {
      out = patchBindingKey(
        out,
        block.binding,
        section.valueKey,
        value as string,
        force,
        section.idKey
      )
    }
  } else {
    const lines = [bindingComment(block), section.header]
    if (block.type === 'durable_object') {
      lines.push(`name = "${block.binding}"`, `class_name = "${block.className}"`)
    } else {
      lines.push(`binding = "${block.binding}"`)
      if (section.valueKey) lines.push(`${section.valueKey} = "${value}"`)
      if (block.className) lines.push(`class_name = "${block.className}"`)
    }
    out = insertBlock(out, section.header, lines.join('\n'))
  }
  if (block.type === 'queue' && block.consumer && value !== undefined) {
    const header = '[[queues.consumers]]'
    if (!blockHasKeyValue(out, header, 'queue', value)) {
      // The default consumer settings: a plugin that wants different ones edits the block.
      out = insertBlock(
        out,
        header,
        `${header}\nqueue = "${value}"\nmax_batch_size = 10\nmax_batch_timeout = 5\nmax_retries = 3\nretry_delay = 60`
      )
    }
  }
  return out
}

/**
 * Append values to a `key = [ … ]` array, skipping any already present. Multi-line arrays (the
 * default `crons` and `run_worker_first`) keep their one-entry-per-line shape and its indentation;
 * a single-line array stays single-line.
 */
function appendToArray(text: string, key: string, values: string[]): string {
  const extent = tomlArrayExtent(text, escapeRe(key))
  if (!extent) throw new TomlPatchError(`no \`${key} = [...]\` array found`)
  const inner = text.slice(text.indexOf('[', extent.start) + 1, extent.end - 1)
  // The array's VALUES: a string named in a comment (the kit's crons comment quotes the analytics
  // plugin's "15 * * * *") is not one, and counting it skipped writing that very cron.
  const present = new Set(
    [...inner.matchAll(/"([^"]*)"|#[^\n]*/g)].filter(x => x[1] !== undefined).map(x => x[1])
  )
  const missing = values.filter(v => !present.has(v))
  if (missing.length === 0) return text
  let replacement: string
  if (inner.includes('\n')) {
    const indentMatch = /\n([ \t]+)\S/.exec(inner)
    const indent = indentMatch?.[1] ?? '  '
    const added = missing.map(v => `${indent}"${v}",`).join('\n')
    const trailing = /\n[ \t]*$/.test(inner)
      ? inner.replace(/\n[ \t]*$/, '')
      : inner.replace(/\s+$/, '')
    const closeIndent = /\n([ \t]*)$/.exec(inner)?.[1] ?? ''
    replacement = `${key} = [${trailing}\n${added}\n${closeIndent}]`
  } else {
    const items = [...present, ...missing].map(v => `"${v}"`).join(', ')
    replacement = `${key} = [${items}]`
  }
  return text.slice(0, extent.start) + replacement + text.slice(extent.end)
}

/**
 * Append `KEY = "value"` to `[vars]` when the key is absent, placed after the LAST assignment in
 * the table rather than at its end — the default `[vars]` closes with a comment about secrets, and
 * a new key belongs above it. An existing key is left exactly as it is: its value is the operator's.
 */
function appendVar(text: string, key: string, value: string): string {
  if (new RegExp(`^${escapeRe(key)}\\s*=`, 'm').test(text)) return text
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.trim() === '[vars]')
  if (start === -1) throw new TomlPatchError('no `[vars]` table found')
  let last = -1
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\[/.test(lines[i])) break
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(lines[i])) last = i
  }
  if (last === -1) last = start
  const insertAt = lines.slice(0, last + 1).reduce((n, l) => n + l.length + 1, 0)
  return `${text.slice(0, insertAt)}${key} = "${value}"\n${text.slice(insertAt)}`
}

/**
 * Append a `[[migrations]]` entry when its tag is absent. An existing tag is left EXACTLY as it is,
 * whatever it says: the tag is the identity Cloudflare has already acted on, so rewriting one is
 * how a Durable Object namespace and its contents are lost.
 */
function appendMigration(text: string, block: MigrationBlock): string {
  const header = '[[migrations]]'
  if (blockHasKeyValue(text, header, 'tag', block.tag)) return text
  const lines = [
    `# ${block.pluginId ? `plugin ${block.pluginId}` : 'plugin'}: Durable Object classes, appended by \`pnpm provision cloudflare <env>\`.`,
    '# Append-only — never renumber or rewrite a tag Cloudflare has already applied.',
    header,
    `tag = "${block.tag}"`,
  ]
  const list = (key: string, classes?: string[]) => {
    if (!classes?.length) return
    lines.push(`${key} = [${classes.map(c => `"${c}"`).join(', ')}]`)
  }
  list('new_classes', block.newClasses)
  list('new_sqlite_classes', block.newSqliteClasses)
  list('deleted_classes', block.deletedClasses)
  return insertBlock(text, header, lines.join('\n'))
}

// ---- database driver ----------------------------------------------------------------------

/** The byte ranges of every `[[hyperdrive]]` block that declares `binding = "HYPERDRIVE"`. */
function hyperdriveBlocks(text: string): Array<{ start: number; end: number }> {
  const declared = /^binding\s*=\s*"HYPERDRIVE"\s*(?:#.*)?$/m
  return blockRanges(text, '[[hyperdrive]]').filter(r => declared.test(text.slice(r.start, r.end)))
}

/** Does the text declare the `HYPERDRIVE` binding? (What `postgres` needs and `neon` must not have.) */
export function hasHyperdriveBlock(text: string): boolean {
  return hyperdriveBlocks(text).length > 0
}

/** The driver the toml selects: `[vars] DATABASE_DRIVER`, missing meaning `postgres` (as `loadConfig`). */
export function readDatabaseDriver(text: string): DatabaseDriver {
  return readTomlString(text, 'DATABASE_DRIVER') === 'neon' ? 'neon' : 'postgres'
}

/** Set `DATABASE_DRIVER`, inserting it after `TENANT_SCOPE_MODE` (else at the end of `[vars]`). */
function setDriverVar(text: string, driver: DatabaseDriver): string {
  if (/^DATABASE_DRIVER\s*=/m.test(text)) return patchVar(text, 'DATABASE_DRIVER', driver)
  const anchor = /^TENANT_SCOPE_MODE\s*=[^\n]*\n/m.exec(text)
  if (!anchor) return appendVar(text, 'DATABASE_DRIVER', driver)
  const at = anchor.index + anchor[0].length
  return `${text.slice(0, at)}DATABASE_DRIVER = "${driver}"\n${text.slice(at)}`
}

// ---- email sender -------------------------------------------------------------------------

export type EmailSender = 'resend' | 'cloudflare'

/** The sender the toml selects: `[vars] EMAIL_SENDER`, missing meaning `resend` (as `loadConfig`). */
export function readEmailSender(text: string): EmailSender {
  return readTomlString(text, 'EMAIL_SENDER') === 'cloudflare' ? 'cloudflare' : 'resend'
}

/** Does the text declare the `EMAIL` `[[send_email]]` binding? (What `cloudflare` sends through.) */
export function hasSendEmailBlock(text: string): boolean {
  return blockHasKeyValue(text, '[[send_email]]', 'name', 'EMAIL')
}

/** Drop every HYPERDRIVE block and the blank line that separated it from the next. */
function removeHyperdriveBlocks(text: string): string {
  let out = text
  for (const r of hyperdriveBlocks(text).reverse()) {
    const end = out.slice(r.end, r.end + 1) === '\n' ? r.end + 1 : r.end
    out = out.slice(0, r.start) + out.slice(end)
  }
  return out
}

/**
 * Insert the HYPERDRIVE block where the default toml keeps it: just above the KV block's leading
 * comment, so the database binding reads first in the bindings section. No KV block → the end of
 * the file.
 */
function insertHyperdriveBlock(text: string, block: HyperdriveBlock): string {
  const body = [
    '[[hyperdrive]]',
    '# DATABASE_DRIVER = "postgres" (D35): Postgres through Hyperdrive. Written by `pnpm provision',
    '# cloudflare <env> --driver postgres`; `--driver neon` removes it. `wrangler dev` ignores `id`',
    '# and uses localConnectionString (.dev.vars DATABASE_DRIVER=postgres uses DATABASE_URL anyway).',
    'binding = "HYPERDRIVE"',
    `id = "${block.id}"`,
    `localConnectionString = "${block.localConnectionString}"`,
  ].join('\n')
  const lines = text.split('\n')
  let at = lines.findIndex(l => l.trim() === '[[kv_namespaces]]')
  if (at === -1) return insertBlock(text, '[[hyperdrive]]', body)
  while (at > 0 && /^#/.test(lines[at - 1])) at--
  const offset = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0)
  return `${text.slice(0, offset)}${body}\n\n${text.slice(offset)}`
}

/** What `DATA_JURISDICTION` may name: the jurisdictions R2, KV and Durable Objects all accept. */
export const DATA_JURISDICTIONS = ['eu', 'us', 'fedramp'] as const

/**
 * Every `[[r2_buckets]]` block carries `jurisdiction = "<DATA_JURISDICTION>"`, or no such line
 * when the var is blank or absent: the binding names where its bucket was created, and the
 * buckets are created where the var says (`cf-provision.sh`). Byte-preserving like the rest.
 */
function syncR2Jurisdiction(text: string): string {
  const jurisdiction = readTomlString(text, 'DATA_JURISDICTION') ?? ''
  if (jurisdiction !== '' && !(DATA_JURISDICTIONS as readonly string[]).includes(jurisdiction))
    throw new TomlPatchError(
      `DATA_JURISDICTION "${jurisdiction}" is not one of ${DATA_JURISDICTIONS.join(', ')} (or blank)`
    )
  let out = text
  // Last block first, so the offsets of the earlier ones still hold.
  for (const r of blockRanges(out, '[[r2_buckets]]').reverse()) {
    const lines = out.slice(r.start, r.end).split('\n')
    const kept = lines.filter(l => !/^jurisdiction\s*=/.test(l))
    if (jurisdiction) {
      const named = kept.findIndex(l => /^bucket_name\s*=/.test(l))
      const at = named === -1 ? kept.findIndex(l => /^binding\s*=/.test(l)) : named
      kept.splice(at + 1, 0, `jurisdiction = "${jurisdiction}"`)
    }
    out = out.slice(0, r.start) + kept.join('\n') + out.slice(r.end)
  }
  return out
}

/**
 * Has the cloudflare phase run on this toml: the `RATE_LIMIT_KV` id is a real one (or, with no
 * such block, nothing is a placeholder)? Its storage then exists where it was created.
 */
export function isProvisionedToml(text: string): boolean {
  const kv = /binding\s*=\s*"RATE_LIMIT_KV"[^\n]*\n(?:[^\n]+\n)*?id\s*=\s*"([^"]*)"/.exec(text)
  return kv ? !PLACEHOLDER.test(kv[1]) : tomlPlaceholders(text).length === 0
}

/**
 * What the `neon` phase does with `DATA_JURISDICTION` (`target`: `eu`, or `''` for none) over
 * both tomls. It writes the target while no toml has storage yet, or when every toml already
 * says it; it never changes the var over storage the cloudflare phase created, since a bucket's
 * or a namespace's jurisdiction is fixed at creation and moving one is the runbook's
 * (docs/DEPLOY.md § Moving an existing app into a jurisdiction).
 */
export function planDataJurisdiction(
  target: string,
  tomls: readonly string[]
): { write: string } | { keep: string } {
  const current = tomls.map(t => readTomlString(t, 'DATA_JURISDICTION') ?? '')
  if (current.every(c => c === target)) return { write: target }
  if (tomls.some(isProvisionedToml)) return { keep: current[0] ?? '' }
  return { write: target }
}

const PLACEMENT_REGION = /^(aws|gcp|azure):[a-z0-9-]+$/
const PLACEMENT_COMMENT = '# the database’s region (docs/DEPLOY.md); never jobs or crons'

function patchPlacement(text: string, region: string): string {
  if (!PLACEMENT_REGION.test(region))
    throw new TomlPatchError(
      `[placement] region "${region}" is not <provider>:<region> with provider aws, gcp or azure (e.g. aws:eu-west-2)`
    )
  const lines = text.split('\n')
  const header = lines.findIndex(l => l.trim() === '[placement]')
  if (header === -1) return text
  for (let i = header + 1; i < lines.length && !lines[i].startsWith('['); i++) {
    if (!/^(mode\s*=\s*"smart"|region\s*=)/.test(lines[i])) continue
    lines[i] = `${`region = "${region}"`.padEnd(39)} ${PLACEMENT_COMMENT}`
    return lines.join('\n')
  }
  return text
}

function patchDatabaseDriver(
  text: string,
  driver: DatabaseDriver,
  block: HyperdriveBlock | undefined
): string {
  let out = setDriverVar(text, driver)
  if (driver === 'neon') return removeHyperdriveBlocks(out)
  if (!hasHyperdriveBlock(out)) {
    if (!block)
      throw new TomlPatchError(
        'DATABASE_DRIVER = "postgres" needs a [[hyperdrive]] block and none was given to write'
      )
    out = insertHyperdriveBlock(out, block)
  }
  return out
}

export function patchToml(text: string, patch: TomlPatch): string {
  let out = text
  const force = patch.force ?? false
  // First: a `postgres` switch creates the block the `hyperdriveId` below is patched into.
  if (patch.databaseDriver !== undefined)
    out = patchDatabaseDriver(out, patch.databaseDriver, patch.hyperdriveBlock)
  if (patch.placementRegion !== undefined) out = patchPlacement(out, patch.placementRegion)
  if (patch.hyperdriveId !== undefined)
    out = patchBindingKey(out, 'HYPERDRIVE', 'id', patch.hyperdriveId, force)
  if (patch.kvId !== undefined) out = patchBindingKey(out, 'RATE_LIMIT_KV', 'id', patch.kvId, force)
  if (patch.appUrl !== undefined) out = patchVar(out, 'APP_URL', patch.appUrl)
  if (patch.emailFrom !== undefined) out = patchVar(out, 'EMAIL_FROM', patch.emailFrom)
  if (patch.routeHost !== undefined || patch.siteRouteHosts?.length)
    out = patchRoutes(out, patch.routeHost, patch.siteRouteHosts ?? [], patch.routeZones)
  if (patch.workersDevComment !== undefined)
    out = patchWorkersDevComment(out, patch.workersDevComment)
  for (const block of patch.bindings ?? []) out = upsertBindingBlock(out, block, force)
  for (const block of patch.migrations ?? []) out = appendMigration(out, block)
  if (patch.crons?.length) out = appendToArray(out, 'crons', patch.crons)
  // Already `/*`: the prefix reaches the Worker, and appending would break the two-entry value.
  // A prefix written after the toml widened is absent from the kept original; provisioning again
  // after a `plugin remove` adds it back.
  if (patch.workerFirstPrefixes?.length && !isWorkerFirstAll(out))
    out = appendToArray(out, 'run_worker_first', workerFirstPatterns(patch.workerFirstPrefixes))
  if (patch.workerFirstPrefixes !== undefined)
    out = settleReprovision(out, patch.workerFirstPrefixes)
  if (patch.workerFirstAll) out = applyWorkerFirstAll(out)
  for (const v of patch.vars ?? []) out = appendVar(out, v.key, v.value)
  for (const [key, value] of Object.entries(patch.setVars ?? {}))
    out = patchVar(appendVar(out, key, value), key, value)
  if (patch.dataJurisdiction !== undefined)
    out = patchVar(
      appendVar(out, 'DATA_JURISDICTION', ''),
      'DATA_JURISDICTION',
      patch.dataJurisdiction
    )
  // A plugin's bucket inserted above takes the jurisdiction the others have.
  if (patch.dataJurisdiction !== undefined || patch.bindings?.some(b => b.type === 'r2'))
    out = syncR2Jurisdiction(out)
  return out
}

/** Read a top-level `KEY = "…"` (or `[vars]` key) value without parsing the whole document. */
export function readTomlString(text: string, key: string): string | undefined {
  const m = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, 'm').exec(text)
  return m?.[1]
}

/** Every `<PLACEHOLDER>` string value still present in the text. */
export function tomlPlaceholders(text: string): string[] {
  return [...text.matchAll(/"(<[A-Z0-9_]+>)"/g)].map(m => m[1])
}

/** Patch a file in place; returns whether anything changed. */
export function patchTomlFile(file: string, patch: TomlPatch): boolean {
  const before = fs.readFileSync(file, 'utf8')
  const after = patchToml(before, patch)
  if (after === before) return false
  fs.writeFileSync(file, after)
  return true
}

// ---- CLI ---------------------------------------------------------------------------------

function usage(): never {
  console.error(
    'usage: tsx packages/kit-tools/src/provision/patch-toml.ts <toml> [--database-driver neon|postgres [--local-connection-string URL]] [--hyperdrive-id ID] [--kv-id ID] [--data-jurisdiction eu|us|fedramp|""] [--app-url URL] [--email-from "Name <a@b>"] [--route-host HOST] [--binding \'{"type":"kv","binding":"X","id":"…"}\']… [--force]'
  )
  process.exit(2)
}

function main(argv: string[]) {
  const file = argv[0]
  if (!file || file.startsWith('--')) usage()
  const patch: TomlPatch = {}
  let localConnectionString = DEFAULT_LOCAL_CONNECTION_STRING
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) usage()
      return v
    }
    if (a === '--binding') {
      const raw = next()
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        console.error(`--binding is not valid JSON: ${raw}`)
        process.exit(2)
      }
      patch.bindings = [...(patch.bindings ?? []), parsed as BindingBlock]
    } else if (a === '--database-driver') {
      const v = next()
      if (v !== 'neon' && v !== 'postgres') usage()
      patch.databaseDriver = v
    } else if (a === '--local-connection-string') localConnectionString = next()
    else if (a === '--hyperdrive-id') patch.hyperdriveId = next()
    else if (a === '--kv-id') patch.kvId = next()
    else if (a === '--data-jurisdiction') patch.dataJurisdiction = next()
    else if (a === '--app-url') patch.appUrl = next()
    else if (a === '--email-from') patch.emailFrom = next()
    else if (a === '--route-host') patch.routeHost = next()
    else if (a === '--force') patch.force = true
    else usage()
  }
  if (patch.databaseDriver === 'postgres') {
    // The id arrives through --hyperdrive-id (patched into the new block right after); until then
    // the block carries the environment's placeholder, exactly as a fresh toml does.
    const staging = /staging/.test(file)
    patch.hyperdriveBlock = {
      id: patch.hyperdriveId ?? hyperdrivePlaceholder(staging ? 'staging' : 'production'),
      localConnectionString,
    }
  }
  try {
    const changed = patchTomlFile(file, patch)
    console.log(`${file}: ${changed ? 'patched' : 'already up to date'}`)
  } catch (err) {
    console.error(`${file}: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

if (isEntry(import.meta.url)) main(process.argv.slice(2))
