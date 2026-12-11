/**
 * An agent behind a feature flag (`AgentMeta.feature`) on the doors with no person in hand: a
 * job's or an event handler's `ctx.startAgentRun`, `ctx.startBoundAgent`, an event trigger and a
 * parent run's `ctx.spawn`. The flag is read from the ORGANISATION's features (`tenantFeatures`:
 * no user, as for every background flag check), and only for an agent that names one, so an
 * ungated start reads nothing. The person doors read the session's features instead
 * (`assertMayStart` in `../run-actions`); both refuse with the same 404 `feature_disabled`.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { HostSlice } from '@rocketflare/kit-core/platform/host'
import type { AgentsConfig } from '../../config'
import type { AgentDirectory } from '../../definition'
import type { AgentsDatabase } from '../../internal/database'

/** The refusal every door gives an agent whose flag is off: 404, as for any flag-gated door. */
export function agentFeatureDisabled(agentKey: string): NotFoundError {
  return new NotFoundError(`Not found: agent ${agentKey}`, ERROR_CODES.featureDisabled)
}

/**
 * 404 `feature_disabled` when `agentKey` ships behind a flag that is off for `tenantId`. A start
 * from background work: an event delivery acknowledges the 4xx (logged), a job or a parent run
 * gets it thrown, and nothing is enqueued.
 */
export async function assertAgentFeatureOnForTenant(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  host: HostSlice<'features'>,
  agents: AgentDirectory,
  tenantId: string,
  agentKey: string
): Promise<void> {
  const feature = agents.get(agentKey)?.meta.feature
  if (feature === undefined) return
  const on = await tenantFeatures(db, cfg, host, tenantId)
  if (!on.includes(feature)) throw agentFeatureDisabled(agentKey)
}
