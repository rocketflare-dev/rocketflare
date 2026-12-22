/**
 * Agents started by plugin events: an agent's `triggers` (automatic) and `bindable`
 * (opt-in, started only when a subject names the agent).
 *
 * Both paths end in the route's own `enqueueRun`, so everything `POST /api/agents/runs` enforces
 * applies: the agent's `inputSchema` validates what `input(payload)` built (400), an exclusive
 * agent answers its active run, the active-run cap (429 `agent_runs_limit`), the daily budget (429
 * `ai_budget_exceeded`), the Workflow binding (503). **The idempotency key is `event:<event id>`**,
 * the same for both paths, so an event starts an agent at most once however it was reached and
 * however often the delivery is retried. The run has no requester and carries the event as
 * `trigger_event` / `trigger_event_id`; its activity row says `via: 'event'` and names it.
 *
 * The agents unit carries these subscribers (`kit-unit.ts`): an app that leaves the unit out of
 * `src/kit.ts` (the `feature-agents` surface removed) subscribes no agent to any event.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { AgentKey, BindableAgent } from '@rocketflare/kit-contracts/registry/agents'
import {
  KIT_RUN_SETTLED_EVENT,
  RUN_FOLLOW_UP_MAX_DEPTH,
  type RunSubject,
  runSettledPayloadSchema,
} from '@rocketflare/kit-contracts/registry/agents'
import { writeActivity } from '@rocketflare/kit-core/activity/internal/activity-writer'
import type { EventSubscriber } from '@rocketflare/kit-core/events/internal/subscribers'
import type { AgentEventTrigger, DeliveredEvent } from '@rocketflare/kit-core/events/internal/types'
import { ForbiddenError } from '@rocketflare/kit-core/http/errors'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  DomainUnavailableError,
  mayOpenUnit,
} from '@rocketflare/kit-core/org/internal/domain-settings'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { runRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { HostSlice } from '@rocketflare/kit-core/platform/host'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import type { AgentsConfig } from '../../config'
import { type AgentDirectory, type AnyAgentEntry, agentDefinitions } from '../../definition'
import type { AgentsDatabase } from '../../internal/database'
import { assertAgentFeatureOnForTenant } from './feature-gate'
import { enqueueRun } from './runs'
import { runToStart } from './visibility'

/** What a started run answers — `StartedAgentRun` in the plugin API. */
interface EventRunResult {
  runId: string
  status: Awaited<ReturnType<typeof enqueueRun>>['run']['status']
  deduplicated: boolean
}

interface StartContext {
  db: AgentsDatabase
  config: AgentsConfig
  logger: Pick<Logger, 'warn'>
  /** The app's agents (`registry.ts` `agentDirectory`). */
  agents: AgentDirectory
  /** The app's units (`kit.units`, the delivery's `ctx.units`). */
  units: readonly CoreUnit[]
  /**
   * The delivery's platform: the engine the run starts on (none = 503) and where its first nudge
   * goes (no hub = no nudge).
   */
  platform: Pick<Platform, 'realtime' | 'runs'>
  /** Who the delivery acts as (the trigger's system actor): what the activity row records. */
  actor?: Actor
  /** The app's contracts (`kit.contracts`): the organisation's features resolve over them. */
  contracts: HostSlice<'features'>['contracts']
}

/** The idempotency key an event's runs share: one run per (tenant, agent, event). */
const eventRunKey = (eventId: string) => `event:${eventId}`

/** Who a started run is for, and what it is about. Default: nobody (a system run), nothing. */
interface StartAs {
  userId: string | null
  subject: RunSubject | null
  /** The person the run acts as on integrations; the declaration's `actAs`. */
  actAsUserId?: string | null
}

/** Start `agent` for `event` with `input` — the shared tail of both paths. */
async function startForEvent(
  ctx: StartContext,
  agentKey: AgentKey,
  event: DeliveredEvent,
  input: unknown,
  mode: 'trigger' | 'bindable' | 'follow-up',
  as: StartAs = { userId: null, subject: null }
): Promise<EventRunResult> {
  // A collecting realtime, settled below: a job has no `waitUntil` to hang a nudge on.
  // An agent behind a flag that is off for the organisation: 404, which the delivery logs and
  // acknowledges (retrying cannot change it) and a caller gets thrown. Nothing is enqueued.
  await assertAgentFeatureOnForTenant(ctx.db, ctx.config, ctx, ctx.agents, event.tenantId, agentKey)
  const pending: Promise<unknown>[] = []
  const realtime: Realtime = {
    defer: fn => void pending.push(fn().catch(() => {})),
    hub: ctx.platform.realtime,
  }
  const { run, deduplicated } = await enqueueRun(ctx.db, ctx.config, ctx.platform.runs, {
    agents: ctx.agents,
    units: ctx.units,
    tenantId: event.tenantId,
    agentKey,
    input,
    userId: as.userId,
    subject: as.subject,
    actAsUserId: as.actAsUserId ?? null,
    realtime,
    idempotencyKey: eventRunKey(event.id),
    trigger: { event: event.name, eventId: event.id },
  })
  await Promise.all(pending)
  if (!deduplicated) {
    // Logged, never thrown: the run has started, and a throw would make the delivery retry.
    await writeActivity(
      ctx.db,
      {
        tenantId: event.tenantId,
        userId: as.userId,
        type: 'agent_run.requested',
        subjectType: 'AgentRun',
        subjectId: run.id,
        metadata: {
          agentKey,
          via: 'event',
          event: event.name,
          eventId: event.id,
          mode,
          ...(as.actAsUserId && { actAs: as.actAsUserId }),
        },
      },
      ctx.actor
    ).catch(err =>
      ctx.logger.warn({ err, runId: run.id }, 'event run: could not record the activity row')
    )
  }
  return { runId: run.id, status: run.status, deduplicated }
}

/** One subscriber per (agent, trigger), id `trigger:<agent key>:<index>`. */
export function agentTriggerSubscribers(agents: AgentDirectory): EventSubscriber[] {
  return agentDefinitions(agents).flatMap(agent =>
    (agent.triggers ?? []).map(
      (trigger, index): EventSubscriber => ({
        id: `trigger:${agent.meta.key}:${index}`,
        event: trigger.event,
        owner: agents.unitOf(agent.meta.key),
        actingUnit: KIT_UNIT_IDS.agents,
        deliver: async (event, ctx) => {
          await runTrigger(agent, trigger, event, { ...ctx, agents })
        },
      })
    )
  )
}

/**
 * Deliver one event to one trigger. `where` false → nothing, acknowledged. `where` or `input`
 * throwing is a bug in the agent's declaration: it throws, so the delivery retries and the log
 * names the agent. A refusal from `enqueueRun` (invalid input 400) is acknowledged by the delivery
 * job; a cap, a budget or a missing binding retries. The kit's run-settled event is a follow-up
 * (`startFollowUp`).
 */
async function runTrigger(
  agent: AnyAgentEntry,
  trigger: AgentEventTrigger,
  event: DeliveredEvent,
  ctx: JobContext & { agents: AgentDirectory }
): Promise<EventRunResult | null> {
  if (trigger.where && !trigger.where(event.payload)) return null
  const input = trigger.input(event.payload)
  if (event.name === KIT_RUN_SETTLED_EVENT) {
    return startFollowUp(ctx, agent, trigger, event, input)
  }
  const subject = trigger.subject?.(event.payload) ?? null
  const actAsUserId = trigger.actAs?.(event.payload) ?? null
  return startForEvent(ctx, agent.meta.key, event, input, 'trigger', {
    userId: null,
    subject,
    actAsUserId,
  })
}

/**
 * A trigger on another run's settle: the follow-up starts AS the settled run's requester (a system
 * run stays one), about its subject unless the trigger names another, and is refused as that
 * person's own start would be — 403 when they are no longer a member or may not start runs, 404
 * `domain_unavailable` when the agent's unit is closed to them — on top of everything `enqueueRun`
 * refuses (the unit off, the active-run cap, the budget chain). A refusal is a 4xx, which the
 * delivery acknowledges: retrying cannot change it. A chain is stopped at
 * `RUN_FOLLOW_UP_MAX_DEPTH`, logged and acknowledged — the loop guard.
 */
async function startFollowUp(
  ctx: JobContext & { agents: AgentDirectory },
  agent: AnyAgentEntry,
  trigger: AgentEventTrigger,
  event: DeliveredEvent,
  input: unknown
): Promise<EventRunResult | null> {
  const settled = runSettledPayloadSchema.parse(event.payload)
  if (settled.depth >= RUN_FOLLOW_UP_MAX_DEPTH) {
    ctx.logger.warn(
      { eventId: event.id, agentKey: agent.meta.key, depth: settled.depth },
      'follow-up: the chain reached its depth limit; not started'
    )
    return null
  }
  const userId = settled.requestedByUserId
  if (userId) {
    const { can, requester, scope } = await runRequester(
      ctx.db,
      ctx.config,
      ctx,
      event.tenantId,
      userId
    )
    if (!requester) {
      throw new ForbiddenError('The requester is no longer a member', ERROR_CODES.forbidden)
    }
    // This agent, for this requester: a matrix cell may let a role start only some agents.
    if (
      !can('create', 'AgentRun') ||
      !can('create', runToStart({ user: { id: userId } }, ctx.agents, agent.meta.key))
    ) {
      throw new ForbiddenError('The requester may not start agent runs', ERROR_CODES.forbidden)
    }
    const unit = ctx.agents.unitOf(agent.meta.key)
    if (!mayOpenUnit({ domains: scope.domains ?? [] }, unit)) throw new DomainUnavailableError(unit)
  }
  const subject = trigger.subject ? trigger.subject(event.payload) : settled.subject
  return startForEvent(ctx, agent.meta.key, event, input, 'follow-up', { userId, subject })
}

/**
 * The binding through which `event` may start `agent`, or `undefined`. A `startedBy: 'unit'` agent
 * has none, whatever it declares: only its unit's code starts it, and a subject's stored choice
 * (a form block's) is not its unit's code.
 */
function bindingFor(agent: AnyAgentEntry | undefined, event: string) {
  if (!agent || agent.meta.startedBy === 'unit') return undefined
  return agent.bindable?.find(b => b.event === event)
}

/** The agents that opt in to being started by `event` — the "On submit, start" picker's list. */
export function bindableAgents(event: string, agents: AgentDirectory): BindableAgent[] {
  return agentDefinitions(agents)
    .filter(agent => bindingFor(agent, event) !== undefined)
    .map(agent => ({
      key: agent.meta.key,
      title: agent.meta.title,
      description: agent.meta.description,
    }))
}

/**
 * Start the agent a SUBJECT named for this event — a form block's "On submit, start" choice.
 * The key is re-checked here, on the server, against the agent's own `bindable` list: an unknown
 * key, an agent that does not opt in to THIS event and one its unit alone starts
 * (`startedBy: 'unit'`) are the same 403 `agent_not_bindable`, so a forged or stale key starts
 * nothing and learns nothing. `event` is the delivery's own, read from `plugin_events` under its
 * tenant — never one the caller supplied.
 */
export async function startBoundAgent(
  ctx: StartContext,
  event: DeliveredEvent,
  agentKey: string
): Promise<EventRunResult> {
  const binding = bindingFor(ctx.agents.get(agentKey), event.name)
  if (!binding) {
    throw new ForbiddenError(
      `That agent cannot be started by ${event.name}`,
      ERROR_CODES.agentNotBindable
    )
  }
  return startForEvent(ctx, agentKey as AgentKey, event, binding.input(event.payload), 'bindable', {
    userId: null,
    subject: null,
    actAsUserId: binding.actAs?.(event.payload) ?? null,
  })
}
