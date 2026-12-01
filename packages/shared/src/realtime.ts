/**
 * Realtime event contracts, composed for THIS app. "DB is the truth, WebSocket is a nudge": an
 * event names WHAT changed and the client re-queries. The event types and schemas are generic
 * (`./kit/realtime.ts`); this module calls `buildRealtime` with the app's unit tuple, which adds
 * every unit's `realtimeRoots` to what `access.changed` invalidates.
 */
import { buildRealtime } from './kit/realtime'
import { CONTRACT_UNITS } from './units'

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
} from './kit/realtime'

/**
 * Event type → query-key roots to invalidate (core's, with every unit's `realtimeRoots` added to
 * `access.changed`), and `invalidationsFor(event)` — the roots one event should invalidate,
 * including the `entity.changed` payload root. A ui test asserts every root is a `queryKeys` family.
 */
export const { REALTIME_INVALIDATIONS, invalidationsFor } = buildRealtime(CONTRACT_UNITS)
