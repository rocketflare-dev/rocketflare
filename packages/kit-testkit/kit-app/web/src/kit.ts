// The test kit's fixture app: a snapshot of the kit's `apps/web/src/kit.ts`. Do not edit: it is written from the kit's own file.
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

import { createKitAgentsUnit } from '@rocketflare/kit-agents/unit'
import { kitChatUnit } from '@rocketflare/kit-ai/chat/unit'
import { kitKnowledgeUnit } from '@rocketflare/kit-ai/knowledge/unit'
import { createKitAiUnit } from '@rocketflare/kit-ai/unit'
import { platformWithContracts } from '@rocketflare/kit-core/jobs/validated-jobs'
import { kitRoles, type RoleMatrix, withAppRoles } from '@rocketflare/kit-core/permissions/roles'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { checkedUnits } from '@rocketflare/kit-core/units/units'
import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit'
import { kitMcpUnit } from '@rocketflare/kit-mcp/unit'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { contracts } from '../../shared/contracts'
import { AGENT_PROMPTS, agentDirectory } from './api/services/agents/registry'
import { appPrompts } from './app-prompts'
import { type AppConfig, loadConfig } from './config'
import { registeredSchema } from './db/registered-schema'
import type { AppBindings } from './env'
import { type AppUnit, serverUnits } from './units/server'

/**
 * The tenant role matrix: what each role may do on each core subject — the kit's four, and every
 * role the app declares (`APP_ROLES` in @rocketflare/shared/units, carried by `contracts.roles`),
 * each starting as the built-in role it is `like`. The kit's default, or a copy with cells
 * replaced — `withCells(roles, 'member', { ApiKey: [] })` is a member who reads no API keys
 * (`permissions/roles.ts` says what no matrix may change).
 */
const roles = withAppRoles(kitRoles, contracts.roles)

/**
 * The kit's own units, lowest package first. Their tasks run before any plugin's or domain's. Chat
 * and knowledge are optional features: leaving one's line out (with its scaffold, `pnpm examples
 * remove feature-chat` / `feature-knowledge`) removes its jobs, tools, upload target, prompts and
 * Home part; its tables leave with its line in `db/schema/index.ts`.
 */
const kitUnits = [
  createKitCoreUnit(roles),
  createKitAiUnit(appPrompts),
  kitChatUnit,
  kitKnowledgeUnit,
  createKitAgentsUnit(agentDirectory, AGENT_PROMPTS),
  kitIntegrationsUnit,
  kitMcpUnit,
] as const

export const kit = {
  /**
   * Every unit, the kit's first, then the installed plugins and the app's domains
   * (`units/server.ts`): what job, cron and email dispatch derive their tables from. Joined once,
   * at import: nothing a unit imports reaches back for this list, so every entry is defined by
   * then (an `undefined` one fails with its list and position named, `UnitListError`). A test that
   * installs fixture units splices this array in place (`tests/test-app.ts`).
   */
  units: [
    ...checkedUnits<AppUnit>('kitUnits (src/kit.ts)', kitUnits),
    ...serverUnits,
  ] as readonly AppUnit[],
  /**
   * The tenant role matrix (`roles` above), checked when kit-core's unit was built from it. Every
   * ability is compiled from the copy kit-core's unit carries in `units`, so no caller needs this
   * field to build one; it is here, though derivable from `units`, so the startup check, the tests
   * and the tools that report on roles name the app's matrix rather than dig it out of a unit.
   */
  roles,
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
  database: (env: AppBindings, config: AppConfig) =>
    cloudflareDatabase(env, config, registeredSchema),
} satisfies CoreHost & EnvHost<AppBindings> & { readonly roles: RoleMatrix }
