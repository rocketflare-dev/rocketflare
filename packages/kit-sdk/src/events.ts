/**
 * Realtime nudges, notifications, activity and Durable Objects.
 *
 * **"DB is the truth, WebSocket is a nudge."** Everything here sends an id and a family root, never
 * a payload: the client re-queries. A nudge carrying the row would broadcast one member's data to
 * every socket in the tenant, because the hub fans out per TENANT while row visibility is per row.
 *
 * The one convention worth learning before writing a nudge: **the `entity` string of an
 * `entity.changed` nudge IS a TanStack query-key family root.** Declare it once — the server's
 * nudge and the UI's `queryKeys` root are the same constant — and `invalidationsFor()` wires the
 * socket up with no hook-side code at all. A plugin's roots start with `<id>:`, so one plugin's
 * invalidation can never reach another's cache.
 */

import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import {
  markNotificationsReadByData,
  notify,
  notifyMany,
  rewordNotificationsByData,
} from '@rocketflare/kit-core/notifications/notifications'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  nudge,
  nudgeUser,
  nudgeUsers,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import type { PluginBindings } from './types'

export type { ActivityInput } from '@rocketflare/kit-core/activity/activity'
export type { NotifyInput } from '@rocketflare/kit-core/notifications/notifications'
export type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'

/**
 * Nudge every socket in one tenant that a family of rows moved.
 *
 * `entity` is the query-key family root, `id` the row if there is one. Prefer `ctx.nudge(...)` on a
 * context, which fills the tenant in; this is the form a plugin's own service function takes when
 * it is called from several contexts.
 */
export function nudgeEntity(
  realtime: Realtime | undefined,
  tenantId: string,
  entity: string,
  id?: string
): void {
  nudge(realtime, realtimeEvent('entity.changed', tenantId, { entity, ...(id && { id }) }))
}

/**
 * Write a notification (and nudge the recipient's bell). Post-commit, like every nudge: a
 * notification about a row nobody can read yet is worse than a late one.
 */
/**
 * Append to the tenant's activity log as the context's actor: `recordActivityAs(ctx.db, input,
 * ctx.actor)`. Fire it through `ctx.defer(...)` from a route — it is a side effect that must never
 * fail the response — and `await` it everywhere else.
 */
/**
 * Settle a unit's own notifications once what they asked for is done, by a key in their `data`:
 * `markNotificationsReadByData(db, tenantId, type, key, values, realtime?)` marks every one of
 * `type` whose `data[key]` is among `values` read (and nudges the bells), and
 * `rewordNotificationsByData(db, tenantId, type, key, values, { body, data })` rewrites their
 * words (an approval request that has been answered). Both are tenant-scoped and answer the count.
 */
export {
  markNotificationsReadByData,
  notify,
  notifyMany,
  nudge,
  nudgeUser,
  nudgeUsers,
  realtimeEvent,
  recordActivityAs,
  rewordNotificationsByData,
}

/**
 * A Durable Object stub for one tenant, **with the tenant prefix built here rather than by the
 * caller**.
 *
 * This is the whole reason the method exists. `docs/CONCEPTS.md` §9 rejects Cloudflare's Agents SDK
 * partly because a DO's instance name is a client-supplied string, which converts tenant isolation
 * "from structure into convention" — `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts` parses queries and
 * cannot see a name string. A plugin calling `idFromName` itself reintroduces exactly that: one
 * forgotten prefix is a cross-tenant object with nothing in the repo able to notice.
 *
 * So the plugin never calls `idFromName`. It names a binding, a tenant and an optional key, and the
 * prefix is structural.
 */
export function durableObject<Id, Stub>(
  namespace: DurableObjectNamespaceLike<Id, Stub>,
  tenantId: string,
  key?: string
): Stub {
  return namespace.get(namespace.idFromName(key ? `${tenantId}:${key}` : tenantId))
}

/**
 * What `durableObject` needs of a namespace, structurally: an id from a name and a stub from an id.
 * A Cloudflare `DurableObjectNamespace<T>` is one, and the stub's type is inferred from it
 * (`DurableObjectStub<T>`), so `ctx.durableObject(env.MY_DO, key)` types as it always did without
 * this file naming the runtime.
 */
export interface DurableObjectNamespaceLike<Id, Stub> {
  idFromName(name: string): Id
  get(id: Id): Stub
}

/** The bindings slice `durableObject` needs — so a plugin's helper can take less than the whole env. */
export type DurableObjectBindings = PluginBindings
