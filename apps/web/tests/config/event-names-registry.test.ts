/**
 * The event names and payloads a unit subscribes to and emits are the kit's events plus every
 * installed unit's declared ones — the same types whether read off the shared unit list or the
 * kit's type registry. The `expectTypeOf` lines are checked by `pnpm typecheck`; the run-time
 * half checks the table is built from the unit list it is handed.
 */
import { KIT_EVENTS } from '@rocketflare/kit-contracts/registry/agents'
import {
  type EventName,
  type EventPayload,
  type EventSourceUnit,
  eventDefinitions,
  isEventName,
  KIT_EVENT_SOURCE_ID,
  type PluginEventName,
} from '@rocketflare/kit-core/events/registry'
import type { EventNameOf, EventPayloadOf } from '@rocketflare/shared/plugins'
import type { SHARED_UNITS } from '@rocketflare/shared/units'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'

type KitSource = { id: 'kit'; label: string; events: typeof KIT_EVENTS }
type Before = EventNameOf<(typeof SHARED_UNITS)[number] | KitSource>

describe('the event registry', () => {
  it('names the same events and payloads as the shared unit list did', () => {
    expectTypeOf<EventName>().toEqualTypeOf<Before>()
    expectTypeOf<PluginEventName>().toEqualTypeOf<Exclude<Before, EventNameOf<KitSource>>>()
    expectTypeOf<EventPayload<'kit.agent-run.settled'>>().toEqualTypeOf<
      EventPayloadOf<KitSource, 'kit.agent-run.settled'>
    >()
  })

  it('builds the table from the units it is handed, kit events first, first declaration wins', () => {
    const first = z.object({ a: z.string() })
    const units: readonly EventSourceUnit[] = [
      { id: 'core' },
      { id: 'one', shared: { id: 'one', events: { 'one.done': first, 'bad name': first } } },
      // Another unit's name is malformed here (not `two.…`); a second declaration under the same
      // id is the one duplicate the name rule lets through, and the first still wins.
      { id: 'two', shared: { id: 'two', events: { 'one.done': z.object({}), 'two.done': first } } },
      {
        id: 'one-again',
        shared: { id: 'one', events: { 'one.done': z.object({ b: z.number() }) } },
      },
    ]
    const table = eventDefinitions(units)
    expect([...table.keys()]).toEqual([...Object.keys(KIT_EVENTS), 'one.done', 'two.done'])
    expect(table.get('one.done')).toEqual({ name: 'one.done', source: 'one', schema: first })
    expect(table.get(Object.keys(KIT_EVENTS)[0] as string)?.source).toBe(KIT_EVENT_SOURCE_ID)
    expect(eventDefinitions(units)).toBe(table)
    expect(isEventName(units, 'two.done')).toBe(true)
    expect(isEventName([{ id: 'core' }], 'two.done')).toBe(false)
  })
})
