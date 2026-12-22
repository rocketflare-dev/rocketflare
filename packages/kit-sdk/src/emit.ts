/**
 * Plugin events: `ctx.emit` on every context, and `EventCtx` for a
 * `ServerPlugin.eventHandlers` entry — "something happened in a plugin" as a durable, declared,
 * tenant-scoped fact that other plugins, the app and agents can subscribe to, the way an inbound
 * email is something that happened outside.
 *
 * - **Declare** the event in the plugin's shared entry: `events: { 'sites.form.submitted': schema }`
 *   (`<id>.<name>`, never `kit.`), and list the names in `plugin.json` `"events"`.
 * - **Emit** with `ctx.emit(name, { payload, idempotencyKey? })` from a route, a run or a tool (the
 *   tenant is the context's), or `{ tenantId, payload, … }` from a job, cron, email or public
 *   handler. It validates, records a `plugin_events` row and queues one delivery per subscriber;
 *   it never runs a handler. Name the THING in the key (`submission:<id>`) so a retried route is
 *   caught.
 * - **Subscribe** with `eventHandlers: [{ event, name, handle }]`; `handle(event, ctx)` adapts with
 *   `eventCtx(ctx)`. An agent subscribes with `triggers: [eventTrigger(...)]`, or opts in to a
 *   no-code picker with `bindable: [eventBinding(...)]` (`./agent-runs`).
 *
 * The payload may hold personal data (a form's fields): it is kept `EVENTS_RETENTION_DAYS` (7),
 * travels in no queue message, and must never reach a log line of yours either.
 */

import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import type { JobEnvelope, JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import { emitEvent } from '@rocketflare/kit-core/events/internal/emit'
import type {
  DeliveredEvent,
  Emit,
  EventContext,
  TenantEmit,
} from '@rocketflare/kit-core/events/internal/types'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import { enqueueJob, enqueueJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import { agentRunStarter, type StartAgentRunInput, type StartedAgentRun } from './agent-runs'
import { type UnitAi, unitAi } from './ai'
import { boundIntegrations } from './context-integrations'
import type { DurableObjectNamespaceLike } from './events'
import type { ContextIntegrations } from './integrations'
import { stepRealtime } from './realtime-step'
import { filesStorage } from './storage'
import type { PluginContext } from './types'

export type { EventName, EventPayload } from '@rocketflare/kit-core/events/internal/registry'
export type {
  AgentEventBinding,
  AgentEventTrigger,
  DeliveredEvent,
  Emit,
  EmitInput,
  EmittedEvent,
  EventContext,
  EventHandler,
  TenantEmit,
  TenantEmitInput,
} from '@rocketflare/kit-core/events/internal/types'

/**
 * What an emitter needs: the unit of work's database and logger, and its platform's queue (the
 * deliveries are jobs).
 */
type EmitterContext = Pick<PluginContext, 'db' | 'logger' | 'units' | 'actor'> & {
  platform: Pick<PluginContext['platform'], 'jobs'>
}

/** The background `emit` — the tenant named per call. Shared by every background context. */
export function eventEmitter({ db, logger, platform, units }: EmitterContext): Emit {
  return (event, input) =>
    emitEvent(
      db,
      platform.jobs,
      units,
      {
        name: event,
        tenantId: input.tenantId,
        payload: input.payload,
        ...(input.idempotencyKey !== undefined && { idempotencyKey: input.idempotencyKey }),
      },
      logger
    )
}

/** The same, bound to one tenant — a request's, a run's, a delivered event's. */
export function tenantEmitter(ctx: EmitterContext, tenantId: string): TenantEmit {
  const emit = eventEmitter(ctx)
  return (event, input) => emit(event, { ...input, tenantId })
}

/**
 * What an event handler works with, BOUND to the delivered event's tenant: nothing on it takes a
 * tenant id, so a handler cannot reach another organisation through a method by accident (its
 * queries still carry `tenantId` — `ctx.db` is the job's unscoped handle, as in every context).
 */
export interface EventCtx extends PluginContext {
  /** The event's organisation — the tenant predicate of every query the handler writes. */
  readonly tenantId: string
  enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>
  enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>
  /** Nudge this organisation's open tabs. Awaited — there is no `waitUntil` in a job. */
  nudge(entity: string, id?: string): Promise<void>
  /** Emit a follow-on event in the same organisation. */
  emit: TenantEmit
  /** The organisation's feature keys — skip the work when your flag is off for it. */
  features(): Promise<readonly string[]>
  /** R2; write under `tenants/<ctx.tenantId>/<plugin id>/…`. */
  storage(): StorageService
  durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, key?: string): Stub
  /**
   * `startAgentRun` in this organisation (the route's own gates; each refusal throws). Pass an
   * `idempotencyKey` derived from `event.id`. For "this event starts that agent" prefer the
   * agent's own `triggers`, which needs no handler at all.
   */
  startAgentRun(input: Omit<StartAgentRunInput, 'tenantId'>): Promise<StartedAgentRun>
  /**
   * Start the agent a SUBJECT named for THIS event — the form block's "On submit, start" choice,
   * read from the plugin's own stored, published configuration, never from the payload a visitor
   * sent. The host re-checks that the agent declares `bindable` for this event: an unknown key and
   * one that does not opt in are both a 403 `agent_not_bindable` (acknowledged, never retried).
   * Idempotent per (event, agent), shared with `triggers`; the run records the event.
   */
  startBoundAgent(agentKey: AgentKey | string): Promise<StartedAgentRun>
  /**
   * One structured model call in the event's organisation, on this unit's own prompt, as the
   * delivery's actor: budgeted, ledgered, traced under the delivery (`UnitAi.structured`).
   */
  readonly ai: UnitAi
  /**
   * The integrations this organisation has connected, as the delivery's own actor: an event has no
   * requester, so only the organisation's connection acts, and never a person's token
   * (`ctx.integrations.client({ integration })`; `./integrations`).
   */
  readonly integrations: ContextIntegrations
}

/** Adapt the host's `EventContext`. The only place a plugin's event half names a core internal. */
export function eventCtx(ctx: EventContext): EventCtx {
  const base: PluginContext = {
    db: ctx.db,
    config: ctx.config,
    logger: ctx.logger,
    env: ctx.env,
    platform: ctx.platform,
    units: ctx.units,
    contracts: ctx.contracts,
    actor: ctx.actor,
  }
  const event: DeliveredEvent = ctx.event
  const tenantId = event.tenantId
  const start = agentRunStarter(base)
  return {
    ...base,
    tenantId,
    enqueue: (input, options) => enqueueJob(ctx.platform.jobs, input, options),
    enqueueMany: async (inputs, options) => {
      await enqueueJobs(ctx.platform.jobs, inputs, options)
    },
    nudge: async (entity, id) => {
      await stepRealtime(ctx.platform.realtime).nudgeEntity(tenantId, entity, id)
    },
    emit: tenantEmitter(base, tenantId),
    features: () => tenantFeatures(ctx.db, ctx.config, ctx, tenantId),
    storage: () => filesStorage(ctx.platform.storage),
    durableObject: (namespace, key) =>
      namespace.get(namespace.idFromName(key ? `${tenantId}:${key}` : tenantId)),
    startAgentRun: input => start({ ...input, tenantId }),
    integrations: boundIntegrations(
      {
        db: ctx.db,
        config: ctx.config,
        units: ctx.units,
        ...(ctx.tracer && { tracer: ctx.tracer }),
        who: () => ({ actor: ctx.actor }),
        features: id => tenantFeatures(ctx.db, ctx.config, ctx, id),
      },
      tenantId
    ),
    ai: unitAi(
      {
        db: ctx.db,
        config: ctx.config,
        platform: ctx.platform,
        units: ctx.units,
        ...(ctx.tracer && { tracer: ctx.tracer }),
        actor: ctx.actor,
      },
      tenantId
    ),
    startBoundAgent: async agentKey => {
      // Function-scope, for the reason `./agent-runs` gives; the app's agents are the ones the
      // agents unit in this context's unit list carries.
      const [{ agentDirectoryOf }, { startBoundAgent }] = await Promise.all([
        import('@rocketflare/kit-agents/unit'),
        import('@rocketflare/kit-agents/runs/internal/triggers'),
      ])
      const agents = agentDirectoryOf(ctx.units)
      return startBoundAgent({ ...base, agents, platform: ctx.platform }, event, agentKey)
    },
  }
}
