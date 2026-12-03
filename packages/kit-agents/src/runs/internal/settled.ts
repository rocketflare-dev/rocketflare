/**
 * A run's settle, announced: `kit.agent-run.settled` (`KIT_RUN_SETTLED_EVENT`) through the event
 * seam, so a unit reacts to "run A ended" the way it reacts to any event — an `eventHandlers`
 * entry, or an agent's `triggers` (a follow-up run, declared with no code).
 *
 * - **Once per run.** The idempotency key is `run:<run id>`: however often the Workflow's `finish`
 *   step is retried, and on the instance a lost park restarts (`<runId>-r1`), the second announce
 *   answers the first event and queues nothing (a first that recorded but did not queue is
 *   queued by the retry). Each subscriber gets one delivery per event; a trigger's run is
 *   idempotent on the event (`event:<event id>`), so a redelivered settle starts no second run.
 *   A handler is at least once, as every handler is: key its work on `event.id`.
 * - **Never the run's failure.** Called after the settle is committed — inside the Workflow step
 *   that settled it, after the response of a read that settled it (`settleOnRead`, deferred), or
 *   by the sweep that settled it (`runSweepLostRuns`); every error is logged and swallowed. With
 *   nobody subscribed it reads nothing.
 * - **Identifiers only.** The payload (`runSettledPayloadSchema`) carries the run's id, agent,
 *   unit, status, requester, subject, parent and trigger — never its input, output or error.
 * - **Who hears it**: the kit's own subscribers, and those of the run's unit or of a unit that
 *   `dependsOn` it (`runSettledAudience`) — the same edge that lets a unit read another's
 *   `public.ts`. A run nobody may hear records no event at all.
 * - **Depth**: how many settled-event follow-ups led to this run (`runFollowUpDepth`) — a child
 *   is as deep as its parent. A follow-up trigger refuses at `RUN_FOLLOW_UP_MAX_DEPTH`, which is
 *   what stops a cycle (A follows A, or A → B → A).
 *
 * Known gap: a forced cancel (the instance terminated and the row cancelled by the cancel request
 * itself, `requestCancel`) announces nothing: no step finishes it, and no later read or sweep finds
 * it active to settle.
 */
import {
  isRunActive,
  KIT_RUN_SETTLED_EVENT,
  RUN_FOLLOW_UP_MAX_DEPTH,
  type RunSettledPayload,
  runSettledPayloadSchema,
} from '@rocketflare/kit-contracts/registry/agents'
import { emitKitEvent } from '@rocketflare/kit-core/events/internal/emit'
import {
  type EventSubscriber,
  subscribersFor,
} from '@rocketflare/kit-core/events/internal/subscribers'
import { pluginEvents } from '@rocketflare/kit-core/events/internal/tables/plugin-events'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import type { AgentsDatabase } from '../../internal/database'
import { subjectOf } from '../subject'
import type { AgentRunRow } from '../tables/agent-runs'
import { type AgentRunParams, getRun } from './runs'

/** What announcing needs: the queue the deliveries ride and the app's units (their subscribers). */
export interface SettledDeps {
  jobs: Platform['jobs']
  units: readonly CoreUnit[]
  logger: Pick<Logger, 'info' | 'error'>
}

/**
 * Whether `subscriber` may hear a settle of a run in unit `domain`: the kit's own, the run's unit
 * (`core` for the kit's and the app's core agents), or a unit that `dependsOn` it.
 */
export function runSettledAudience(
  units: readonly CoreUnit[],
  domain: string
): (subscriber: EventSubscriber) => boolean {
  return subscriber => {
    const owner = subscriber.owner
    if (owner === undefined || owner === domain) return true
    return units.find(u => u.id === owner)?.dependsOn?.includes(domain) ?? false
  }
}

/**
 * How many settled-event follow-ups stand between this run and the first of its chain: a child's
 * is its parent's, a run started by a settle is one more than the settled run's, any other run 0.
 * The triggering event pruned or missing reads as the cap — a chain with no record stops.
 */
export async function runFollowUpDepth(db: AgentsDatabase, run: AgentRunRow): Promise<number> {
  let current: AgentRunRow | null = run
  // A parent chain is bounded by spawning, and the loop by the rows: a row never parents itself.
  for (let hops = 0; current?.parentRunId && hops < 64; hops++) {
    current = await getRun(db, current.tenantId, current.parentRunId)
  }
  if (!current) return RUN_FOLLOW_UP_MAX_DEPTH
  if (current.triggerEvent !== KIT_RUN_SETTLED_EVENT || !current.triggerEventId) return 0
  const [event] = await db
    .select({ payload: pluginEvents.payload })
    .from(pluginEvents)
    .where(
      and(eq(pluginEvents.id, current.triggerEventId), eq(pluginEvents.tenantId, current.tenantId))
    )
  const parsed = runSettledPayloadSchema.safeParse(event?.payload)
  return parsed.success ? parsed.data.depth + 1 : RUN_FOLLOW_UP_MAX_DEPTH
}

/** The settled event's payload for a settled row. */
export async function settledPayload(
  db: AgentsDatabase,
  run: AgentRunRow
): Promise<RunSettledPayload | null> {
  if (run.status !== 'succeeded' && run.status !== 'failed' && run.status !== 'cancelled') {
    return null
  }
  return {
    runId: run.id,
    agentKey: run.agentKey,
    domain: run.domain,
    status: run.status,
    requestedByUserId: run.requestedByUserId,
    subject: subjectOf(run),
    parentRunId: run.parentRunId,
    trigger:
      run.triggerEvent && run.triggerEventId
        ? { event: run.triggerEvent, eventId: run.triggerEventId }
        : null,
    depth: await runFollowUpDepth(db, run),
  }
}

/**
 * Announce the run's settle, once (`run:<id>`). A no-op while the row is still active, and when no
 * subscriber may hear it. Never throws.
 */
export async function announceRunSettled(
  db: AgentsDatabase,
  deps: SettledDeps,
  params: AgentRunParams
): Promise<void> {
  try {
    if (subscribersFor(deps.units, KIT_RUN_SETTLED_EVENT).length === 0) return
    const run = await getRun(db, params.tenantId, params.runId)
    if (!run || isRunActive(run.status)) return
    const payload = await settledPayload(db, run)
    if (!payload) return
    await emitKitEvent(
      db,
      deps.jobs,
      deps.units,
      {
        name: KIT_RUN_SETTLED_EVENT,
        tenantId: run.tenantId,
        payload,
        idempotencyKey: `run:${run.id}`,
      },
      runSettledAudience(deps.units, run.domain),
      deps.logger
    )
  } catch (err) {
    deps.logger.error({ err, runId: params.runId }, 'agent-run: could not announce the settle')
  }
}
