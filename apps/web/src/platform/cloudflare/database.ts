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
  type DatabaseSchema,
  openDatabase,
} from '../../db/client'
import type { AppConfig } from '../../kit-config/registry'

/** The binding this file reads. */
export interface DatabaseBindings {
  HYPERDRIVE?: Hyperdrive
}

/**
 * What the driver seam resolves an invocation's connection from: the validated config, with the
 * Hyperdrive binding's connection string as the runtime's pooler (the `postgres` driver prefers it
 * to `DATABASE_URL`; `neon` ignores it).
 */
export function cloudflareDatabaseEnv(env: DatabaseBindings, config: AppConfig): DatabaseEnv {
  return { ...config, poolerUrl: env.HYPERDRIVE?.connectionString }
}

/**
 * A handle for one invocation over `schema` (the app's barrel, which the app's `kit.database`
 * hands in): one client, ended by the handle's `close()`.
 */
export function cloudflareDatabase<S extends DatabaseSchema>(
  env: DatabaseBindings,
  config: AppConfig,
  schema: S
): DatabaseHandle<S> {
  return openDatabase(cloudflareDatabaseEnv(env, config), schema)
}
