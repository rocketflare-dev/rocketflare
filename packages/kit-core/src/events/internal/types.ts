/**
 * The shapes of the plugin event seam, type-only so every side can name them without
 * importing a module that reads a barrel: `plugins/types.ts` (`ServerPlugin.eventHandlers`), the
 * agent registry (`triggers`, `bindable`), the subscriber registry and the delivery job.
 */

import type { RunSubject } from '@rocketflare/kit-contracts/registry/agents'
import type { JobContext } from '../../jobs/internal/consumer'
import type { EventName, EventPayload, PluginEventName } from './registry'

/** One recorded event, as a subscriber receives it: re-read from `plugin_events`, re-validated. */
export interface DeliveredEvent<E extends EventName = EventName> {
  /** The `plugin_events` row id — the key for anything a subscriber must do once per event. */
  id: string
  name: E
  /** The organisation the event belongs to. Every write the subscriber makes is under it. */
  tenantId: string
  payload: EventPayload<E>
  occurredAt: Date
}

/** What `ctx.emit` answers. */
export interface EmittedEvent {
  eventId: string
  /** The same idempotency key was emitted before; `eventId` is THAT event and nothing new was queued. */
  deduplicated: boolean
  /** Deliveries queued by this call — one per subscriber; 0 for a deduplicated emit. */
  deliveries: number
}

/** The background `emit`: the tenant is named per call, as every background method takes it. */
export interface EmitInput<E extends EventName> {
  tenantId: string
  /** Validated against the declaring plugin's schema (400 `validation_failed`). Never logged. */
  payload: EventPayload<E>
  /**
   * At most one event per (tenant, name, key): a second emit answers the first (`deduplicated`).
   * Name the THING (`submission:<id>`), not the attempt, so a retried route or job is caught.
   */
  idempotencyKey?: string
}

/** The same input where the context is already bound to one tenant (a request, a run, a handler). */
export type TenantEmitInput<E extends EventName> = Omit<EmitInput<E>, 'tenantId'>

/** A unit emits its own events only: the kit's (`kit.…`) are refused, in the type and at run time. */
export type Emit = <E extends PluginEventName>(
  event: E,
  input: EmitInput<E>
) => Promise<EmittedEvent>
export type TenantEmit = <E extends PluginEventName>(
  event: E,
  input: TenantEmitInput<E>
) => Promise<EmittedEvent>

/**
 * What an event handler is given: the job's context — its own DB client, config, logger, env —
 * plus the event it is delivering. A plugin adapts it with `eventCtx(ctx)` from `@rocketflare/kit-sdk/emit`,
 * exactly as an email handler adapts with `emailCtx`; that adapter is TENANT-BOUND to the event.
 */
export interface EventContext extends JobContext {
  event: DeliveredEvent
}

/**
 * One subscription: a unit's `eventHandlers` entry (a plugin's or a domain's). Each gets
 * its OWN queued delivery per event, so one handler's failure retries alone. Throw to retry (30 s
 * doubling to 15 min, the toml's `max_retries`); a 4xx `ApiError` (a refusal retrying cannot change)
 * is logged and acknowledged instead. Await everything — there is no `waitUntil` in a job.
 *
 * `handle` is a METHOD on purpose: method parameters are bivariant, which is what lets a handler
 * typed for one event sit in a list of handlers for any.
 */
export interface EventHandler<E extends EventName = EventName> {
  event: E
  /** Unique within its plugin (or the app), `^[a-z][a-z0-9-]*$`: part of the delivery's id. */
  name: string
  handle(event: DeliveredEvent<E>, ctx: EventContext): Promise<void>
}

/**
 * An AUTOMATIC agent start: every `event` (that `where` accepts) starts the agent with
 * `input(payload)`, through `enqueueRun` — input validated against the agent's `inputSchema`, the
 * exclusive slot, the active-run cap, the daily budget. Idempotent per (event, agent).
 *
 * On the kit's run-settled event (`KIT_RUN_SETTLED_EVENT`) the trigger is a FOLLOW-UP: it starts
 * as the settled run's requester — refused, as their own start would be, when they are no longer
 * a member, may not start runs or may not open the agent's unit — and a chain stops at
 * `RUN_FOLLOW_UP_MAX_DEPTH`.
 */
export interface AgentEventTrigger<E extends EventName = EventName, Input = unknown> {
  event: E
  /** A pure filter over the payload; omitted = every event. */
  where?(payload: EventPayload<E>): boolean
  /** The agent's input, built from the payload. Validated by the agent's own `inputSchema`. */
  input(payload: EventPayload<E>): Input
  /**
   * The record the started run is about, from the payload; `null` for none. Omitted: none — except
   * on the kit's run-settled event, where the follow-up is about the settled run's subject.
   */
  subject?(payload: EventPayload<E>): RunSubject | null
  /**
   * The person the run acts AS on integrations (`integration_act_as_consents`): their user id, from
   * the payload, or `null` for none. The run stays system-started and gains no access; its
   * integration calls use that person's own connection only where they have recorded consent for
   * this agent (or for every trigger), else the organisation's, else `not_connected`. Every such
   * call says `act_as:<id>` on its audit row and span.
   */
  actAs?(payload: EventPayload<E>): string | null
}

/**
 * An OPT-IN: the agent may be started by `event` when a subject NAMES it — a form block an editor
 * pointed at it — never by the event alone. Listed by `GET /api/agents/bindable?event=` (and
 * `listBindableAgents`); started by `EventCtx.startBoundAgent(agentKey)`, which re-checks this
 * declaration on the server, so a forged agent key starts nothing.
 */
export interface AgentEventBinding<E extends EventName = EventName, Input = unknown> {
  event: E
  input(payload: EventPayload<E>): Input
  /** As `AgentEventTrigger.actAs`: the person the started run acts as on integrations. */
  actAs?(payload: EventPayload<E>): string | null
}
