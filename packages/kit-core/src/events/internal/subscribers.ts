/**
 * Who hears an event: every unit's `eventHandlers`, then every subscriber a unit derives
 * (`eventSubscribers()` — the kit's agents, one per agent trigger), in unit order — one
 * SUBSCRIBER each, with a stable id that an `event.deliver` job names. One job per
 * (event, subscriber), so each retries on its own.
 *
 * Ids: `handler:<unit id>:<name>`, `trigger:<agent key>:<index>`. They are what a queued message
 * carries across a deploy, so renaming a handler or reordering an agent's triggers strands the
 * deliveries already queued for the old id — those are logged and acknowledged.
 *
 * The units come from the caller (`kit.units`, through the job's context or the emitter's), on
 * every call: nothing here reads a unit list of its own.
 */
import type { JobContext } from '../../jobs/internal/consumer'
import { type CoreUnit, ownerUnitId } from '../../units/units'
import type { DeliveredEvent, EventHandler } from './types'

export interface EventSubscriber {
  id: string
  event: string
  /** The unit whose handler this is; a delivery to a unit turned off for the tenant is dropped. */
  unit?: string
  /**
   * The unit whose code hears the event: a handler's unit, a trigger's agent's unit (`core` for
   * the kit's own agents); absent for the kit's own subscribers. What decides who hears a kit
   * event about another unit's record (`runSettledAudience`).
   */
  owner?: string
  /**
   * The unit whose system actor delivers the event (`ctx.actor` in the handler): a handler's own
   * unit, the agents unit for a trigger. Absent: kit-core's.
   */
  actingUnit?: string
  deliver(event: DeliveredEvent, ctx: JobContext): Promise<void>
}

const HANDLER_ID_PREFIX = 'handler:'

/** Is this a unit's own `eventHandlers` entry, not a subscriber derived from an agent or webhook? */
export const isUnitHandler = (subscriber: EventSubscriber): boolean =>
  subscriber.id.startsWith(HANDLER_ID_PREFIX)

function handlerSubscriber(
  prefix: string,
  handler: EventHandler,
  actingUnit: string,
  unit?: string
): EventSubscriber {
  return {
    id: `${prefix}:${handler.name}`,
    event: handler.event,
    actingUnit,
    ...(unit && { unit, owner: unit }),
    deliver: (event, ctx) => handler.handle(event, { ...ctx, event }),
  }
}

/** Every subscriber of `units`: their declared handlers in unit order, then the derived ones. */
export function eventSubscribersOf(units: readonly CoreUnit[]): readonly EventSubscriber[] {
  return [
    ...units.flatMap(unit =>
      (unit.eventHandlers ?? []).map(h =>
        handlerSubscriber(`${HANDLER_ID_PREFIX}${unit.id}`, h, unit.id, ownerUnitId(unit))
      )
    ),
    ...units.flatMap(unit => unit.eventSubscribers?.(units) ?? []),
  ]
}

/** The subscribers of `units` to `event`, in delivery order. */
export function subscribersFor(units: readonly CoreUnit[], event: string): EventSubscriber[] {
  return eventSubscribersOf(units).filter(s => s.event === event)
}
