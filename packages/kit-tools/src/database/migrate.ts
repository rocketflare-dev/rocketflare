/**
 * Apply drizzle migrations. Node-only script — run via `pnpm db:migrate` (loads
 * .dev.vars) or `pnpm db:migrate:ci` (DATABASE_URL from the environment); tests import
 * `runMigrations` directly so they exercise the same path.
 *
 * Neon `-pooler` host rewritten to the direct host (DDL must never go through a transaction
 * pooler — session state such as a stuck `default_transaction_read_only` on a pooled backend once
 * blocked a production deploy), one connection, wait-for-database retry. The driver follows
 * `DATABASE_DRIVER` (`packages/kit-tools/src/database/internal/sql.ts`): postgres.js over TCP, or a Neon `Pool` over WebSocket
 * where there is no TCP out (a coding sandbox on a Neon branch).
 *
 * After the migrations it applies the SQL supplements the app's composed schema exports
 * (`@rocketflare/kit-core/db/supplements`), on every run, in one transaction: so a supplement an
 * upgraded package changed reaches the database with no migration written for it.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createNeonPool } from '@rocketflare/kit-core/db/client'
import {
  type ComposedSqlSupplement,
  composedSqlSupplements,
} from '@rocketflare/kit-core/db/supplements'
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless'
import { migrate as migrateNeon } from 'drizzle-orm/neon-serverless/migrator'
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js'
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import {
  isNeonUrl,
  openScriptSql,
  type ScriptSql,
  scriptDriver,
  toDirectNeonHost,
  waitForDatabase,
} from './internal/sql'

export { isNeonUrl, toDirectNeonHost }

export interface RunMigrationsOptions {
  /** Defaults to `./migrations` relative to cwd (drizzle.config.ts `out`). */
  migrationsFolder?: string
  /** Suppress progress output (tests). */
  quiet?: boolean
  /** Retry budget for `waitForDatabase` (1s apart). */
  maxAttempts?: number
  /** Where `DATABASE_DRIVER` / `NEON_LOCAL_PROXY` are read from. Default `process.env`. */
  env?: { readonly [key: string]: string | undefined }
  /**
   * The composed schema whose SQL supplements run after the migrations: its module path, or
   * `false` for none (a history applied only part of the way, whose tables a supplement may not
   * find yet). Default: the app's barrel beside the migrations folder, `src/db/schema/index.ts`
   * in the folder holding `migrationsFolder` (drizzle.config.ts's layout). A missing file is an
   * error, never a silent skip.
   */
  schema?: string | false
}

/** The app's schema barrel for a migrations folder: drizzle.config.ts's `schema`, beside `out`. */
export function schemaBesideMigrations(migrationsFolder: string): string {
  return path.join(path.dirname(path.resolve(migrationsFolder)), 'src', 'db', 'schema', 'index.ts')
}

/** The supplements `schema` declares, in run order; none for `false`. */
export async function loadSqlSupplements(schema: string | false): Promise<ComposedSqlSupplement[]> {
  if (schema === false) return []
  if (!existsSync(schema)) {
    throw new Error(
      `No schema at ${schema} to read SQL supplements from: pass \`schema\` (its path, or false)`
    )
  }
  const module = await import(/* @vite-ignore */ path.resolve(schema))
  return composedSqlSupplements(module as Record<string, unknown>)
}

/**
 * Run `supplements` in one transaction, in order. A failure rolls every one of them back and
 * throws an error naming the unit and the supplement, with Postgres' message.
 */
export async function applySqlSupplements(
  sql: Pick<ScriptSql, 'transaction'>,
  supplements: readonly ComposedSqlSupplement[]
): Promise<void> {
  if (supplements.length === 0) return
  await sql.transaction(async query => {
    for (const supplement of supplements) {
      try {
        await query(supplement.sql)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(
          `SQL supplement '${supplement.name}' of unit '${supplement.unit}' failed, so none ` +
            `was applied: ${message}`,
          { cause: error }
        )
      }
    }
  })
}

/**
 * Run all pending migrations against `databaseUrl`. Works with an EMPTY `migrations/` folder
 * (drizzle needs `meta/_journal.json` with `entries: []`, which is committed).
 */
export async function runMigrations(
  databaseUrl: string,
  options: RunMigrationsOptions = {}
): Promise<void> {
  const log = options.quiet ? () => {} : (s: string) => console.log(s)
  const migrationsFolder = options.migrationsFolder ?? './migrations'
  const env = options.env ?? process.env
  // Loaded before any connection: a schema that does not load fails the run before it migrates.
  const supplements = await loadSqlSupplements(
    options.schema ?? schemaBesideMigrations(migrationsFolder)
  )

  let url = databaseUrl
  if (isNeonUrl(url)) {
    const direct = toDirectNeonHost(url)
    log(direct === url ? 'Neon database' : 'Neon database (pooler bypassed — DDL runs direct)')
    url = direct
  }

  await waitForDatabase(url, env, options.maxAttempts ?? 30, log)

  // pgvector is required by the `documents`/`chunks` tables and must exist
  // before the first migration that references the `vector` type. Idempotent, and valid on
  // both Neon (extension available per branch) and the pgvector/pgvector:pg17 compose image.
  // It lives here rather than in a hand-written 0000 SQL file so the migrations folder stays
  // 100% drizzle-kit generated and works when it is still empty. `pg_trgm` (the trigram index
  // on `knowledge_entities.name`, and entity resolution's `similarity()`) is created here for the
  // same reason; migration 0028 also creates it, so a migrator that skips this script still works.
  // One statement each: the Neon HTTP path runs a single statement per query.
  const createExtensions = [
    'CREATE EXTENSION IF NOT EXISTS vector',
    'CREATE EXTENSION IF NOT EXISTS pg_trgm',
  ]

  if (scriptDriver(env) === 'neon') {
    const sql = openScriptSql(url, env) // routes through NEON_LOCAL_PROXY when set
    const pool = createNeonPool(url, 1)
    try {
      for (const statement of createExtensions) await sql.query(statement)
      await migrateNeon(drizzleNeon(pool), { migrationsFolder })
      log('Migrations applied')
      await applySqlSupplements(sql, supplements)
      if (supplements.length > 0) log(`SQL supplements applied (${supplements.length})`)
    } finally {
      await pool.end().catch(() => {})
      await sql.end()
    }
    return
  }

  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    for (const statement of createExtensions) await sql.unsafe(statement)
    await migratePostgres(drizzlePostgres(sql), { migrationsFolder })
    log('Migrations applied')
  } finally {
    await sql.end({ timeout: 5 })
  }
  if (supplements.length === 0) return
  const script = openScriptSql(url, env)
  try {
    await applySqlSupplements(script, supplements)
    log(`SQL supplements applied (${supplements.length})`)
  } finally {
    await script.end()
  }
}

/** `pnpm db:migrate` (`bin/migrate.ts`): DATABASE_URL's database, migrated; exits the process. */
export async function migrateCli(): Promise<never> {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL environment variable is required')
    process.exit(1)
  }
  try {
    console.log(`Running database migrations (${scriptDriver()} driver)...`)
    await runMigrations(databaseUrl)
  } catch (error) {
    console.error('Migration failed:', error)
    process.exit(1)
  }
  // Exit explicitly, as db:check does: an egress interceptor that never ends a closed database
  // WebSocket's stream (Cloudflare containers) keeps Node alive after the pool has ended.
  process.exit(0)
}
