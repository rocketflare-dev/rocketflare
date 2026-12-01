/**
 * The database handle for one invocation on Cloudflare: the driver and URL `DATABASE_DRIVER`
 * selects (`db/client.ts`, the driver seam), with the `HYPERDRIVE` binding as the `postgres`
 * driver's connection string. The only file that reads `HYPERDRIVE` for the kit's entry points;
 * kit code opens a handle through the app's `host.database` (a request, a cron tick, an inbound
 * message, a job) and never sees the binding.
 */
import type { AppConfig } from '../../config'
import { type DatabaseHandle, openDatabase } from '../../db/client'

/** The binding this file reads. */
export interface DatabaseBindings {
  HYPERDRIVE?: Hyperdrive
}

/** A handle for one invocation: one client, ended by the handle's `close()`. */
export function cloudflareDatabase(env: DatabaseBindings, config: AppConfig): DatabaseHandle {
  return openDatabase({ ...config, HYPERDRIVE: env.HYPERDRIVE })
}
