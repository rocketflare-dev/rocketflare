/**
 * `emitEvent` — the one implementation behind every context's `ctx.emit`.
 *
 * The order is the contract: **validate → record → queue one delivery per subscriber → mark
 * dispatched.** The emitter never runs a handler (routes enqueue, never run), and the payload never
 * leaves Postgres: each `event.deliver` job carries the row id, the tenant and the subscriber's id.
 *
 * - An unknown name is a 400 `event_unknown`; a payload the declaration refuses is a 400
 *   `validation_failed` whose details are zod's issues (paths and messages — zod 4 copies no input
 *   value into an issue). The payload itself is never logged.
 * - A missing queue (`platform.jobs`) throws BEFORE the insert, so no event is recorded that
 *   nothing delivers.
 * - With an `idempotencyKey`, the partial unique index answers a second emit with the first row
 *   (`deduplicated`). A first emit that recorded and then failed to queue left `dispatched_at`
 *   NULL; the retry with the same key queues it then. Delivery is at least once either way, which
 *   is why every subscriber must be idempotent on `event.id`.
 * - No subscriber is not an error: the row is still the record (and what a later `bindable` start
 *   would need), and it is pruned like any other.
 * - A `kit.` event is the kit's alone: `emitEvent` (every unit's `ctx.emit`) refuses one with 400
 *   `event_unknown`, so no unit can forge a run's settle. The kit emits through `emitKitEvent`,
 *   which also narrows WHO hears it (`accepts`) and records nothing when nobody does.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import { and, eq, inArray } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { BadRequestError, ValidationError } from '../../http/errors'
import { enqueueJobs, requireJobsQueue, type ValidatedJobs } from '../../jobs/internal/producer'
import type { Logger } from '../../observability/logger'
import type { CoreUnit } from '../../units/units'
import { eventDefinition, isKitEventName } from './registry'
import { type EventSubscriber, subscribersFor } from './subscribers'
import { pluginEvents } from './tables/plugin-events'
import type { EmittedEvent } from './types'

export interface EmitEventInput {
  name: string
  tenantId: string
  payload: unknown
  idempotencyKey?: string
}

export async function emitEvent(
  db: KitDatabase,
  /** The context's `platform.jobs`; absent → `JobsQueueNotConfiguredError`, before the insert. */
  jobs: ValidatedJobs | null | undefined,
  /** Every unit (`kit.units`): the subscribers are theirs, one delivery each, in their order. */
  units: readonly CoreUnit[],
  input: EmitEventInput,
  logger?: Pick<Logger, 'info'>
): Promise<EmittedEvent> {
  if (isKitEventName(input.name)) {
    throw new BadRequestError(`Only the kit emits ${input.name}`, ERROR_CODES.eventUnknown, {
      event: input.name,
    })
  }
  return record(db, jobs, units, subscribersFor(units, input.name), input, logger)
}

/**
 * The kit's own emit (`kit.…` only): delivered to the subscribers `accepts` admits, and not
 * recorded at all when it admits none — a kit event nobody hears is not worth a row per run.
 */
export async function emitKitEvent(
  db: KitDatabase,
  jobs: ValidatedJobs | null | undefined,
  units: readonly CoreUnit[],
  input: EmitEventInput,
  accepts: (subscriber: EventSubscriber) => boolean,
  logger?: Pick<Logger, 'info'>
): Promise<EmittedEvent | null> {
  if (!isKitEventName(input.name)) throw new Error(`emitKitEvent: ${input.name} is not a kit event`)
  const hearers = subscribersFor(units, input.name).filter(accepts)
  if (hearers.length === 0) return null
  return record(db, jobs, units, hearers, input, logger)
}

/**
 * {@link emitKitEvent} for many payloads of one event at once, in the same order: one insert, one
 * enqueue of every delivery and one update, however many there are. With nobody to hear them it
 * asks the database nothing.
 */
export async function emitKitEvents(
  db: KitDatabase,
  jobs: ValidatedJobs | null | undefined,
  units: readonly CoreUnit[],
  input: { name: string; tenantId: string; payloads: readonly unknown[] },
  accepts: (subscriber: EventSubscriber) => boolean
): Promise<void> {
  const { name, tenantId, payloads } = input
  if (!isKitEventName(name)) throw new Error(`emitKitEvents: ${name} is not a kit event`)
  const hearers = subscribersFor(units, name).filter(accepts)
  const definition = eventDefinition(units, name)
  if (hearers.length === 0 || payloads.length === 0) return
  if (!definition) throw new Error(`emitKitEvents: ${name} is not declared`)
  const queue = requireJobsQueue(jobs)
  const recorded = await db
    .insert(pluginEvents)
    .values(
      payloads.map(payload => ({
        tenantId,
        name,
        source: definition.source,
        payload: definition.schema.parse(payload),
      }))
    )
    .returning({ id: pluginEvents.id })
  await enqueueJobs(
    queue,
    recorded.flatMap(({ id }) => deliveriesOf(tenantId, id, hearers))
  )
  const ids = recorded.map(row => row.id)
  await db
    .update(pluginEvents)
    .set({ dispatchedAt: new Date() })
    .where(and(eq(pluginEvents.tenantId, tenantId), inArray(pluginEvents.id, ids)))
}

/** One `event.deliver` per subscriber: ids only, the payload stays in Postgres. */
function deliveriesOf(
  tenantId: string,
  eventId: string,
  subscribers: readonly EventSubscriber[]
): JobInput[] {
  return subscribers.map(s => ({
    type: 'event.deliver',
    payload: { tenantId, eventId, subscriber: s.id },
  }))
}

async function record(
  db: KitDatabase,
  jobs: ValidatedJobs | null | undefined,
  units: readonly CoreUnit[],
  subscribers: readonly EventSubscriber[],
  input: EmitEventInput,
  logger?: Pick<Logger, 'info'>
): Promise<EmittedEvent> {
  const definition = eventDefinition(units, input.name)
  if (!definition) {
    throw new BadRequestError(`Unknown event: ${input.name}`, ERROR_CODES.eventUnknown, {
      event: input.name,
    })
  }
  const parsed = definition.schema.safeParse(input.payload)
  if (!parsed.success) throw new ValidationError(parsed.error.issues, 'Invalid event payload')
  const queue = requireJobsQueue(jobs)

  const values = {
    tenantId: input.tenantId,
    name: definition.name,
    source: definition.source,
    payload: parsed.data,
    idempotencyKey: input.idempotencyKey ?? null,
  }
  let deduplicated = false
  let [row] = input.idempotencyKey
    ? await db.insert(pluginEvents).values(values).onConflictDoNothing().returning()
    : await db.insert(pluginEvents).values(values).returning()
  if (!row && input.idempotencyKey) {
    deduplicated = true
    ;[row] = await db
      .select()
      .from(pluginEvents)
      .where(
        and(
          eq(pluginEvents.tenantId, input.tenantId),
          eq(pluginEvents.name, definition.name),
          eq(pluginEvents.idempotencyKey, input.idempotencyKey)
        )
      )
  }
  if (!row) throw new Error('plugin_events: insert returned no row')
  if (deduplicated && row.dispatchedAt) return { eventId: row.id, deduplicated, deliveries: 0 }

  const deliveries = deliveriesOf(input.tenantId, row.id, subscribers)
  if (deliveries.length > 0) await enqueueJobs(queue, deliveries)
  await db
    .update(pluginEvents)
    .set({ dispatchedAt: new Date() })
    .where(and(eq(pluginEvents.id, row.id), eq(pluginEvents.tenantId, input.tenantId)))
  // Names and counts only: the payload is never a log line.
  logger?.info(
    { event: definition.name, eventId: row.id, deliveries: deliveries.length, deduplicated },
    'event: emitted'
  )
  return { eventId: row.id, deduplicated, deliveries: deliveries.length }
}
