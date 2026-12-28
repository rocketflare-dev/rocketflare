/**
 * Test database harness: the same `runMigrations` the deploy script uses, a shared pooled
 * handle via `getScriptDatabase`, and `cleanDatabase` that truncates every public table
 * (tolerating zero — an unmigrated database has none). Guarded by `safetyCheck()` so it can
 * never run against anything but a localhost database under NODE_ENV=test (or an opted-in Neon
 * gate branch).
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  closeAllDatabases,
  type Database,
  getScriptDatabase,
  type KitDatabase,
  rows,
} from '@rocketflare/kit-core/db/client'
import { legacyRoleFromManifest } from '@rocketflare/kit-tools/database/db-roles'
import { openScriptSql, waitForDatabase } from '@rocketflare/kit-tools/database/internal/sql'
import { runMigrations } from '@rocketflare/kit-tools/database/migrate'
import { historyDiverges } from '@rocketflare/kit-tools/gate/internal/test-db-history'
import {
  CHECKOUT_ROOT,
  checkoutComment,
  checkoutDatabaseName,
  checkoutPath,
  ENV_TEST_FILE,
  envTestDatabaseName,
  parseCheckoutComment,
} from '@rocketflare/kit-tools/gate/test-db'
import { sql } from 'drizzle-orm'
import { checkTestDatabaseEnv } from '../internal/db-safety'
import { rememberRealDatabase } from '../real-db'
import { TEST_DB_DIVERGED } from '../startup-error'
import { needTestApp, testApp } from './test-app'

// The harness opens the database the app runs over the app's whole schema, its domains' and
// installed plugins' tables included, as `kit.database` does: the app hands the schema in.
needTestApp()

export function testDatabaseUrl(): string {
  safetyCheck()
  return process.env.DATABASE_URL as string
}

/**
 * Refuses unless NODE_ENV=test and the database is local Postgres — or, only under
 * `pnpm test` on a gate branch, a throwaway Neon GATE branch the caller names and binds to the URL
 * (`../internal/db-safety.ts` has the rules and why each exists).
 */
export function safetyCheck(): void {
  checkTestDatabaseEnv(process.env)
}

/**
 * Shared pooled handle for fixtures/assertions (max 5 connections per fork).
 *
 * `rememberRealDatabase` is what makes the `@testkit/unit` builders able to refuse a handle nobody
 * handed out. It is registered HERE rather than in the test kit's own entry so that the
 * blessing follows the HANDLE, whichever import path a test reached this function through — a core
 * test importing `@rocketflare/kit-testkit/fixtures/db` and a plugin importing `@testkit/integration` get the same object
 * and the same answer.
 *
 * The handle is opened over the app's schema, which the app hands the test kit when its setup file
 * loads it (`./test-app.ts`) — usually after this is called, at the top of a test file. So what is
 * returned stands for the pooled handle and opens it on first use; every later use reaches the
 * handle the pool holds then, so a file that runs after `closeTestDatabases()` gets a fresh one,
 * as calling this again always did.
 */
export function setupTestDatabase(): Database {
  const url = testDatabaseUrl()
  let handle = handedOut.get(url)
  if (!handle) {
    handle = rememberRealDatabase(
      pooledHandle(() => getScriptDatabase(url, process.env, testApp().schema))
    )
    handedOut.set(url, handle)
  }
  return handle
}

const handedOut = new Map<string, Database>()

/**
 * A handle of `open()`'s own type that is the one `open()` answers, read on every access. Methods are bound to that
 * handle, so a query builder, a transaction or `db.query.*` runs on it exactly; `instanceof` and
 * drizzle's `is()` see its prototype. `constructor` is not bound, so its statics stay readable.
 */
function pooledHandle<D extends object>(open: () => D): D {
  return new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      const db = open()
      const value = Reflect.get(db, prop, db)
      return typeof value === 'function' && prop !== 'constructor' ? value.bind(db) : value
    },
    set(_target, prop, value) {
      return Reflect.set(open(), prop, value)
    },
    has(_target, prop) {
      return Reflect.has(open(), prop)
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(open())
    },
  }) as D
}

/**
 * Create the local test database `DATABASE_URL` names when it does not exist yet — this checkout's
 * own (`packages/kit-tools/src/gate/test-db.mjs`, which `vitest.config.ts` pointed the URL at), so the first run in
 * a new worktree needs no step of its own. Over TCP whatever the suite driver: the database is
 * local, and the Neon proxy can only reach a database that already exists. A database made for
 * this checkout is labelled with its path, which is what `pnpm test:db:prune` reads. Two runs
 * racing to create it are both fine: the loser sees `duplicate_database`. One this checkout made
 * and can no longer migrate (`staleReason`) is dropped and made again. Never on a remote
 * target: a gate branch is the database.
 */
export async function ensureTestDatabase(): Promise<void> {
  safetyCheck()
  if (process.env.TEST_DATABASE_EPHEMERAL === '1') return
  const target = new URL(process.env.DATABASE_URL as string)
  const name = decodeURIComponent(target.pathname.slice(1))
  const admin = new URL(target)
  admin.pathname = '/postgres'
  const tcp = { DATABASE_DRIVER: 'postgres' }
  await waitForDatabase(admin.toString(), tcp, 15)
  const sql = openScriptSql(admin.toString(), tcp)
  try {
    const ident = `"${name.replaceAll('"', '""')}"`
    const found = await sql.query<{ comment: string | null }>(
      `SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = $1`,
      [name]
    )
    if (found.length > 0) {
      const stale = await staleReason(target.toString(), tcp)
      if (!stale) return
      // Only this checkout's own database (its name and its label) is ever dropped.
      if (!isThisCheckouts(name, found[0]?.comment ?? null)) {
        throw Object.assign(
          new Error(
            `the test database ${name} is not one this checkout can use: ${stale}. It is not labelled as this checkout's, so it is left alone: drop it (DROP DATABASE ${ident}) and run again.`
          ),
          { code: TEST_DB_DIVERGED }
        )
      }
      process.stderr.write(`test database ${name}: ${stale}; dropping and creating it again\n`)
      await sql.query(`DROP DATABASE ${ident} WITH (FORCE)`)
    }
    try {
      await sql.query(`CREATE DATABASE ${ident}`)
    } catch (error) {
      // 42P04 duplicate_database; 23505 when two CREATEs race on pg_database's unique index.
      const code = (error as { code?: unknown }).code
      if (code === '42P04' || code === '23505') return
      throw error
    }
    let base: string | null = null
    try {
      base = envTestDatabaseName(readFileSync(ENV_TEST_FILE, 'utf8'))
    } catch {}
    const realPath = checkoutPath()
    if (base && name === checkoutDatabaseName(base, realPath, databaseSuffix())) {
      const comment = checkoutComment(realPath).replaceAll("'", "''")
      await sql.query(`COMMENT ON DATABASE ${ident} IS '${comment}'`)
    }
  } finally {
    await sql.end()
  }
}

/**
 * The suffix of this run's database: `_kit` for the package tests over the fixture app (set by
 * `applyCheckoutDatabase` in their vitest config), empty for the app's suite.
 */
function databaseSuffix(): string {
  return process.env.TEST_DATABASE_SUFFIX ?? ''
}

/**
 * Where this run's migrations and schema barrel are: the app's (`./migrations`, beside
 * `src/db/schema`, the cwd being `apps/web`), or the fixture app's, which the package tests' vitest
 * config names (`TEST_MIGRATIONS_DIR`, `TEST_SCHEMA_MODULE`).
 */
function migrationsDir(): string {
  return path.resolve(process.env.TEST_MIGRATIONS_DIR ?? 'migrations')
}

/** True for the database this checkout's runs create: its name and its `COMMENT ON DATABASE` label. */
function isThisCheckouts(name: string, comment: string | null): boolean {
  let base: string | null = null
  try {
    base = envTestDatabaseName(readFileSync(ENV_TEST_FILE, 'utf8'))
  } catch {}
  const realPath = checkoutPath()
  return (
    base !== null &&
    name === checkoutDatabaseName(base, realPath, databaseSuffix()) &&
    parseCheckoutComment(comment) === realPath
  )
}

/**
 * Why the existing database at `url` cannot be migrated to this checkout's schema, or null: another
 * migration history, or policies left on the role a replanted app had before its replant. The
 * replant renames the role inside the applied migrations, so the history reads the same.
 */
async function staleReason(url: string, env: Record<string, string>): Promise<string | null> {
  const diverged = await divergedHistory(url, env)
  if (diverged) return `its migrations are not this checkout's (${diverged.why})`
  const legacyRole = legacyRoleFromManifest(CHECKOUT_ROOT)
  if (!legacyRole) return null
  const sql = openScriptSql(url, env)
  try {
    const [row] = await sql.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM pg_policies WHERE $1::name = ANY (roles)',
      [legacyRole]
    )
    return row?.n
      ? `${row.n} of its policies name '${legacyRole}', the app's database role before its replant`
      : null
  } finally {
    await sql.end()
  }
}

/**
 * Whether the database at `url` applied migrations other than the journal `runTestMigrations`
 * migrates from (`./migrations`, as `runMigrations` reads it): `historyDiverges`'s answer, or null
 * when they agree, the database has none yet, or there is no journal to read.
 */
async function divergedHistory(
  url: string,
  env: Record<string, string>
): Promise<{ at: number; why: string } | null> {
  const journalFile = path.join(migrationsDir(), 'meta', '_journal.json')
  if (!existsSync(journalFile)) return null
  let journal: { tag: string; when: number }[]
  try {
    journal = (JSON.parse(readFileSync(journalFile, 'utf8')).entries ?? []) as {
      tag: string
      when: number
    }[]
  } catch {
    return null
  }
  const sql = openScriptSql(url, env)
  try {
    const table = await sql.query<{ t: string | null }>(
      `SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`
    )
    if (!table[0]?.t) return null
    const applied = await sql.query<{ created_at: string | number }>(
      'SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY id'
    )
    return historyDiverges(
      applied.map(r => Number(r.created_at)),
      journal
    )
  } finally {
    await sql.end()
  }
}

/** Same code path as `pnpm db:migrate` — `CREATE EXTENSION vector` then drizzle migrate. */
export async function runTestMigrations(): Promise<void> {
  const schema = process.env.TEST_SCHEMA_MODULE
  await runMigrations(testDatabaseUrl(), {
    quiet: true,
    maxAttempts: 15,
    migrationsFolder: migrationsDir(),
    ...(schema ? { schema } : {}),
  })
}

/** TRUNCATE every table in `public` (drizzle's bookkeeping lives in schema `drizzle`). */
export async function cleanDatabase(db: KitDatabase): Promise<void> {
  safetyCheck()
  const tables = rows<{ ident: string }>(
    await db.execute(sql`
      SELECT quote_ident(table_name::text) AS ident
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`)
  )
  if (tables.length === 0) return
  await db.execute(
    sql.raw(`TRUNCATE TABLE ${tables.map(r => r.ident).join(', ')} RESTART IDENTITY CASCADE`)
  )
}

export async function closeTestDatabases(): Promise<void> {
  await closeAllDatabases()
}
