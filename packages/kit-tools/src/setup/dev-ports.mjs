/**
 * The local dev port, read in ONE place by every consumer: Vite (`apps/web/vite.config.ts`, which
 * runs the Worker in workerd through `@cloudflare/vite-plugin`, so the UI, the API, `/ws` and every
 * plugin route share it), the dev supervisor (`packages/kit-tools/bin/dev-server.mjs`), the
 * bootstrap and the seed's sign-in hint. The default is the kit's :3000; a machine where it is
 * taken (a Cloudflare Sandbox holds :3000) sets `DEV_PORT` in the shell or in `apps/web/.dev.vars`.
 * The shell wins, then `.dev.vars`, then the default. Types: `dev-ports.d.mts`. The interface
 * the server listens on is `DEV_HOST` (`resolveDevHost`), loopback unless the developer opts in.
 *
 * Two names from the two-process stack: `DEV_UI_PORT` is read as an alias of `DEV_PORT` for one
 * release (with a note), and `DEV_API_PORT` is retired: there is no second server, so a value is
 * reported and ignored.
 *
 * `APP_URL` in `.dev.vars` must follow the port by hand — the Worker builds OAuth redirects,
 * magic links and its CORS/CSRF allow-list from it, and cannot read `process.env`.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readDevVars } from './bootstrap-lib.mjs'

export const DEFAULT_DEV_PORT = 3000

const DEV_VARS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../apps/web/.dev.vars'
)

/** A TCP port from `raw`, or throws naming `key` — a typo must not quietly fall back to :3000. */
function parsePort(key, raw) {
  const text = String(raw).trim()
  const port = /^\d+$/.test(text) ? Number(text) : Number.NaN
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${key}=${raw} is not a port (an integer 1-65535)`)
  }
  return port
}

/** The first non-blank value of `key`: `env`, then `devVars`. */
function pick(key, env, devVars) {
  for (const source of [env, devVars]) {
    const value = source?.[key]
    if (value !== undefined && String(value).trim() !== '') return String(value)
  }
  return undefined
}

/**
 * Pure: `{ port, notes }` from an environment and the parsed `.dev.vars` values. `DEV_PORT` wins
 * over the `DEV_UI_PORT` alias; `notes` are lines for the caller to print (the alias, a retired
 * `DEV_API_PORT`, an `APP_URL` left on another port). Throws on a value that is not a port.
 */
export function resolveDevPort(env = {}, devVars = {}) {
  const notes = []
  const raw = pick('DEV_PORT', env, devVars)
  const alias = pick('DEV_UI_PORT', env, devVars)
  let port = DEFAULT_DEV_PORT
  if (raw !== undefined) port = parsePort('DEV_PORT', raw)
  else if (alias !== undefined) {
    port = parsePort('DEV_UI_PORT', alias)
    notes.push(
      `DEV_UI_PORT is now DEV_PORT (the one dev port): rename it; the old name goes in the next release`
    )
  }
  if (pick('DEV_API_PORT', env, devVars) !== undefined) {
    notes.push(
      `DEV_API_PORT is retired and ignored: the Worker runs inside Vite on DEV_PORT (:${port}); remove it`
    )
  }
  const app = URL.parse(pick('APP_URL', {}, devVars) ?? '')
  if (app && LOOPBACK_HOSTS.has(app.hostname) && Number(app.port || 80) !== port) {
    notes.push(
      `APP_URL in .dev.vars names ${app.origin} and this app runs on :${port}: uploads and sign-in links go to the wrong address. Set it to http://localhost:${port}`
    )
  }
  return { port, notes }
}

/** Pure: the extra hosts Vite should answer for, from a comma-separated `DEV_ALLOWED_HOSTS`. */
export function resolveDevAllowedHosts(env = {}, devVars = {}) {
  const raw = pick('DEV_ALLOWED_HOSTS', env, devVars) ?? ''
  return [
    ...new Set(
      raw
        .split(',')
        .map(h => h.trim())
        .filter(Boolean)
    ),
  ]
}

/** Names that keep the dev server on this machine. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/**
 * Pure: where Vite listens, `{ host, network }`. Unset `DEV_HOST` is `127.0.0.1`, this machine
 * only: dev sign-in (`POST /auth/dev-login`) takes any email address with no password, so the
 * server is never on the network unless the developer asks. IPv4 loopback rather than `localhost`,
 * which Node may resolve to `::1` alone: cfld waits for the port on `127.0.0.1`, while a browser,
 * curl and Node's fetch reach `http://localhost:<port>` either way. `DEV_HOST=true` (or `0.0.0.0`, `::`)
 * listens on every interface, any other value on that address. `network` is whether a value
 * reaches past loopback: the dev supervisor then says so in its ready banner.
 */
export function resolveDevHost(env = {}, devVars = {}) {
  const raw = pick('DEV_HOST', env, devVars)?.trim()
  if (raw === undefined) return { host: '127.0.0.1', network: false }
  return {
    host: raw.toLowerCase() === 'true' ? true : raw,
    network: !LOOPBACK_HOSTS.has(raw.toLowerCase()),
  }
}

/** `apps/web/.dev.vars` parsed, or `{}` when there is none yet (a fresh clone). */
export function readDevVarsFile(file = DEV_VARS) {
  return existsSync(file) ? readDevVars(readFileSync(file, 'utf8')) : {}
}

/** `{ port, notes }` for this checkout: `process.env`, then `apps/web/.dev.vars`, then 3000. */
export function devPort({ env = process.env, devVarsFile = DEV_VARS } = {}) {
  return resolveDevPort(env, readDevVarsFile(devVarsFile))
}

/** Where Vite listens, from `DEV_HOST` (same precedence as `devPort`); `127.0.0.1` when unset. */
export function devHost({ env = process.env, devVarsFile = DEV_VARS } = {}) {
  return resolveDevHost(env, readDevVarsFile(devVarsFile))
}

/** Hosts from `DEV_ALLOWED_HOSTS` (same precedence as `devPort`); `[]` when unset. */
export function devAllowedHosts({ env = process.env, devVarsFile = DEV_VARS } = {}) {
  return resolveDevAllowedHosts(env, readDevVarsFile(devVarsFile))
}
