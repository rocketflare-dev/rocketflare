/**
 * The app's assembly of the kit: the choices only this app makes, handed to the kit's entry points
 * by `worker.ts` and `api/index.ts`. Imports the kit and the platform; nothing in the kit imports
 * it back.
 *
 * **The rule for adding a field.** A field must be all of these:
 *   1. a choice only the app makes — its unit list, a contract composed from it, an implementation
 *      of a kit interface, or the env → config / platform / database mapping;
 *   2. read by more than one package or entry point;
 *   3. not per-invocation (a per-invocation VALUE — the request's config, platform, database — is
 *      built by a factory here and lives on the request or the job's context, never on `host`);
 *   4. not derivable from `units`: a dispatch table is derived inside the package that uses it.
 * A field that does not meet all four needs its reason written beside it.
 */
import { type AppConfig, loadConfig } from './config'
import type { AppBindings } from './env'
import { cloudflareDatabase } from './platform/cloudflare/database'
import { cloudflarePlatform } from './platform/cloudflare/platform'
import type { EnvHost } from './platform/host'
import type { Platform } from './platform/types'

export const host = {
  /** Validated config for one invocation (memoised per isolate by `loadConfig`). */
  config: (env: AppBindings) => loadConfig(env),
  /**
   * The runtime's capabilities for one invocation: this app runs on Cloudflare. The return type is
   * written out because the Workflow class `worker.ts` builds from this host is part of
   * `AppBindings`' own type (`AGENT_RUN_WORKFLOW`): inferred, it would be circular.
   */
  platform: (env: AppBindings, config: AppConfig): Platform => cloudflarePlatform(env, config),
  /** A database handle for one invocation: the driver `DATABASE_DRIVER` picks, over Hyperdrive. */
  database: (env: AppBindings, config: AppConfig) => cloudflareDatabase(env, config),
} satisfies EnvHost<AppBindings>
