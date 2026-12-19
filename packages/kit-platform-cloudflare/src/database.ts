/**
 * The database handle for one invocation on Cloudflare: the driver and URL `DATABASE_DRIVER`
 * selects (`db/client.ts`, the driver seam), with the `HYPERDRIVE` binding as the `postgres`
 * driver's connection string. The only file that reads `HYPERDRIVE` for the kit's entry points;
 * kit code opens a handle through the app's `kit.database` (a request, a cron tick, an inbound
 * message, a job) and never sees the binding.
 */

import {
  type DatabaseEnv,
  type DatabaseHandle,
  type DatabaseInstrumentation,
  type DatabaseSchema,
  openDatabase,
} from '@rocketflare/kit-core/db/client'
import { beginRequestMemo } from '@rocketflare/kit-core/db/internal/request-memo'

/** The binding this file reads. */
export interface DatabaseBindings {
  HYPERDRIVE?: Hyperdrive
}

/**
 * What the driver seam resolves an invocation's connection from: the validated config, with the
 * Hyperdrive binding's connection string as the runtime's pooler (the `postgres` driver prefers it
 * to `DATABASE_URL`; `neon` ignores it).
 */
export function cloudflareDatabaseEnv(env: DatabaseBindings, config: DatabaseEnv): DatabaseEnv {
  return { ...config, poolerUrl: env.HYPERDRIVE?.connectionString }
}

/** What an app may hand the Cloudflare opener beyond the env and the schema. */
export interface CloudflareDatabaseOptions {
  /**
   * The app's driver hooks (its tracing vendor's SQL instrumentation), passed to `openDatabase`
   * as they are: each driver's own client before drizzle wraps it. Absent, nothing is wrapped.
   */
  instrument?: DatabaseInstrumentation
}

/**
 * A handle for one invocation over `schema` (the app's barrel, which the app's `kit.database`
 * hands in): one client, ended by the handle's `close()`. `options.instrument` reaches the
 * driver's client (`docs/CONCEPTS.md` §9, "The app's own telemetry"). The client begins the
 * invocation's memo (`@rocketflare/kit-core/db/internal/request-memo`): what the invocation reads
 * once (the tenant's status, flags, unit settings, AI resolution) lives and dies with this handle.
 */
export function cloudflareDatabase<S extends DatabaseSchema>(
  env: DatabaseBindings,
  config: DatabaseEnv,
  schema: S,
  options: CloudflareDatabaseOptions = {}
): DatabaseHandle<S> {
  const handle = openDatabase(
    cloudflareDatabaseEnv(env, config),
    schema,
    options.instrument ? { instrument: options.instrument } : {}
  )
  beginRequestMemo(handle.db)
  return handle
}
