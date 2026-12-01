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
 *      built by a factory here and lives on the request or the job's context, never on `kit`);
 *   4. not derivable from `units`: a dispatch table is derived inside the package that uses it.
 * A field that does not meet all four needs its reason written beside it.
 */
import { contracts } from '@rocketflare/shared/contracts'
import { kitCoreUnit } from './api/kit-unit'
import { createKitAgentsUnit } from './api/services/agents/kit-unit'
import { agentDirectory } from './api/services/agents/registry'
import { kitAiUnit } from './api/services/ai/kit-unit'
import { kitMcpUnit } from './api/services/mcp/kit-unit'
import { checkedUnits } from './api/units'
import { type AppConfig, loadConfig } from './config'
import * as schema from './db/schema'
import type { AppBindings } from './env'
import { cloudflareDatabase } from './platform/cloudflare/database'
import { cloudflarePlatform } from './platform/cloudflare/platform'
import type { CoreHost, EnvHost } from './platform/host'
import type { Platform } from './platform/types'
import { platformWithContracts } from './platform/validated-jobs'
import { provideApp } from './units/app-units'
import { liveList } from './units/live-list'
import { type AppUnit, serverUnits } from './units/server'

/** The kit's own units, lowest package first. Their tasks run before any plugin's or domain's. */
const kitUnits = [kitCoreUnit, kitAiUnit, createKitAgentsUnit(agentDirectory), kitMcpUnit] as const

export const kit = {
  /**
   * Every unit, the kit's first, then the installed plugins and the app's domains
   * (`units/server.ts`): what job, cron and email dispatch derive their tables from. Joined on
   * every read, never at import (`units/live-list.ts` says why); an entry still `undefined` when
   * read fails with its list and position named (`UnitListError`).
   */
  units: liveList<AppUnit>(() => [
    ...checkedUnits<AppUnit>('kitUnits (src/kit.ts)', kitUnits),
    ...serverUnits,
  ]),
  /**
   * The app's contracts (`@rocketflare/shared/contracts`): the closed job, agent, feature and
   * realtime sets its units open, built once. A request carries it (`contractsOf(c)`), a job,
   * cron or email handler and a Workflow step its context, the jobs capability its job schemas.
   */
  contracts,
  /**
   * Validated config for one invocation: the app's composition of the packages' config slices
   * (`config.ts`), memoised per env object. The request middleware, the request logger and the
   * tool gate's stub context are handed this loader.
   */
  config: loadConfig,
  /**
   * The runtime's capabilities for one invocation: this app runs on Cloudflare, and its jobs
   * producer validates every send against the app's job contracts. The return type is written out
   * because the Workflow class `worker.ts` builds from this host is part of `AppBindings`' own type
   * (`AGENT_RUN_WORKFLOW`): inferred, it would be circular.
   */
  platform: (env: AppBindings, config: AppConfig): Platform =>
    platformWithContracts(cloudflarePlatform(env, config), contracts),
  /**
   * A database handle for one invocation over the app's whole schema (`db/schema`): the driver
   * `DATABASE_DRIVER` picks, over Hyperdrive.
   */
  database: (env: AppBindings, config: AppConfig) => cloudflareDatabase(env, config, schema),
} satisfies CoreHost & EnvHost<AppBindings>

// A plugin's Workflow class, and a plugin context assembled by hand (a plugin's test), are filled
// from these (`units/app-units.ts`).
provideApp(kit)
