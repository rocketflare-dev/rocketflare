/**
 * Realtime event contracts. "DB is the truth, WebSocket is a nudge": an event names WHAT
 * changed (its `type`, optionally an `entity.changed` payload `{ entity, id }`) and the client
 * re-queries — it never treats a payload as state. `REALTIME_INVALIDATIONS` maps each event type
 * to the TanStack query-key ROOTS the UI invalidates (the `queryKeys.<family>.all` prefixes in
 * `apps/web/src/ui/lib/query-keys.ts`); the server emits, the UI reacts, both through this file.
 *
 * The generic half: the event types are the kit's own closed set, and `buildRealtime(units)`
 * composes the invalidation map (`../realtime.ts` calls it with the app's unit tuple).
 */
import { z } from 'zod'
import type { ContractUnit } from './units'

export const realtimeEventTypeSchema = z.enum([
  'notification.created',
  'notification.read',
  'member.changed',
  'invitation.changed',
  'tenant.changed',
  /** This person's group membership changed — what they may READ has moved under them. */
  'access.changed',
  /** A feature flag moved for this tenant — what EXISTS for them has changed. */
  'features.changed',
  'entity.changed',
  'ping',
])
export type RealtimeEventType = z.infer<typeof realtimeEventTypeSchema>

/** Generic nudge: `entity` is a query-key root (`'members'`, `'activity'`…), `id` narrows it. */
export const entityChangedPayloadSchema = z.object({
  entity: z.string().min(1),
  id: z.string().optional(),
})
export type EntityChangedPayload = z.infer<typeof entityChangedPayloadSchema>

/**
 * A unit's own entity name: `<unit id>:<name>` — the unit's id, one colon, then a name of
 * lower-case letters, digits, `.`, `_` and `-`. A unit's query-key roots, the `entity` of the
 * `entity.changed` nudges its code sends, and the `type` of an agent run's subject all take it, so
 * one unit's nudge can never invalidate another's screens.
 */
export const UNIT_ENTITY_RE = /^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9._-]*$/

/** The longest unit entity name accepted (a run subject's `type`, an agent's `ctx.nudge`). */
export const UNIT_ENTITY_MAX = 120

/**
 * `null` when `entity` is in unit `unitId`'s namespace, else the sentence saying why not. The ONE
 * rule for a unit's entity names: the query-key root check, an agent's `ctx.nudge` and the run
 * subject read it.
 */
export function unitEntityProblem(unitId: string, entity: string): string | null {
  if (!entity.startsWith(`${unitId}:`)) return `'${entity}' must start with '${unitId}:'`
  if (entity.length > UNIT_ENTITY_MAX || !UNIT_ENTITY_RE.test(entity)) {
    return `'${entity}' must be '${unitId}:' then lower-case letters, digits, '.', '_' or '-'`
  }
  return null
}

/** What travels over the socket, `JSON.stringify`-ed. `at` is an ISO timestamp set by the emitter. */
export const realtimeEventSchema = z.object({
  type: realtimeEventTypeSchema,
  tenantId: z.string(),
  at: z.string().datetime(),
  payload: z.unknown().optional(),
})
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>

/**
 * Event type → query-key roots to invalidate. Roots are the first element(s) of the families in
 * `queryKeys`; `entity.changed` is resolved from its payload at runtime and `ping` invalidates
 * nothing. A ui test asserts every root here is a real `queryKeys` family.
 */
/**
 * Home's summary (`GET /api/home/summary`) aggregates several families, so it is a root of its
 * own that the events behind its parts also invalidate — including, through
 * `HOME_ENTITY_ROOTS`, the `entity.changed` nudges of the families it summarises.
 */
const HOME = ['home']

/** The `entity.changed` roots Home's summary includes a part of. */
export const HOME_ENTITY_ROOTS: readonly string[] = ['agent-run', 'documents', 'knowledge']

const CORE_REALTIME_INVALIDATIONS: Record<RealtimeEventType, string[][]> = {
  'notification.created': [['notifications']],
  'notification.read': [['notifications']],
  'member.changed': [['members'], HOME],
  'invitation.changed': [['invitations'], ['pending-invitations'], HOME],
  'tenant.changed': [['tenant'], ['tenants'], ['auth'], HOME],
  // Sent to the affected people only (`nudgeUsers`): their ability to see content changed, so the
  // session (which carries their groups), both visibility-bearing resources and the groups view
  // are all stale at once.
  // `knowledge` (and its badge count): a fact is read through its document, so the review items,
  // the count and the entity pages move too.
  'access.changed': [
    ['auth'],
    ['documents'],
    ['groups'],
    ['knowledge'],
    ['knowledge-review-count'],
    HOME,
  ],
  // Features ride the session, so the session is what has to be re-fetched; `features` covers the
  // read-only list the CLI and the debugging surface use.
  'features.changed': [['auth'], ['features']],
  'entity.changed': [],
  ping: [],
}

/**
 * The invalidation map with every unit's `realtimeRoots` added to `access.changed`, and
 * `invalidationsFor()` over it.
 *
 * Only that event: a unit whose rows carry `visibility` has to be re-fetched when somebody's
 * group membership moves under them, or they keep looking at content they can no longer open.
 * Everything else a unit needs is an `entity.changed` nudge naming its own query-key root, which
 * needs no registration at all.
 */
export function buildRealtime<const U extends readonly ContractUnit[]>(units: U) {
  const REALTIME_INVALIDATIONS: Record<RealtimeEventType, string[][]> = {
    ...CORE_REALTIME_INVALIDATIONS,
    'access.changed': [
      ...CORE_REALTIME_INVALIDATIONS['access.changed'],
      ...units.flatMap(unit => (unit.realtimeRoots ?? []).map(root => [root])),
    ],
  }

  /** The query-key roots an event should invalidate, including the `entity.changed` payload root. */
  function invalidationsFor(event: RealtimeEvent): string[][] {
    if (event.type === 'entity.changed') {
      const parsed = entityChangedPayloadSchema.safeParse(event.payload)
      if (!parsed.success) return []
      const root = parsed.data.entity
      return HOME_ENTITY_ROOTS.includes(root) ? [[root], HOME] : [[root]]
    }
    return REALTIME_INVALIDATIONS[event.type]
  }

  return { REALTIME_INVALIDATIONS, invalidationsFor }
}

/**
 * What `buildRealtime` returns for a unit tuple. Generic for symmetry with the other builders: the
 * event types are the kit's closed set and a unit adds only query-key roots (strings), so today the
 * result's type does not depend on WHICH units.
 */
export type RealtimeFrom<U extends readonly ContractUnit[]> = ReturnType<typeof buildRealtime<U>>
