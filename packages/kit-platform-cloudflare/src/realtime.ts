/**
 * `RealtimeHub` over the `NOTIFICATIONS_HUB` Durable Object namespace: one hub object per tenant
 * (`idFromName(tenantId)`), reached by typed RPC for every send and close, and by `fetch` for the
 * `/ws` upgrade. The only file that addresses the namespace; kit code holds a `RealtimeHub`
 * (`platform.realtime`) and never sees the binding.
 *
 * Every call is a span, `realtime.<operation>`: a tenant's hub that was asleep shows there as a slow
 * one. It nests in the kit's active span where there is one (an agent run, chat); a request or a
 * deferred send has none, so an app that traces its requests passes `instrumentHub`
 * (`cloudflarePlatform`'s options) and wraps the call in a span of its own.
 */
import type { CoreConfig } from '@rocketflare/kit-core/config'
import { traceStep } from '@rocketflare/kit-core/observability/internal/context'
import { ATTR } from '@rocketflare/kit-core/observability/internal/genai-attributes'
import type { RealtimeHub } from '@rocketflare/kit-core/platform/types'
import { HUB_HEADERS } from './internal/hub-headers'
import type { NotificationsHubObject } from './notifications-hub'

/** The namespace as this file uses it — the app's binding, typed by its own exported class. */
export interface HubBindings {
  NOTIFICATIONS_HUB?: DurableObjectNamespace<NotificationsHubObject>
}

/** One call to a tenant's hub, as a tracer sees it: never who it is for, nor what is sent. */
export interface HubCall {
  readonly operation: 'accept' | 'toTenant' | 'toUser' | 'toUsers' | 'closeSockets'
  readonly tenantId: string
}

/** Runs `call`, whose result and failure it must answer unchanged. */
export type HubInstrumentation = <T>(about: HubCall, call: () => Promise<T>) => Promise<T>

const inActiveSpan: HubInstrumentation = ({ operation, tenantId }, call) =>
  traceStep(
    { name: `realtime.${operation}`, kind: 'span', attributes: { [ATTR.tenantId]: tenantId } },
    call
  )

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
  config: Pick<CoreConfig, 'APP_ENV' | 'DATA_JURISDICTION'> = { APP_ENV: 'development' },
  instrument: HubInstrumentation = inActiveSpan
): RealtimeHub | null {
  const bound = env.NOTIFICATIONS_HUB
  if (!bound) return null
  const namespace = inJurisdiction(bound, config)
  const stub = (tenantId: string) => namespace.get(namespace.idFromName(tenantId))
  /** `async`, so a stub's RPC promise is awaited inside the span. */
  const call = <T>(
    operation: HubCall['operation'],
    tenantId: string,
    run: (hub: ReturnType<typeof stub>) => Promise<T>
  ): Promise<T> => instrument({ operation, tenantId }, async () => run(stub(tenantId)))
  return {
    toTenant: (tenantId, event) => call('toTenant', tenantId, hub => hub.broadcast(event)),
    toUser: (tenantId, userId, event) =>
      call('toUser', tenantId, hub => hub.broadcastToUser(userId, event)),
    toUsers: (tenantId, userIds, event) =>
      call('toUsers', tenantId, hub => hub.broadcastToUsers(userIds, event)),
    // A session belongs to one person, so `sessionId` already narrows past `userId`.
    closeSockets: ({ tenantId, userId, sessionId }) =>
      call('closeSockets', tenantId, hub =>
        sessionId ? hub.closeSession(sessionId) : userId ? hub.closeUser(userId) : hub.closeAll()
      ),
    // A FRESH request: the client's headers (its cookie, and any `X-*` it made up) never reach the
    // hub, which trusts these three because nothing else can reach it.
    accept: (request, member) =>
      call('accept', member.tenantId, hub =>
        hub.fetch(
          new Request(request.url, {
            headers: {
              Upgrade: 'websocket',
              [HUB_HEADERS.tenantId]: member.tenantId,
              [HUB_HEADERS.userId]: member.userId,
              [HUB_HEADERS.sessionId]: member.sessionId,
            },
          })
        )
      ),
  }
}
