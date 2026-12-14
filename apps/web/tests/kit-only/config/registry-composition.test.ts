/**
 * The kit's type registries, as this checkout composes them: the event registry names the kit's
 * events plus every installed unit's, the same as the checkout's shared unit list, and the
 * registered schema is the app's barrel widened by the whole kit-ai schema. Moved from kit-core's
 * `tests/config/event-names-registry.test.ts` and `tests/config/kit-database.test.ts` (kit 1.6):
 * the registries are filled by the checkout's own `src/env.ts` and units, which the fixture app's
 * snapshot does not augment. Checked by `pnpm typecheck` (`expectTypeOf`).
 */

import { documents } from '@rocketflare/kit-ai/schema'
import type { KIT_EVENTS } from '@rocketflare/kit-contracts/registry/agents'
import type { RegisteredSchema } from '@rocketflare/kit-core/db/client'
import type {
  EventName,
  EventPayload,
  PluginEventName,
} from '@rocketflare/kit-core/events/internal/registry'
import type { EventNameOf, EventPayloadOf } from '@rocketflare/shared/plugins'
import type { SHARED_UNITS } from '@rocketflare/shared/units'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type * as appSchema from '@/db/schema'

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
})

describe('the registered schema', () => {
  it('registers the app schema with every kit-ai table, and keeps documents reachable from kit-ai', () => {
    // kit-ai's code is typed against all its tables whichever of its units the app registers
    // (`src/env.ts`), so the barrel is widened by the whole kit-ai schema.
    expectTypeOf<RegisteredSchema>().toEqualTypeOf<
      typeof appSchema & typeof import('@rocketflare/kit-ai/schema')
    >()
    expect(documents).toBeDefined()
  })
})
