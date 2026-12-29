/**
 * Raw SQL for the Node scripts (migrate, db-roles, db:check, provision), over the driver
 * `DATABASE_DRIVER` selects — the same var the Worker reads, which `.dev.vars` sets locally.
 *
 * - `postgres` (missing means this): postgres.js over TCP.
 * - `neon`: a Neon serverless `Pool`, which needs only a WebSocket, so a coding sandbox with no
 *   TCP out can still migrate and seed a Neon branch. `NEON_LOCAL_PROXY` routes it through the
 *   local proxy.
 *
 * Queries are text + `$n` parameters, identical on both drivers.
 */

import {
  createNeonPool,
  type DatabaseDriver,
  databaseDriver,
  routeNeonThroughProxy,
} from '@rocketflare/kit-core/db/client'
import postgres from 'postgres'

export type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

export interface ScriptSql {
  driver: DatabaseDriver
  query: Query
  /** `BEGIN` … `COMMIT` on one connection; `ROLLBACK` when `fn` throws. */
  transaction(fn: (query: Query) => Promise<void>): Promise<void>
  end(): Promise<void>
}

export interface ScriptSqlOptions {
  /** Seconds to wait for a connection (postgres.js `connect_timeout`). */
  connectTimeout?: number
}

type DriverEnv = { readonly [key: string]: string | undefined }

/** The driver the scripts use: `DATABASE_DRIVER` from the environment, missing → `postgres`. */
export function scriptDriver(env: DriverEnv = process.env): DatabaseDriver {
  return databaseDriver({ DATABASE_DRIVER: env.DATABASE_DRIVER })
}

export function openScriptSql(
  url: string,
  env: DriverEnv = process.env,
  options: ScriptSqlOptions = {}
): ScriptSql {
  return scriptDriver(env) === 'neon' ? neonSql(url, env) : postgresSql(url, options)
}

function postgresSql(url: string, options: ScriptSqlOptions): ScriptSql {
  const sql = postgres(url, {
    max: 1,
    onnotice: () => {},
    ...(options.connectTimeout ? { connect_timeout: options.connectTimeout } : {}),
  })
  const run =
    (target: postgres.Sql | postgres.TransactionSql): Query =>
    async (text, params = []) =>
      (await target.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as never
  return {
    driver: 'postgres',
    query: run(sql),
    transaction: async fn => {
      await sql.begin(async tx => {
        await fn(run(tx))
      })
    },
    end: () => sql.end({ timeout: 5 }).catch(() => {}),
  }
}

function neonSql(url: string, env: DriverEnv): ScriptSql {
  if (env.NEON_LOCAL_PROXY) routeNeonThroughProxy(env.NEON_LOCAL_PROXY)
  // A dropped connection rejects its query; it never crashes the script (`createNeonPool`).
  const pool = createNeonPool(url, 1)
  return {
    driver: 'neon',
    query: async (text, params = []) => (await pool.query(text, params)).rows as never,
    transaction: async fn => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await fn(async (text, params = []) => (await client.query(text, params)).rows as never)
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    },
    end: () => pool.end().catch(() => {}),
  }
}

/**
 * Wait until `url` answers `SELECT 1`: up to `maxAttempts` tries, `retryDelayMs` (1 s) apart, each
 * on a fresh connection. A Neon branch made seconds ago may still be starting its compute, and a
 * connection that fails before Postgres answers (a WebSocket the network dropped — Node reports it
 * as an `ErrorEvent` with no message) is worth another try; the error after the last one is thrown.
 * A test of the retry passes a few milliseconds rather than waiting out real seconds.
 */
export async function waitForDatabase(
  url: string,
  env: DriverEnv = process.env,
  maxAttempts = 30,
  log: (s: string) => void = () => {},
  retryDelayMs = 1000
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const sql = openScriptSql(url, env)
    try {
      await sql.query('SELECT 1')
      return
    } catch (error) {
      if (attempt === maxAttempts) {
        throw new Error(`Database not ready after ${maxAttempts} attempts: ${describeError(error)}`)
      }
      if (attempt === 1) log('Waiting for database to be ready...')
      await new Promise(resolve => setTimeout(resolve, retryDelayMs))
    } finally {
      await sql.end()
    }
  }
}

/** An error as one line — including the neon driver's message-less WebSocket `ErrorEvent`. */
function describeError(error: unknown): string {
  const event = error as { type?: unknown; message?: unknown } | null
  if (event && event.type === 'error' && !event.message) {
    return 'the WebSocket failed before Postgres answered (the driver gives no detail)'
  }
  return String(error)
}

/** Neon: DDL and role changes target the direct host, never the `-pooler` one. */
export function isNeonUrl(url: string): boolean {
  return url.includes('.neon.tech')
}

/** `ep-xyz-pooler.region.aws.neon.tech` → `ep-xyz.region.aws.neon.tech`. */
export function toDirectNeonHost(connectionString: string): string {
  return connectionString.replace(/-pooler(?=\.[^/]*)/, '')
}

/**
 * The role a URL's username names. Some hosts route by the username, `<role>.<branch or project>`
 * (PlanetScale's `postgres.<branch id>`), and the server knows only the role: the suffix is taken
 * off when the owner's URL carries the same one, so any other dotted name is still refused.
 */
export function roleOfUsername(username: string, ownerUsername: string): string {
  const dot = ownerUsername.lastIndexOf('.')
  const suffix = dot > 0 ? ownerUsername.slice(dot) : ''
  return suffix && username.endsWith(suffix) ? username.slice(0, -suffix.length) : username
}
