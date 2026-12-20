/**
 * Pure helpers for `packages/kit-tools/bin/bootstrap.mjs` — no I/O, no process access, so
 * `packages/kit-tools/tests/config/bootstrap-lib.test.ts` can pin every text transformation the bootstrap
 * performs on files it does not own (`.dev.vars`, the two wrangler tomls) and every parser it
 * applies to another tool's stdout (`pnpm seed`, `wrangler whoami`). Types: `bootstrap-lib.d.mts`.
 *
 * The one import is `upgrade-lib.mjs`, which is pure in the same sense — it owns the reader and the
 * validator for `.rocketflare.json`'s `defaultPlugins`, and a second parser here is what let the
 * bootstrap and `kit:release` disagree about a malformed entry.
 */
import {
  defaultPluginEntries,
  defaultPluginEntryProblems,
} from '../upgrade/internal/upgrade-lib.mjs'

/** The major version in an `.nvmrc` (`24`, `v24.1.0`, `lts/*` → NaN). */
export function parseNvmrc(text) {
  const match = /^\s*v?(\d+)/.exec(text)
  return match ? Number(match[1]) : Number.NaN
}

/** `versionAtLeast('v24.16.0', 24)` → true. Tolerates a leading `v` and trailing text. */
export function versionAtLeast(vString, major) {
  const match = /^\s*v?(\d+)/.exec(vString ?? '')
  return match ? Number(match[1]) >= major : false
}

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/

/** `KEY=`, `KEY=""` and `KEY=''` are all "unset" (config.ts treats a blank secret as absent). */
function isEmptyValue(value) {
  const v = value.trim()
  return v === '' || v === '""' || v === "''"
}

/**
 * Bring a `.dev.vars` up to the example's shape without touching anything a person wrote.
 *
 * - `existingText === null` → start from the example.
 * - Every required key that is empty is filled with `generate()`; a non-empty value is never
 *   overwritten. A required key the file does not have at all is appended, filled.
 * - Comments, blank lines, order and keys the example does not know are preserved byte for byte.
 * - `missing` lists the OPTIONAL keys the example has and the file lacks (a warning, not a fix).
 */
export function fillDevVars(exampleText, existingText, generate, requiredKeys) {
  const source = existingText ?? exampleText
  const lines = source.split('\n')
  const filled = []
  const present = new Set()
  const out = lines.map(line => {
    const match = KEY_LINE.exec(line)
    if (!match) return line
    const [, key, value] = match
    present.add(key)
    if (requiredKeys.includes(key) && isEmptyValue(value)) {
      filled.push(key)
      return `${key}=${generate()}`
    }
    return line
  })
  const exampleKeys = exampleText
    .split('\n')
    .map(line => KEY_LINE.exec(line)?.[1])
    .filter(key => key !== undefined)
  const missing = []
  const appended = []
  for (const key of exampleKeys) {
    if (present.has(key)) continue
    if (requiredKeys.includes(key)) {
      appended.push(`${key}=${generate()}`)
      filled.push(key)
    } else {
      missing.push(key)
    }
  }
  for (const key of requiredKeys) {
    if (!present.has(key) && !exampleKeys.includes(key)) {
      appended.push(`${key}=${generate()}`)
      filled.push(key)
    }
  }
  let text = out.join('\n')
  if (appended.length > 0) {
    if (!text.endsWith('\n')) text += '\n'
    text += `${appended.join('\n')}\n`
  }
  return { text, filled, missing }
}

/** Values of the `KEY=value` lines in a dotenv text (quotes stripped), for verification. */
export function readDevVars(text) {
  const values = {}
  for (const line of text.split('\n')) {
    const match = KEY_LINE.exec(line)
    if (!match) continue
    const raw = match[2].trim()
    values[match[1]] = isEmptyValue(raw) ? '' : raw.replace(/^(["'])(.*)\1$/, '$2')
  }
  return values
}

/**
 * One line naming what this checkout runs on, so nobody reads the compose files for it: the dev
 * port, the dev database (its port, name and compose project, when it is local) and the test
 * database the suite uses (`checkoutDatabaseName`). A part it cannot tell is left out.
 */
export function describeCheckout({
  devPort,
  devDatabaseUrl,
  devProject,
  testDatabaseUrl,
  testDatabase,
}) {
  const db = url => {
    try {
      const u = new URL(url)
      return { port: u.port || '5432', name: decodeURIComponent(u.pathname.slice(1)) }
    } catch {
      return null
    }
  }
  const parts = [`dev :${devPort}`]
  const dev = devDatabaseUrl ? db(devDatabaseUrl) : null
  if (dev)
    parts.push(`dev db ${dev.name} on :${dev.port}${devProject ? ` (project ${devProject})` : ''}`)
  const test = testDatabaseUrl ? db(testDatabaseUrl) : null
  if (test && testDatabase) parts.push(`test db ${testDatabase} on :${test.port}`)
  return parts.join(' · ')
}

/**
 * Where AI traces go (D32), as preflight reports it — read from `.dev.vars` values, never printing
 * one that is a secret (keys, `OTEL_EXPORTER_OTLP_HEADERS`). Mirrors `exporterSettings` in
 * `apps/web/src/api/observability/tracing.ts`: an explicit preset wins, else Langfuse when both
 * keys are set, else generic when an endpoint is. The local `ai_spans` store is always on.
 */
export function describeTracing(values) {
  const langfuseKeys = Boolean(values.LANGFUSE_PUBLIC_KEY && values.LANGFUSE_SECRET_KEY)
  const endpoint = values.OTEL_EXPORTER_OTLP_ENDPOINT || ''
  const preset = values.OBSERVABILITY_PRESET || (langfuseKeys ? 'langfuse' : 'generic')
  const local = 'local ai_spans on'
  if (preset === 'langfuse') {
    if (!langfuseKeys) return `${local}; export off (preset langfuse without both LANGFUSE_* keys)`
    const base = (values.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com').replace(/\/+$/, '')
    return `${local}; exporting to langfuse at ${endpoint || `${base}/api/public/otel`}`
  }
  if (!endpoint) return `${local}; export off (local only — no OTEL_EXPORTER_OTLP_ENDPOINT)`
  const protocol =
    values.OTEL_EXPORTER_OTLP_PROTOCOL || (preset === 'phoenix' ? 'http/protobuf' : 'http/json')
  const headers = values.OTEL_EXPORTER_OTLP_HEADERS ? ', headers set' : ''
  return `${local}; exporting to ${preset} at ${endpoint} (${protocol}${headers})`
}

/**
 * The kit's placeholder rocket, recognised by its drawing rather than its bytes (the rename
 * rewrites the product name in `BrandMark.tsx`'s comment): the body's first path commands with
 * every space removed. `tests/kit-only/placeholder-brand.test.ts` holds it to the kit's three files.
 */
export const KIT_PLACEHOLDER_MARK = 'M25672C222100205144205200L205286'

/** The app's files that draw the kit's placeholder until replaced, from the repository root. */
export const PLACEHOLDER_BRAND_FILES = [
  'apps/web/src/ui/brand/BrandMark.tsx',
  'apps/web/src/ui/public/logo.svg',
  'apps/web/src/ui/public/favicon.svg',
]

const LOGO_URL_LINE = /^\s*APP_LOGO_URL\s*=\s*(["'])(.+?)\1/m

/**
 * What preflight warns about the brand: a toml whose `[vars]` set `APP_LOGO_URL` while a bundled
 * fallback still draws the kit's rocket. The bundled mark shows before `/api/health` answers and
 * wherever the logo image does not decode, so a deployment with its own logo shows the kit's
 * rocket there. `tomls` and `brandFiles` map a path to its text (`null`: no such file). A warning,
 * never a failure: the bundled art is the app's to replace.
 */
export function placeholderBrandWarnings({ tomls, brandFiles }) {
  const setting = Object.entries(tomls)
    .filter(([, text]) => LOGO_URL_LINE.test(text))
    .map(([file]) => file)
  if (setting.length === 0) return []
  const placeholders = Object.entries(brandFiles)
    .filter(([, text]) => text?.replace(/\s+/g, '').includes(KIT_PLACEHOLDER_MARK))
    .map(([file]) => file)
  if (placeholders.length === 0) return []
  return [
    `${setting.join(' and ')}: APP_LOGO_URL is set, but ${placeholders.join(', ')} ${placeholders.length === 1 ? 'is' : 'are'} still the kit's placeholder rocket, drawn before the logo loads and wherever it fails to. Replace ${placeholders.length === 1 ? 'it' : 'them'} with the app's own mark (BrandMark.tsx keeps its className prop)`,
  ]
}

const AI_ON = /^\[ai\]\s*$/
const AI_OFF = /^# \[ai\]\s*$/
const SECTION = /^\s*\[/

/** `'on'` when `[ai]` is live, `'off'` when the bootstrap commented it out, else `'absent'`. */
export function aiBlockState(tomlText) {
  for (const line of tomlText.split('\n')) {
    if (AI_ON.test(line)) return 'on'
    if (AI_OFF.test(line)) return 'off'
  }
  return 'absent'
}

/**
 * What a deploy from each toml would lack: one line per toml whose `[ai]` binding is not live,
 * naming the toml and what to restore. `tomls` maps a path to its text. `off` is exactly the state
 * an older `pnpm bootstrap --offline` committed (every line of the block prefixed `# `);
 * `absent` is a toml with no `[ai]` block at all. A warning, never a failure: Workers AI is
 * optional in code, but a copy that committed `off` once deployed without it ever after.
 */
export function aiBindingWarnings(tomls) {
  const out = []
  for (const [file, text] of Object.entries(tomls)) {
    const state = aiBlockState(text)
    if (state === 'off')
      out.push(
        `${file}: the [ai] block is commented out, as an older \`pnpm bootstrap --offline\` left it, so a deploy from it has no Workers AI. Restore it: \`pnpm bootstrap --online\` (or remove the leading "# " from each line of the block); the local offline switch is DEV_WORKERS_AI=off in .dev.vars`
      )
    else if (state === 'absent')
      out.push(
        `${file}: no [ai] binding, so a deploy from it has no Workers AI. Restore it: add \`[ai]\` with \`binding = "AI"\` (both tomls)`
      )
  }
  return out
}

/**
 * Comment out (`'off'`) or restore (`'on'`) the `[ai]` block, text-level, so every other byte of
 * the toml — including the block's own explanatory comments — survives a round trip.
 *
 * `off` prefixes EVERY line of the block (header, keys and comment lines alike) with `# `, from
 * the `[ai]` header to the next blank line or the next `[section]` header. `on` strips exactly
 * one leading `# ` from every line of that commented block. Because the rule is uniform, an
 * original comment becomes `# # …` and comes back byte-identical; nothing has to be marked.
 * Idempotent: the current state is checked first and a no-op returns the text unchanged.
 * `on` therefore relies on the blank line that ends the block in both tomls (the test pins it):
 * delete that blank line and the following section's comment would be uncommented too.
 */
export function toggleAiBlock(tomlText, mode) {
  const state = aiBlockState(tomlText)
  if (state === 'absent' || state === mode) return tomlText
  const lines = tomlText.split('\n')
  const header = mode === 'off' ? AI_ON : AI_OFF
  const start = lines.findIndex(line => header.test(line))
  let end = start + 1
  if (mode === 'off') {
    while (end < lines.length && lines[end].trim() !== '' && !SECTION.test(lines[end])) end += 1
  } else {
    while (end < lines.length && lines[end].startsWith('# ')) end += 1
  }
  const block = lines.slice(start, end).map(line => (mode === 'off' ? `# ${line}` : line.slice(2)))
  return [...lines.slice(0, start), ...block, ...lines.slice(end)].join('\n')
}

/**
 * The plaintext API key `pnpm seed` prints exactly once, on the line labelled `api key:` — the
 * token after the label, whatever its prefix (an adapted kit renames it). An older seed printed it
 * alone on the line after an "API key (shown ONCE" banner; that is still read. The "already
 * exists" variant prints neither and yields `undefined`.
 */
export function extractSeedKey(stdout) {
  const lines = stdout.split('\n')
  const labelled = lines.map(line => /^\s*api key:\s+(\S+)/.exec(line)?.[1]).find(Boolean)
  if (labelled) return labelled
  const banner = lines.findIndex(line => line.includes('API key (shown ONCE'))
  if (banner === -1) return undefined
  const next = lines.slice(banner + 1).find(line => line.trim() !== '')
  return next?.trim() || undefined
}

// Built, not a literal: a regex literal with the escape byte in it trips biome's control-char rule.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

/**
 * `wrangler whoami` → `{ loggedIn, email?, account? }`. Logged in: "You are logged in with an
 * OAuth Token, associated with the email you@example.com." then a box table whose first data row
 * is `│ Account Name │ Account ID │`. Logged out: "You are not authenticated. Please run
 * `wrangler login`." Hand it stdout and stderr together; ANSI is stripped first.
 */
export function parseWhoami(stdout) {
  const text = (stdout ?? '').replace(ANSI, '')
  if (!/You are logged in with/i.test(text)) return { loggedIn: false }
  const result = { loggedIn: true }
  const email = /associated with the email\s+(\S+?)\.?\s*$/im.exec(text)
  if (email) result.email = email[1]
  const rows = text
    .split('\n')
    .filter(line => line.trim().startsWith('│'))
    .map(line =>
      line
        .split('│')
        .map(cell => cell.trim())
        .filter(cell => cell !== '')
    )
  const data = rows.find(cells => cells.length >= 2 && cells[0] !== 'Account Name')
  if (data) result.account = data[0]
  return result
}

/* --------------------------------------------------------------- dev database --
 * The local Postgres is addressed by ONE value, `DATABASE_URL` in `apps/web/.dev.vars`:
 * every script reads it through dotenv, and `packages/kit-tools/bin/dev-db.mjs` derives the compose
 * port and container name from it. A second checkout on the same machine therefore
 * gets its own port and its own container instead of colliding on 5432. */

/** Test Postgres (`docker-compose.test.yml`, `.env.test`, CI) — never hand it to a dev database. */
export const TEST_DB_PORT = 5433

/**
 * The port to publish Postgres on: `preferred` when it is still available (a re-run must not
 * move a working database), else the first available port from `start`. `isAvailable(port)` is
 * injected — at runtime it means "free, or already published by THIS checkout's container".
 * Returns null when the whole range is taken.
 */
export function chooseDevDbPort({
  preferred,
  isAvailable,
  start = 5432,
  count = 20,
  skip = [TEST_DB_PORT],
}) {
  const blocked = new Set(skip)
  if (preferred && !blocked.has(preferred) && isAvailable(preferred)) return preferred
  for (let port = start; port < start + count; port += 1) {
    if (blocked.has(port) || port === preferred) continue
    if (isAvailable(port)) return port
  }
  return null
}

/**
 * Every host port a running container publishes, and the container publishing it, from
 * `docker ps --format '{{.Names}}\t{{.Ports}}'`. `0.0.0.0:5432->5432/tcp, [::]:5432->5432/tcp`
 * and `127.0.0.1:6000-6001->6000-6001/tcp` both count; an exposed but unpublished `5432/tcp`
 * does not. A port bound by Docker on one address can still look free to a bind test on another
 * (macOS lets a wildcard bind sit beside a loopback one), so this is asked as well.
 */
export function publishedHostPorts(psText) {
  const ports = new Map()
  for (const line of String(psText ?? '').split('\n')) {
    if (!line.trim()) continue
    const [name, published = ''] = line.split('\t')
    for (const m of published.matchAll(/:(\d+)(?:-(\d+))?->/g)) {
      const first = Number(m[1])
      const last = m[2] ? Number(m[2]) : first
      for (let p = first; p <= last && p - first < 1000; p += 1) {
        if (!ports.has(p)) ports.set(p, name)
      }
    }
  }
  return ports
}

/**
 * The dev database's port, decided — never silently moved off a port somebody chose.
 *
 * - `requested` (`--port`, or `DEV_DB_PORT` in the environment) is taken or refused, never moved.
 * - `preferred` is the port `.dev.vars` already carries. When `pinned` (a port this checkout chose
 *   or was given — anything but the example's default) it is likewise kept or refused: moving it
 *   once put a checkout on another project's database. Unpinned (a fresh `.dev.vars` still on the
 *   example's 5432) it may move, and the reason names who holds it.
 * - `holderOf(port)` → null when the port is this checkout's own or free, else a description of
 *   whoever holds it (`container <name>`, `another process`). Asked of ANY port, not just the
 *   scan range: a preferred :5682 is answered for itself.
 *
 * Returns `{ port, moved, reason? }`, or `{ error }` to print and exit non-zero on.
 */
export function planDevDbPort({
  requested = null,
  preferred = null,
  pinned = false,
  holderOf,
  start = 5432,
  count = 20,
  skip = [TEST_DB_PORT],
}) {
  const blocked = new Set(skip)
  const refuse = (port, why) => ({
    error:
      `port ${port} ${why}. Free it, or choose another with ` +
      '`pnpm dev:db:up --port <n>` (it is written to apps/web/.dev.vars)',
  })
  if (requested !== null && requested !== undefined) {
    if (!Number.isInteger(requested) || requested < 1 || requested > 65535) {
      return { error: `--port ${requested} is not a port number` }
    }
    if (blocked.has(requested)) return refuse(requested, 'is reserved for the test database')
    const holder = holderOf(requested)
    return holder ? refuse(requested, `is taken by ${holder}`) : { port: requested, moved: false }
  }
  if (preferred && !blocked.has(preferred)) {
    const holder = holderOf(preferred)
    if (!holder) return { port: preferred, moved: false }
    if (pinned)
      return refuse(preferred, `(DATABASE_URL in apps/web/.dev.vars) is taken by ${holder}`)
    for (let port = start; port < start + count; port += 1) {
      if (blocked.has(port) || port === preferred) continue
      if (!holderOf(port)) {
        return { port, moved: true, reason: `:${preferred} is taken by ${holder}` }
      }
    }
    return { error: `no free port in ${start}–${start + count - 1} for the dev database` }
  }
  for (let port = start; port < start + count; port += 1) {
    if (blocked.has(port)) continue
    if (!holderOf(port)) {
      return {
        port,
        moved: preferred !== null && preferred !== undefined,
        ...(preferred ? { reason: `:${preferred} is reserved for the test database` } : {}),
      }
    }
  }
  return { error: `no free port in ${start}–${start + count - 1} for the dev database` }
}

/** The port in a `postgresql://…` URL, or null when it has none or the URL is unparseable. */
export function databaseUrlPort(url) {
  try {
    const port = new URL(url).port
    return port === '' ? null : Number(port)
  } catch {
    return null
  }
}

/** The same URL with `port` as its port. Returns the input unchanged when it cannot be parsed. */
export function withDatabaseUrlPort(url, port) {
  try {
    const parsed = new URL(url)
    parsed.port = String(port)
    return parsed.toString()
  } catch {
    return url
  }
}

/**
 * `text` with `key=value` set: the existing assignment is rewritten in place (comments and
 * every other line are preserved byte for byte), or appended when the key is absent.
 */
export function upsertDevVar(text, key, value) {
  const lines = (text ?? '').split('\n')
  let found = false
  const out = lines.map(line => {
    const match = KEY_LINE.exec(line)
    if (!match || match[1] !== key) return line
    found = true
    return `${key}=${value}`
  })
  if (found) return out.join('\n')
  let result = out.join('\n')
  if (result !== '' && !result.endsWith('\n')) result += '\n'
  return `${result}${key}=${value}\n`
}

/**
 * A short stable tag for a checkout's absolute path — the suffix that makes this checkout's
 * compose project (and, when the plain one is taken, its container) unique on the machine.
 * djb2: the values only have to differ, not resist anything.
 */
export function checkoutTag(absolutePath) {
  let hash = 5381
  for (const char of String(absolutePath)) hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0
  return hash.toString(36).padStart(7, '0').slice(0, 7)
}

/**
 * What the bootstrap's `plugins` step has to do, given `.rocketflare.json`'s `defaultPlugins` and
 * the ids already installed (D31).
 *
 * Pure, because the interesting part is the arithmetic and not the copying: an entry whose id is
 * already a surface is SKIPPED rather than re-added (a second `pnpm plugin add` of an installed
 * plugin is exit 7), the rest become one `pnpm plugin add <repo>[@ref] [--subdir d] --apply` each,
 * and a malformed entry is a sentence rather than a crash — `defaultPlugins` is hand-edited, and a
 * typo in it must not be the thing that stops a first run.
 *
 * The entry shape is an object, not a bare URL, because the step has to answer "is this one
 * already here?" BEFORE fetching anything, and only the id can answer that.
 */
export function planDefaultPlugins(entries, installedIds = []) {
  const installed = new Set(installedIds)
  const install = []
  const skipped = []
  // Normalised and validated by the ONE reader of this list (`packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`), not
  // by a second parser here. The two used to disagree about a bare string — "not an object" in
  // this file, "an id with no repo" in that one — which is one question with two answers in the
  // file that decides what a fresh clone installs.
  const normalised = defaultPluginEntries({ defaultPlugins: entries })
  const problems = defaultPluginEntryProblems(normalised)
  for (const entry of normalised) {
    const { id, repo, ref, subdir } = entry
    if (!id || !repo) continue
    if (installed.has(id)) {
      skipped.push(id)
      continue
    }
    const spec = ref ? `${repo}@${ref}` : repo
    install.push({
      id,
      spec,
      // `--allow-dirty`: from the second plugin on, the previous one's `db:generate` has left
      // migration files in the tree, and the install must not refuse its own earlier step.
      args: [
        'plugin',
        'add',
        spec,
        ...(subdir ? ['--subdir', subdir] : []),
        '--apply',
        '--allow-dirty',
      ],
    })
  }
  return { install, skipped, problems }
}

/* ------------------------------------------------------------------ arguments --
 * `packages/kit-tools/bin/bootstrap.mjs`'s command line, parsed here so the flag rules are pinned by a test. */

/** A bad command line: the bootstrap prints the message and the usage text, then exits 2. */
export class BootstrapUsageError extends Error {}

/** `postgres://` or `postgresql://` with a host — the only shape `--db-url` accepts. */
export function isPostgresUrl(value) {
  try {
    const url = new URL(value)
    return (url.protocol === 'postgres:' || url.protocol === 'postgresql:') && url.hostname !== ''
  } catch {
    return false
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

/**
 * True when a `DATABASE_URL` points at this machine (loopback) — the shape the Docker dev database
 * has. Anything else (a Neon branch, a LAN host) is "off-box": no compose, no Docker checks.
 * An unparseable URL counts as local, so a typo never switches the Docker checks off.
 */
export function isLocalDatabaseUrl(url) {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname)
  } catch {
    return true
  }
}

/** `host[:port]/db` of a database URL — never the user or password — for a verify line. */
export function databaseUrlTarget(url) {
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname}`
  } catch {
    return '(unparseable DATABASE_URL)'
  }
}

/**
 * The steps `ROCKETFLARE_BOOTSTRAP_SKIP` may name — the names on the `✔ n/10` lines of steps 1–8.
 * Steps 9 and 10 (`cli`, `run`) are already optional through `--no-dev`.
 */
export const BOOTSTRAP_SKIPPABLE_STEPS = [
  'toolchain',
  'install',
  'secrets',
  'database',
  'migrate',
  'plugins',
  'seed',
  'cloudflare',
]

/**
 * `ROCKETFLARE_BOOTSTRAP_SKIP` (comma-separated step names) → the steps to leave out, in step
 * order. For a caller that has already done that work itself (a coding sandbox that ran its own
 * `pnpm install`, made the database and knows it is migrated). An unknown name is a usage error:
 * a typo must not quietly run the step it meant to skip.
 */
export function parseBootstrapSkip(value) {
  const names = (value ?? '')
    .split(',')
    .map(name => name.trim())
    .filter(Boolean)
  const unknown = names.filter(name => !BOOTSTRAP_SKIPPABLE_STEPS.includes(name))
  if (unknown.length > 0) {
    throw new BootstrapUsageError(
      `ROCKETFLARE_BOOTSTRAP_SKIP: unknown step ${unknown.join(', ')} ` +
        `(one of ${BOOTSTRAP_SKIPPABLE_STEPS.join(', ')})`
    )
  }
  return BOOTSTRAP_SKIPPABLE_STEPS.filter(name => names.includes(name))
}

/**
 * `argv` (without node and the script) → the bootstrap's options. Throws `BootstrapUsageError`
 * for anything it does not understand. `env` supplies `DEV_VERBOSE`, `ROCKETFLARE_BOOTSTRAP_SKIP`
 * (→ `skip`; `--no-install` adds `install`) and `ROCKETFLARE_ALLOW_ROOT=1` (→ `allowRoot`).
 */
export function parseBootstrapArgs(argv, env = {}) {
  const skip = new Set(parseBootstrapSkip(env.ROCKETFLARE_BOOTSTRAP_SKIP))
  const opts = {
    yes: false,
    shareDbIgnored: false,
    offline: false,
    online: false,
    dev: true,
    demo: true,
    plugins: true,
    open: true,
    as: 'owner@example.test',
    dbUrl: null,
    driver: null,
    check: false,
    verbose: env.DEV_VERBOSE === '1',
    help: false,
    skip: [],
    allowRoot: env.ROCKETFLARE_ALLOW_ROOT === '1',
  }
  const takeValue = (flag, i, what) => {
    const value = argv[i + 1]
    if (!value || value.startsWith('--')) throw new BootstrapUsageError(`${flag} needs ${what}`)
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    switch (arg) {
      case '--yes':
        opts.yes = true
        break
      case '--offline':
        opts.offline = true
        break
      case '--online':
        opts.online = true
        break
      case '--no-dev':
        opts.dev = false
        break
      case '--no-demo':
        opts.demo = false
        break
      case '--no-plugins':
        opts.plugins = false
        break
      case '--no-install':
        skip.add('install')
        break
      // Kept so an older command line (or doc) still runs. Sharing was only ever a workaround
      // for the fixed port; packages/kit-tools/bin/dev-db.mjs now gives each checkout its own database.
      case '--share-db':
        opts.shareDbIgnored = true
        break
      case '--no-open':
        opts.open = false
        break
      case '--check':
        opts.check = true
        break
      case '--verbose':
        opts.verbose = true
        break
      case '--help':
      case '-h':
        opts.help = true
        break
      case '--as':
        opts.as = takeValue('--as', i, 'an email')
        i += 1
        break
      case '--db-url':
        opts.dbUrl = takeValue('--db-url', i, 'a postgres:// URL')
        i += 1
        break
      case '--driver':
        opts.driver = takeValue('--driver', i, 'neon or postgres')
        i += 1
        break
      default:
        if (arg.startsWith('--driver=')) {
          opts.driver = arg.slice('--driver='.length)
          break
        }
        if (arg.startsWith('--as=')) {
          opts.as = arg.slice('--as='.length)
          break
        }
        if (arg.startsWith('--db-url=')) {
          opts.dbUrl = arg.slice('--db-url='.length)
          if (opts.dbUrl === '') throw new BootstrapUsageError('--db-url needs a postgres:// URL')
          break
        }
        throw new BootstrapUsageError(`unknown option ${arg}`)
    }
  }
  if (opts.offline && opts.online) {
    throw new BootstrapUsageError('--offline and --online exclude each other')
  }
  if (opts.driver !== null && !DATABASE_DRIVERS.includes(opts.driver)) {
    throw new BootstrapUsageError('--driver must be neon or postgres')
  }
  if (opts.driver !== null && opts.check) {
    throw new BootstrapUsageError('--driver and --check exclude each other (preflight only reads)')
  }
  if (opts.driver === 'neon' && opts.dbUrl !== null && !isNeonDatabaseUrl(opts.dbUrl)) {
    throw new BootstrapUsageError(
      '--driver neon needs a Neon --db-url (*.neon.tech): the neon driver speaks only to Neon, ' +
        'or to the local proxy in front of the Docker database. Use --driver postgres for this URL.'
    )
  }
  if (opts.dbUrl !== null) {
    // Never echo the value: it carries a password.
    if (!isPostgresUrl(opts.dbUrl)) {
      throw new BootstrapUsageError('--db-url must be a postgres:// or postgresql:// URL')
    }
    if (opts.check) {
      throw new BootstrapUsageError(
        '--db-url and --check exclude each other (preflight reads DATABASE_URL from .dev.vars)'
      )
    }
  }
  opts.skip = BOOTSTRAP_SKIPPABLE_STEPS.filter(name => skip.has(name))
  return opts
}

/** D35: the two values `DATABASE_DRIVER` takes (apps/web/src/db/client.ts). */
export const DATABASE_DRIVERS = ['neon', 'postgres']

/** A Neon host — the only external database the `neon` driver can reach. */
export function isNeonDatabaseUrl(url) {
  try {
    return new URL(url).hostname.endsWith('.neon.tech')
  } catch {
    return false
  }
}

/**
 * The LOCAL driver the bootstrap writes to `.dev.vars` (D35) — the toml's value is the DEPLOYED
 * one, and `.dev.vars` overrides it for wrangler dev, the scripts and the tests.
 *
 * `--driver` wins. Then `--db-url`: a Neon branch gets `neon`, because a coding sandbox has no TCP
 * out and postgres.js could not reach it at all; any other URL gets `postgres`. Then whatever
 * `.dev.vars` already says (a developer's `dev:db:up --neon` survives a re-run). Else `postgres`:
 * the compose database over TCP, no proxy — the default local setup.
 */
export function localDriverFor({ flag = null, dbUrl = null, existing = '' } = {}) {
  if (flag) return flag
  if (dbUrl) return isNeonDatabaseUrl(dbUrl) ? 'neon' : 'postgres'
  if (DATABASE_DRIVERS.includes(existing)) return existing
  return 'postgres'
}

/**
 * How the Docker-dependent steps behave. Two inputs decide it: `--db-url` (bootstrap against a
 * database this checkout does not run — a Neon branch in a sandbox without Docker) and, for
 * `--check`, whether `.dev.vars`' DATABASE_URL is off-box.
 *
 * - `docker`: step 1 checks `docker info` / `docker compose`
 * - `database`: `'compose'` → step 4 runs `dev-db.mjs up`; `'external'` → it only polls `db:check`
 * - `target`: `host[:port]/db` of the external database (no credentials), else null
 * - `seedEnv`: extra environment for step 7 (`seed.ts` refuses a non-local database without it)
 */
export function bootstrapStepPlan({ dbUrl = null, check = false, devVarsDatabaseUrl } = {}) {
  if (dbUrl) {
    return {
      docker: false,
      database: 'external',
      target: databaseUrlTarget(dbUrl),
      seedEnv: { SEED_ALLOW_REMOTE: '1' },
    }
  }
  if (check && devVarsDatabaseUrl && !isLocalDatabaseUrl(devVarsDatabaseUrl)) {
    return {
      docker: false,
      database: 'external',
      target: databaseUrlTarget(devVarsDatabaseUrl),
      seedEnv: {},
    }
  }
  return { docker: true, database: 'compose', target: null, seedEnv: {} }
}

/** What each `dev-db.mjs` command accepts; `env` takes anything after `--`. */
const DEV_DB_FLAGS = {
  up: ['--json', '--port', '--neon', '--postgres'],
  down: ['--json'],
  status: ['--json'],
  env: [],
}

/**
 * `dev-db.mjs`'s arguments, checked before anything runs: `{ help: true }` for `--help` or `-h`,
 * `{ error }` for an unknown command or flag (a mistyped flag must never stop a database), else
 * `{ command }`. Missing command means `up`; `--port` takes a value (`--port 5440`, `--port=5440`).
 */
export function parseDevDbArgs(argv) {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'up'
  const rest = argv[0] === command ? argv.slice(1) : argv
  const own = rest.indexOf('--') === -1 ? rest : rest.slice(0, rest.indexOf('--'))
  if (own.includes('--help') || own.includes('-h')) return { help: true }
  if (!(command in DEV_DB_FLAGS)) return { error: `unknown command "${command}"` }
  const allowed = DEV_DB_FLAGS[command]
  for (let i = 0; i < own.length; i++) {
    const flag = own[i].split('=')[0]
    if (!allowed.includes(flag)) return { error: `${command} does not take ${own[i]}` }
    if (flag === '--port' && !own[i].includes('=')) {
      if (own[i + 1] === undefined || own[i + 1].startsWith('-'))
        return { error: '--port needs a value' }
      i += 1
    }
  }
  if (command === 'env' && rest.indexOf('--') === -1) return { error: 'env needs -- <command>' }
  return { command }
}
