/**
 * The event table is built from the unit list it is handed. That the registry's types name the
 * kit's events plus every installed unit's (the same as the checkout's shared unit list) is a
 * claim about the checkout's composition: `apps/web/tests/kit-only/config/registry-composition.test.ts`.
 */

import { KIT_EVENTS } from '@rocketflare/kit-contracts/registry/agents'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  type EventSourceUnit,
  eventDefinitions,
  isEventName,
  KIT_EVENT_SOURCE_ID,
} from '../../src/events/internal/registry'

describe('the event registry', () => {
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
