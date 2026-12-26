/**
 * One TEST database per checkout (docs/CONCEPTS.md §4). Every checkout on a machine — the main
 * one, each git worktree, each copy — reaches the same compose Postgres on :5433, and the suite
 * truncates every table when it starts. Sharing one database there meant one checkout's truncate
 * landing in the middle of another's run (lock queues, `deadlock detected`), and one branch's
 * tables failing another branch's `rls-coverage`. So the database the suite uses is named from
 * the checkout: `.env.test`'s database (`<snake>_test`, named for the app) plus a short
 * hash of the checkout's real path, `<snake>_test_1a2b3c4d`.
 *
 * - `apps/web/vitest.config.ts` (and `pnpm eval`) rewrite `DATABASE_URL` / `APP_DATABASE_URL` to
 *   it before anything connects, so every way of starting vitest lands in the same place.
 * - `packages/kit-testkit/src/setup/setup.ts` creates it on first use (`ensureTestDatabase`), records the checkout path in
 *   `COMMENT ON DATABASE`, then migrates it as before. A database of this checkout's whose applied
 *   migrations are not a prefix of the checkout's journal (`historyDiverges` in ./internal/test-db-history.mjs: a checkout removed and
 *   made again at the same path, a replant worktree planted again) is dropped and created again.
 * - `pnpm test:db:prune` drops the ones whose checkout no longer exists.
 *
 * Only a LOCAL URL naming exactly `.env.test`'s database is rewritten: a remote target (a Neon gate
 * branch, `TEST_DATABASE_EPHEMERAL=1`) and a URL someone pointed at another database are used as
 * given.
 */
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository root this file belongs to — never the caller's cwd. */
export const CHECKOUT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../..'
)
export const ENV_TEST_FILE = path.join(CHECKOUT_ROOT, 'apps/web/.env.test')

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
/** `COMMENT ON DATABASE` of a per-checkout database starts with this; prune reads nothing else. */
export const COMMENT_PREFIX = 'rocketflare-test-checkout:'

/**
 * The checkout's path as the filesystem names it: symlinks resolved (`/tmp` → `/private/tmp` on
 * macOS) and, through the native call, its real letter case, so two spellings of one checkout
 * share a database.
 */
export function checkoutPath(root = CHECKOUT_ROOT) {
  try {
    return realpathSync.native(root)
  } catch {
    return path.resolve(root)
  }
}

/** 8 hex characters of SHA-256 over the path's UTF-8 bytes: the same on every Node version. */
export function checkoutHash(realPath) {
  return createHash('sha256').update(String(realPath), 'utf8').digest('hex').slice(0, 8)
}

/**
 * `text` with each `${NAME}` and `${NAME:-default}` replaced from `env`, as dotenv-cli (through
 * dotenv-expand) and Docker Compose read `.env.test` and `docker-compose.test.yml`: an unset or
 * empty `NAME` takes the default, or `''` without one. So a copy may publish its test database on
 * `${TEST_DB_PORT:-5435}` and every reader of the two files sees the port the run uses.
 * @param {string} text
 * @param {Record<string, string | undefined>} [env]
 */
export function expandVars(text, env = process.env) {
  return String(text).replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (_, name, fallback) => {
      const value = env[name]
      return value !== undefined && value !== '' ? value : (fallback ?? '')
    }
  )
}

/** `.env.test`'s `DATABASE_URL`, its `${NAME:-default}` expanded from `env`, or null. */
export function envTestDatabaseUrl(envTestText, env = process.env) {
  return envTestValue(envTestText, 'DATABASE_URL', env)
}

/** The value `.env.test` gives `name`, expanded from `env`, or null. */
export function envTestValue(envTestText, name, env = process.env) {
  const line = String(envTestText ?? '')
    .split('\n')
    .find(l => l.startsWith(`${name}=`))
  const raw = line?.slice(name.length + 1).match(/^\S+/)?.[0]
  return raw ? expandVars(raw, env) : null
}

/** The database `.env.test`'s `DATABASE_URL` names, or null. */
export function envTestDatabaseName(envTestText, env = process.env) {
  const raw = envTestDatabaseUrl(envTestText, env)
  if (!raw) return null
  try {
    return decodeURIComponent(new URL(raw).pathname.slice(1)) || null
  } catch {
    return null
  }
}

/**
 * The suffix of the package tests' database (`<base>_<hash>_kit`): the kit's packages run over the
 * test kit's fixture app, whose schema and migrations are its own, so it never shares the app's
 * database (`packages/kit-testkit/src/setup/pkg-vitest.config.ts`).
 */
export const KIT_APP_DATABASE_SUFFIX = '_kit'

/**
 * `<base>_<hash>`, plus `suffix` — `base` is `.env.test`'s database, the hash the checkout's, and
 * `suffix` empty for the app's suite or {@link KIT_APP_DATABASE_SUFFIX} for the package tests'.
 */
export function checkoutDatabaseName(base, realPath, suffix = '') {
  return `${base}_${checkoutHash(realPath)}${suffix}`
}

function databaseOf(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.slice(1))
  } catch {
    return null
  }
}

/** `url` pointed at `name`, when it is local and names `base`; otherwise `url` unchanged. */
export function rewriteDatabaseUrl(url, base, name) {
  if (!url) return url
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) return url
  if (databaseOf(url) !== base) return url
  parsed.pathname = `/${name}`
  return parsed.toString()
}

/**
 * Point `env`'s test URLs at this checkout's database, in place. Returns the database chosen, or
 * null when nothing was rewritten (a remote target, no `.env.test`, a URL naming another database).
 * A local or remote URL naming another database also sets `TEST_DATABASE_GIVEN` to its name.
 * @param {Record<string, string | undefined>} env
 * `options.suffix` names the package tests' database instead ({@link KIT_APP_DATABASE_SUFFIX}), and
 * is recorded in `TEST_DATABASE_SUFFIX` for the global setup that creates it.
 * @param {{ root?: string, envTestText?: string, suffix?: string }} [options]
 */
export function applyCheckoutDatabase(env, options = {}) {
  if (env.TEST_DATABASE_EPHEMERAL === '1' || env.TEST_DATABASE_BRANCH) return null
  let text = options.envTestText
  if (text === undefined) {
    try {
      text = readFileSync(
        options.root ? path.join(options.root, 'apps/web/.env.test') : ENV_TEST_FILE,
        'utf8'
      )
    } catch {
      return null
    }
  }
  const base = envTestDatabaseName(text)
  if (!base) return null
  const realPath = checkoutPath(options.root ?? CHECKOUT_ROOT)
  const suffix = options.suffix ?? ''
  const name = checkoutDatabaseName(base, realPath, suffix)
  // Idempotent: a URL already naming this checkout's database (a child process of a run that
  // rewrote it) counts as chosen.
  const url = rewriteDatabaseUrl(env.DATABASE_URL, base, name)
  if (databaseOf(url) !== name) {
    // Supplied from outside (another database, another host): said so, for the test that checks
    // the choice (`packages/kit-testkit/tests/api/test-database.test.ts`), which has nothing to check then.
    if (env.DATABASE_URL) env.TEST_DATABASE_GIVEN = databaseOf(env.DATABASE_URL) ?? 'unreadable'
    return null
  }
  delete env.TEST_DATABASE_GIVEN
  if (suffix) env.TEST_DATABASE_SUFFIX = suffix
  else delete env.TEST_DATABASE_SUFFIX
  env.DATABASE_URL = url
  if (env.APP_DATABASE_URL) {
    env.APP_DATABASE_URL = rewriteDatabaseUrl(env.APP_DATABASE_URL, base, name)
  }
  return { base, name, path: realPath }
}

/** The comment `ensureTestDatabase` writes on a database it creates for a checkout. */
export function checkoutComment(realPath) {
  return `${COMMENT_PREFIX}${realPath}`
}

/** The checkout path in a database comment, or null when the comment is not ours. */
export function parseCheckoutComment(comment) {
  const text = String(comment ?? '')
  return text.startsWith(COMMENT_PREFIX) ? text.slice(COMMENT_PREFIX.length) || null : null
}

/**
 * What `pnpm test:db:prune` keeps and drops: every database carrying our comment, split on whether
 * its checkout path still exists. Databases without the comment — the compose default, anything
 * created by hand or by another tool — are in neither list and never touched.
 * @param {{ name: string, comment: string | null }[]} databases
 * @param {(p: string) => boolean} exists
 */
export function planPrune(databases, exists) {
  const live = []
  const stale = []
  for (const db of databases) {
    const checkout = parseCheckoutComment(db.comment)
    if (!checkout) continue
    ;(exists(checkout) ? live : stale).push({ name: db.name, checkout })
  }
  return { live, stale }
}
