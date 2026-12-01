/**
 * Test database harness: the same `runMigrations` the deploy script uses, a shared pooled
 * handle via `getScriptDatabase`, and `cleanDatabase` that truncates every public table
 * (tolerating zero — an unmigrated database has none). Guarded by `safetyCheck()` so it can
 * never run against anything but a localhost database under NODE_ENV=test (or an opted-in Neon
 * gate branch).
 */

import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { closeAllDatabases, type Database, getScriptDatabase, rows } from '@/db/client'
// The app's whole schema: the harness opens the database the app runs, its domains' and installed
// plugins' tables included, as `kit.database` does.
import * as appSchema from '@/db/schema'
import {
  checkoutComment,
  checkoutDatabaseName,
  checkoutPath,
  ENV_TEST_FILE,
  envTestDatabaseName,
} from '../../../../scripts/lib/test-db.mjs'
import { openScriptSql, waitForDatabase } from '../../scripts/lib/sql'
import { runMigrations } from '../../scripts/migrate'
import { rememberRealDatabase } from '../kit/real-db'
import { checkTestDatabaseEnv } from './db-safety'

export function testDatabaseUrl(): string {
  safetyCheck()
  return process.env.DATABASE_URL as string
}

/**
 * Refuses unless NODE_ENV=test and the database is local Postgres — or, only under
 * `pnpm test` on a gate branch, a throwaway Neon GATE branch the caller names and binds to the URL
 * (`./db-safety.ts` has the rules and why each exists).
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
 * test importing `../helpers/db` and a plugin importing `@testkit/integration` get the same object
 * and the same answer.
 */
export function setupTestDatabase(): Database {
  return rememberRealDatabase(getScriptDatabase(testDatabaseUrl(), process.env, appSchema))
}

/**
 * Create the local test database `DATABASE_URL` names when it does not exist yet — this checkout's
 * own (`scripts/lib/test-db.mjs`, which `vitest.config.ts` pointed the URL at), so the first run in
 * a new worktree needs no step of its own. Over TCP whatever the suite driver: the database is
 * local, and the Neon proxy can only reach a database that already exists. A database made for
 * this checkout is labelled with its path, which is what `pnpm test:db:prune` reads. Two runs
 * racing to create it are both fine: the loser sees `duplicate_database`. Never on a remote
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
    const found = await sql.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
    if (found.length > 0) return
    const ident = `"${name.replaceAll('"', '""')}"`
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
    if (base && name === checkoutDatabaseName(base, realPath)) {
      const comment = checkoutComment(realPath).replaceAll("'", "''")
      await sql.query(`COMMENT ON DATABASE ${ident} IS '${comment}'`)
    }
  } finally {
    await sql.end()
  }
}

/** Same code path as `pnpm db:migrate` — `CREATE EXTENSION vector` then drizzle migrate. */
export async function runTestMigrations(): Promise<void> {
  await runMigrations(testDatabaseUrl(), { quiet: true, maxAttempts: 15 })
}

/** TRUNCATE every table in `public` (drizzle's bookkeeping lives in schema `drizzle`). */
export async function cleanDatabase(db: Database): Promise<void> {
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
