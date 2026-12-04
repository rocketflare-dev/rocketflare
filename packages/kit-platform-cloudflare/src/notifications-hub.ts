/**
 * The `NotificationsHub` Durable Object, as a class factory: the app's `src/worker.ts` writes
 * `export class NotificationsHub extends createNotificationsHub<AppBindings>() {}` — a CLASS
 * declaration, never `export const`, or `wrangler types` types the binding's stub as `any`. One
 * instance per tenant (`idFromName(tenantId)`). Hibernation API — sockets are accepted with `tenant:`/`user:`
 * tags, per-socket metadata lives in the attachment, and `setWebSocketAutoResponse` answers
 * `{"type":"ping"}` without waking the object. Stateless: no `ctx.storage`, so migrations are free.
 *
 * `fetch()` handles ONLY the WebSocket upgrade `accept` forwards (`./realtime.ts`, called by
 * `@rocketflare/kit-core/realtime/ws-router`). It trusts the `HUB_HEADERS` because the object is
 * reachable solely via the `NOTIFICATIONS_HUB` binding and `accept` builds a fresh request carrying
 * only the upgrade and the identity the route resolved (cookie → session → membership). The headers
 * are private to this folder. Publishing is RPC (`broadcast`, `broadcastToUser`,
 * `broadcastToUsers`, `connectionCount`), never fetch dispatch; `./realtime.ts` is the only caller.
 * So is closing: `closeUser`, `closeSession` and `closeAll` end an admitted socket when the
 * membership or session behind it is gone, with close code `SOCKET_REVOKED_CODE`.
 */

import { DurableObject } from 'cloudflare:workers'
import type { RealtimeEvent } from '@rocketflare/kit-contracts/registry/realtime'
import type { BroadcastResult } from '@rocketflare/kit-core/platform/types'
import { HUB_HEADERS } from './internal/hub-headers'

/** Survives hibernation via `serializeAttachment`; the tags carry tenant and user. */
interface HubAttachment {
  userId: string
  sessionId: string
  connectedAt: string
}

/** The close code for a socket whose membership or session has ended. */
const SOCKET_REVOKED_CODE = 4001

const PING = JSON.stringify({ type: 'ping' })
const PONG = JSON.stringify({ type: 'pong' })

function badRequest(error: string): Response {
  return new Response(JSON.stringify({ error, statusCode: 400, code: 'bad_request' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * The hub class for an app whose bindings are `Env`. It reads nothing from `env` and the app
 * hands it nothing: the factory exists so the class is the app's own export (a binding's
 * `class_name` resolves against `worker.ts`), not to close over a host.
 */
export function createNotificationsHub<Env = unknown>() {
  return class NotificationsHub extends DurableObject<Env> {
    constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env)
      // Keepalives are answered by the runtime; a hibernated object stays asleep.
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
    }

    /** The upgrade forwarded by `GET /ws`. Anything else is a 400 — there is no other surface. */
    async fetch(request: Request): Promise<Response> {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return badRequest('Expected a WebSocket upgrade')
      }
      const tenantId = request.headers.get(HUB_HEADERS.tenantId)
      const userId = request.headers.get(HUB_HEADERS.userId)
      const sessionId = request.headers.get(HUB_HEADERS.sessionId)
      if (!tenantId || !userId || !sessionId) {
        return badRequest('Missing hub identity headers')
      }

      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket]
      // Tags are immutable after accept and indexed by the runtime — `getWebSockets(tag)` is O(match).
      this.ctx.acceptWebSocket(server, [`tenant:${tenantId}`, `user:${userId}`])
      const attachment: HubAttachment = { userId, sessionId, connectedAt: new Date().toISOString() }
      server.serializeAttachment(attachment)

      return new Response(null, { status: 101, webSocket: client })
    }

    // ---- RPC ---------------------------------------------------------------------------------

    /** Every socket in this tenant's hub. */
    async broadcast(event: RealtimeEvent): Promise<BroadcastResult> {
      return this.deliver(this.ctx.getWebSockets(), event)
    }

    async broadcastToUser(userId: string, event: RealtimeEvent): Promise<BroadcastResult> {
      return this.deliver(this.ctx.getWebSockets(`user:${userId}`), event)
    }

    async broadcastToUsers(userIds: string[], event: RealtimeEvent): Promise<BroadcastResult> {
      const sockets = new Set<WebSocket>()
      for (const userId of new Set(userIds)) {
        for (const ws of this.ctx.getWebSockets(`user:${userId}`)) sockets.add(ws)
      }
      return this.deliver([...sockets], event)
    }

    async connectionCount(): Promise<{ count: number }> {
      return { count: this.ctx.getWebSockets().length }
    }

    /** Every socket of one person in this tenant: their membership ended or they were blocked. */
    async closeUser(userId: string): Promise<void> {
      this.close(this.ctx.getWebSockets(`user:${userId}`))
    }

    /** The sockets one signed-out session opened. */
    async closeSession(sessionId: string): Promise<void> {
      const sockets = this.ctx
        .getWebSockets()
        .filter(ws => (ws.deserializeAttachment() as HubAttachment | null)?.sessionId === sessionId)
      this.close(sockets)
    }

    /** Every socket in this tenant's hub: the tenant was suspended. */
    async closeAll(): Promise<void> {
      this.close(this.ctx.getWebSockets())
    }

    private close(sockets: WebSocket[]): void {
      for (const ws of sockets) {
        try {
          ws.close(SOCKET_REVOKED_CODE, 'revoked')
        } catch {
          // already closed
        }
      }
    }

    private deliver(sockets: WebSocket[], event: RealtimeEvent): BroadcastResult {
      const payload = JSON.stringify(event)
      let delivered = 0
      for (const ws of sockets) {
        try {
          ws.send(payload)
          delivered++
        } catch {
          // A socket the runtime has not yet reaped; closing it lets the client reconnect.
          try {
            ws.close(1011, 'send failed')
          } catch {
            // already closed
          }
        }
      }
      return { delivered }
    }

    // ---- Hibernation handlers ----------------------------------------------------------------

    /** Clients only ever send keepalives; `ping` is normally auto-answered before reaching here. */
    async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
      if (typeof message !== 'string') return
      try {
        const data = JSON.parse(message) as { type?: unknown }
        if (data.type === 'ping') ws.send(PONG)
      } catch {
        // ignore malformed frames
      }
    }

    async webSocketClose(): Promise<void> {
      // The runtime drops the socket and its tags; nothing else is held per connection.
    }

    async webSocketError(ws: WebSocket): Promise<void> {
      try {
        ws.close(1011, 'websocket error')
      } catch {
        // already closed
      }
    }
  }
}

/** The hub's RPC surface, as `./realtime.ts` addresses it. */
export type NotificationsHubObject = InstanceType<ReturnType<typeof createNotificationsHub>>
