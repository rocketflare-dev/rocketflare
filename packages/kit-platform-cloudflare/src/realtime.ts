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

type HubNamespace = DurableObjectNamespace<NotificationsHubObject>

/**
 * The namespace inside `DATA_JURISDICTION`, when set. Local workerd (`pnpm dev`) throws
 * "Jurisdiction restrictions are not implemented in workerd", so under `APP_ENV=development` the
 * namespace itself stands in; anywhere else the error stands, rather than a hub quietly outside
 * the jurisdiction.
 */
function inJurisdiction(
  bound: HubNamespace,
  config: Pick<CoreConfig, 'APP_ENV' | 'DATA_JURISDICTION'>
): HubNamespace {
  if (!config.DATA_JURISDICTION) return bound
  try {
    return bound.jurisdiction(config.DATA_JURISDICTION)
  } catch (err) {
    if (config.APP_ENV === 'development') return bound
    throw err
  }
}

/**
 * The hub, or `null` without the binding (tests, zero-config dev): every nudge is then a no-op.
 * With `DATA_JURISDICTION` every hub object is created and runs inside it
 * (`namespace.jurisdiction(j)`). The hubs hold nothing at rest, so the objects addressed before
 * the jurisdiction was set are simply never reached again.
 */
export function cloudflareRealtime(
  env: HubBindings,
  config: Pick<CoreConfig, 'APP_ENV' | 'DATA_JURISDICTION'> = { APP_ENV: 'development' }
): RealtimeHub | null {
  const bound = env.NOTIFICATIONS_HUB
  if (!bound) return null
  const namespace = inJurisdiction(bound, config)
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
