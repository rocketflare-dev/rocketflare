/**
 * Realtime nudges. Routes and services never address the hub; they call `nudge*()` with the
 * invocation's `Realtime` — `{ defer, hub }`, from `withAuth` on a request — which builds the event
 * and hands the send to `defer` (`waitUntil`): never awaited on the response path, never allowed to
 * fail the request. "DB is the truth, WebSocket is a nudge."
 *
 * The hub is the platform's (`platform.realtime`, a `RealtimeHub` from `src/platform/types.ts`);
 * `null` without one, and then every function here is a no-op.
 */
import type { RealtimeEvent, RealtimeEventType } from '@rocketflare/kit-contracts/registry/realtime'
import type { Defer, RealtimeHub } from '../../platform/types'

export type { Broadcaster, BroadcastResult, RealtimeHub } from '../../platform/types'

/** One notification row, as it is announced: ids and its type, never what it says. */
export interface CreatedNotification {
  notificationId: string
  userId: string
  type: string
}

/** Everything a service needs to nudge: how to defer, and the hub (`null`: nudges are no-ops). */
export interface Realtime {
  defer: Defer
  hub: RealtimeHub | null
  /**
   * Tell the units that subscribe to `kit.notification.created` about new rows, committed ones only
   * (`notificationAnnouncer`, `events/internal/notification-events.ts`). Never throws. A handle without it
   * nudges and announces nothing.
   */
  announceNotifications?: AnnounceNotifications
}

export type AnnounceNotifications = (
  tenantId: string,
  created: readonly CreatedNotification[]
) => Promise<void>

export function realtimeEvent(
  type: RealtimeEventType,
  tenantId: string,
  payload?: unknown
): RealtimeEvent {
  return { type, tenantId, at: new Date().toISOString(), ...(payload !== undefined && { payload }) }
}

/** Tenant-wide nudge (member / invitation / tenant changes). No-op without a hub. */
export function nudge(rt: Realtime | undefined, event: RealtimeEvent): void {
  const hub = rt?.hub
  if (!rt || !hub) return
  rt.defer(() => hub.toTenant(event.tenantId, event))
}

/** One user's sockets in the tenant (their notifications). */
export function nudgeUser(rt: Realtime | undefined, userId: string, event: RealtimeEvent): void {
  const hub = rt?.hub
  if (!rt || !hub) return
  rt.defer(() => hub.toUser(event.tenantId, userId, event))
}

/**
 * The listed people's sockets in the tenant, where WHO is a query: `audience` runs inside the
 * deferred send, so the response (or the step) never waits on it. Nobody listed → nothing sent.
 */
export function nudgeAudience(
  rt: Realtime | undefined,
  audience: () => Promise<readonly string[]>,
  event: RealtimeEvent
): void {
  const hub = rt?.hub
  if (!rt || !hub) return
  rt.defer(async () => {
    const userIds = await audience()
    if (userIds.length > 0) await hub.toUsers(event.tenantId, [...userIds], event)
  })
}

/** Where a closing RPC cannot wait for `waitUntil`: run it and let the caller await `flush`. */
export function collectingRealtime(
  hub: RealtimeHub | null,
  announceNotifications?: AnnounceNotifications
): Realtime & { flush(): Promise<void> } {
  const pending: Promise<unknown>[] = []
  return {
    hub,
    ...(announceNotifications && { announceNotifications }),
    defer: work => pending.push(work()),
    flush: async () => {
      await Promise.allSettled(pending)
    },
  }
}

/**
 * Close a person's sockets in the listed tenants. Call after the change has committed: the
 * database has already refused them, and a socket is the only thing still open.
 */
export function closeUserSockets(
  rt: Realtime | undefined,
  tenantIds: string | readonly string[],
  userId: string
): void {
  const hub = rt?.hub
  if (!rt || !hub) return
  for (const tenantId of typeof tenantIds === 'string' ? [tenantIds] : tenantIds) {
    rt.defer(() => hub.closeSockets({ tenantId, userId }))
  }
}

/** Close the sockets of one session, which may have connected to any of the person's tenants. */
export function closeSessionSockets(
  rt: Realtime | undefined,
  tenantIds: readonly string[],
  sessionId: string
): void {
  const hub = rt?.hub
  if (!rt || !hub) return
  for (const tenantId of tenantIds) {
    rt.defer(() => hub.closeSockets({ tenantId, sessionId }))
  }
}

/** Close every socket in a tenant's hub. */
export function closeTenantSockets(rt: Realtime | undefined, tenantId: string): void {
  const hub = rt?.hub
  if (!rt || !hub) return
  rt.defer(() => hub.closeSockets({ tenantId }))
}

export function nudgeUsers(
  rt: Realtime | undefined,
  userIds: string[],
  event: RealtimeEvent
): void {
  const hub = rt?.hub
  if (!rt || !hub || userIds.length === 0) return
  rt.defer(() => hub.toUsers(event.tenantId, userIds, event))
}
