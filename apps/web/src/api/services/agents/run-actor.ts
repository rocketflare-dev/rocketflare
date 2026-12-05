/**
 * Who a run acts as, and so what its own rows are written as. A leaf both halves of the run engine
 * import: the Workflow body (`runtime.ts`) for the run's tools and audit, and the run store
 * (`runs.ts`) for the `run.settled` row a settle writes. One of the places a system actor is built:
 * a run is its unit's work, standing in for whoever asked for it.
 */
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import type { AgentRunRow } from '../../../db/schema/pkg/agents'
import type { Actor, PersonActor } from '../../../permissions/actor'
import { systemActor } from '../../../permissions/system-actor'
import { KIT_UNIT_IDS } from '../../units'

/**
 * Who a run acts as. Its requester, while they still hold access (`runRequester`, read at every
 * attempt). Otherwise the system actor of the run's unit — `kit:agents` for a kit agent — on behalf
 * of the requester when there was one, so the record still names who asked.
 */
export function runActor(
  run: Pick<AgentRunRow, 'domain' | 'requestedByUserId'>,
  requester: PersonActor | undefined
): Actor {
  if (requester) return requester
  const unit = run.domain === CORE_UNIT_ID ? KIT_UNIT_IDS.agents : run.domain
  return run.requestedByUserId
    ? systemActor(unit, { onBehalfOf: run.requestedByUserId })
    : systemActor(unit)
}
