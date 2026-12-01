/**
 * The plugin API's doors to `host.units`: the kit services a plugin context calls that now take
 * the app's unit list, kept here with the signatures the plugin API was written against, because
 * a plugin context (`PluginContext`) does not carry the list yet. Each reads `host.units` at CALL
 * time, through a dynamic import: `@/plugins/api` imports this module, and `src/host.ts` imports
 * every plugin, so a static import would close the plugin barrel's cycle. Once plugin contexts
 * carry the units, the plugin API passes them and this file goes.
 *
 * Shell: it names the app's host. Nothing in the kit packages imports it except the plugin API.
 */
import {
  type AdmitInput,
  type AdmitLogger,
  type AdmitResult,
  admitUser as admitUserWith,
} from '../api/services/auth'
import { type EmitEventInput, emitEvent as emitEventTo } from '../api/services/events/emit'
import type { EmittedEvent } from '../api/services/events/types'
import {
  blockDeprovisioned as blockDeprovisionedWith,
  deprovisionIdpMember as deprovisionIdpMemberWith,
  type IdpDeprovisionResult,
  removeIdpMembership as removeIdpMembershipWith,
} from '../api/services/idp-tenancy'
import type { JobsQueue } from '../api/services/jobs'
import type { Realtime } from '../api/services/realtime'
import type { CoreUnit } from '../api/units'
import type { Logger } from '../api/utils/core/logger'
import type { AppConfig } from '../config'
import type { Database } from '../db/client'

export { findUserByEmail, isBootstrapAdmin } from '../api/services/auth'
export { liftIdpBlock, upsertIdpMembership } from '../api/services/idp-tenancy'

async function hostUnits(): Promise<readonly CoreUnit[]> {
  const { host } = await import('../host')
  return host.units
}

/** `emitEvent` over the app's units: one delivery per subscriber. */
export async function emitEvent(
  db: Database,
  jobs: JobsQueue | null | undefined,
  input: EmitEventInput,
  logger?: Pick<Logger, 'info'>
): Promise<EmittedEvent> {
  return emitEventTo(db, jobs, await hostUnits(), input, logger)
}

/** `admitUser` over the app's units: an organisation it creates runs their hooks. */
export async function admitUser(
  db: Database,
  cfg: AppConfig,
  input: AdmitInput,
  logger: AdmitLogger
): Promise<AdmitResult> {
  return admitUserWith(db, cfg, input, logger, await hostUnits())
}

/** `removeIdpMembership` over the app's units: their `onMembershipEnded` in its transaction. */
export async function removeIdpMembership(
  db: Database,
  input: { tenantId: string; userId: string; syncedAt?: Date },
  realtime?: Realtime
): Promise<boolean> {
  return removeIdpMembershipWith(db, { ...input, units: await hostUnits() }, realtime)
}

/** `deprovisionIdpMember` over the app's units. */
export async function deprovisionIdpMember(
  db: Database,
  input: { tenantId: string; userId: string },
  realtime?: Realtime
): Promise<IdpDeprovisionResult> {
  return deprovisionIdpMemberWith(db, { ...input, units: await hostUnits() }, realtime)
}

/** `blockDeprovisioned` over the app's units: their `onMembershipEnded` in the block's transaction. */
export async function blockDeprovisioned(
  db: Database,
  input: { userId: string; source: `plugin:${string}` },
  realtime?: Realtime
): Promise<number> {
  return blockDeprovisionedWith(db, { ...input, units: await hostUnits() }, realtime)
}
