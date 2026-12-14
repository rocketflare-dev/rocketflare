// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/realtime.ts`. Do not edit: it is written from the kit's own file.
/**
 * Realtime event contracts, composed for THIS app. "DB is the truth, WebSocket is a nudge": an
 * event names WHAT changed and the client re-queries. The event types and schemas are generic
 * (`./kit/realtime.ts`); this module publishes `contracts.realtime` (`./units.ts`), whose `buildRealtime` adds
 * every unit's `realtimeRoots` to what `access.changed` invalidates.
 */
import { contracts } from './units'

export {
  type EntityChangedPayload,
  entityChangedPayloadSchema,
  HOME_ENTITY_ROOTS,
  type RealtimeEvent,
  type RealtimeEventType,
  realtimeEventSchema,
  realtimeEventTypeSchema,
  UNIT_ENTITY_MAX,
  UNIT_ENTITY_RE,
  unitEntityProblem,
} from '@rocketflare/kit-contracts/registry/realtime'

/**
 * Event type → query-key roots to invalidate (core's, with every unit's `realtimeRoots` added to
 * `access.changed`), and `invalidationsFor(event)` — the roots one event should invalidate,
 * including the `entity.changed` payload root. A ui test asserts every root is a `queryKeys` family.
 */
export const { REALTIME_INVALIDATIONS, invalidationsFor } = contracts.realtime
