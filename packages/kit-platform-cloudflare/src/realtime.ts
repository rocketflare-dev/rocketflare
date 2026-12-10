/**
 * `RealtimeHub` over the `NOTIFICATIONS_HUB` Durable Object namespace: one hub object per tenant
 * (`idFromName(tenantId)`), reached by typed RPC for every send and close, and by `fetch` for the
 * `/ws` upgrade. The only file that addresses the namespace; kit code holds a `RealtimeHub`
 * (`platform.realtime`) and never sees the binding.
 */
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { RealtimeHub } from '@rocketflare/kit-core/platform/types'
import { HUB_HEADERS } from './internal/hub-headers'
import type { NotificationsHubObject } from './notifications-hub'

/** The namespace as this file uses it — the app's binding, typed by its own exported class. */
export interface HubBindings {
  NOTIFICATIONS_HUB?: DurableObjectNamespace<NotificationsHubObject>
}

/**
 * The hub, or `null` without the binding (tests, zero-config dev): every nudge is then a no-op.
 * With a `jurisdiction` (`DATA_JURISDICTION`) every hub object is created and runs inside it
 * (`namespace.jurisdiction(j)`). The hubs hold nothing at rest, so the objects addressed before
 * the jurisdiction was set are simply never reached again.
 */
export function cloudflareRealtime(
  env: HubBindings,
  jurisdiction?: CoreConfig['DATA_JURISDICTION']
): RealtimeHub | null {
  const bound = env.NOTIFICATIONS_HUB
  if (!bound) return null
  const namespace = jurisdiction ? bound.jurisdiction(jurisdiction) : bound
  const stub = (tenantId: string) => namespace.get(namespace.idFromName(tenantId))
  return {
    toTenant: (tenantId, event) => stub(tenantId).broadcast(event),
    toUser: (tenantId, userId, event) => stub(tenantId).broadcastToUser(userId, event),
    toUsers: (tenantId, userIds, event) => stub(tenantId).broadcastToUsers(userIds, event),
    // A session belongs to one person, so `sessionId` already narrows past `userId`.
    closeSockets: ({ tenantId, userId, sessionId }) =>
      sessionId
        ? stub(tenantId).closeSession(sessionId)
        : userId
          ? stub(tenantId).closeUser(userId)
          : stub(tenantId).closeAll(),
    // A FRESH request: the client's headers (its cookie, and any `X-*` it made up) never reach the
    // hub, which trusts these three because nothing else can reach it.
    accept: (request, member) =>
      stub(member.tenantId).fetch(
        new Request(request.url, {
          headers: {
            Upgrade: 'websocket',
            [HUB_HEADERS.tenantId]: member.tenantId,
            [HUB_HEADERS.userId]: member.userId,
            [HUB_HEADERS.sessionId]: member.sessionId,
          },
        })
      ),
  }
}
