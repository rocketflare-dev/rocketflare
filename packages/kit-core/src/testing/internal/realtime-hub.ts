/**
 * A neutral `RealtimeHub` (`src/platform/types.ts`) that records what it was asked to do — the fake
 * for tests of platform-neutral code, which never needs a Durable Object namespace to see a nudge.
 * `sends` holds every broadcast in call order, `closes` every `closeSockets` target, `accepted` every
 * upgrade handed over; `accept` answers 501 like the namespace stub (Node cannot carry a 101).
 *
 * It is also a hub: `accept` admits a connection for the member (`connectionOf(response)`), each
 * send reaches the open connections it targets as one JSON text frame and answers how many, and
 * `closeSockets` ends the ones it names with code 4001. The rules it shares with every runtime's
 * hub are the platform conformance suite's (`@testkit/conformance/platform/realtime`).
 */
import type { RealtimeEvent } from '@rocketflare/kit-contracts/registry/realtime'
import type {
  BroadcastResult,
  RealtimeHub,
  RealtimeMember,
  SocketCloseTarget,
} from '../../platform/types'

export type RecordedSend =
  | { to: 'tenant'; tenantId: string; event: RealtimeEvent }
  | { to: 'user'; tenantId: string; userId: string; event: RealtimeEvent }
  | { to: 'users'; tenantId: string; userIds: string[]; event: RealtimeEvent }

/** The close code for a connection whose membership or session has ended. */
const REVOKED = 4001

/** One admitted connection, as its client sees it. */
export class MemoryRealtimeConnection {
  /** The text frames the client received, in order. */
  readonly frames: string[] = []
  /** The code the connection was closed with; `null` while it is open. */
  closeCode: number | null = null

  constructor(readonly member: RealtimeMember) {}

  get open(): boolean {
    return this.closeCode === null
  }

  /** The client goes away. */
  close(code = 1000): void {
    if (this.open) this.closeCode = code
  }
}

export class RecordingRealtimeHub implements RealtimeHub {
  readonly sends: RecordedSend[] = []
  readonly closes: SocketCloseTarget[] = []
  readonly accepted: { url: string; member: RealtimeMember }[] = []
  /** Every connection `accept` admitted, in order (closed ones included). */
  readonly connections: MemoryRealtimeConnection[] = []
  private readonly admitted = new WeakMap<Response, MemoryRealtimeConnection>()

  async toTenant(tenantId: string, event: RealtimeEvent): Promise<BroadcastResult> {
    this.sends.push({ to: 'tenant', tenantId, event })
    return this.deliver(c => c.member.tenantId === tenantId, event)
  }

  async toUser(tenantId: string, userId: string, event: RealtimeEvent): Promise<BroadcastResult> {
    this.sends.push({ to: 'user', tenantId, userId, event })
    return this.deliver(c => c.member.tenantId === tenantId && c.member.userId === userId, event)
  }

  async toUsers(
    tenantId: string,
    userIds: string[],
    event: RealtimeEvent
  ): Promise<BroadcastResult> {
    this.sends.push({ to: 'users', tenantId, userIds: [...userIds], event })
    const users = new Set(userIds)
    return this.deliver(c => c.member.tenantId === tenantId && users.has(c.member.userId), event)
  }

  async closeSockets(target: SocketCloseTarget): Promise<void> {
    this.closes.push({ ...target })
    for (const connection of this.connections) {
      const { member } = connection
      if (member.tenantId !== target.tenantId) continue
      // A session belongs to one person, so it is the narrower filter.
      const named = target.sessionId
        ? member.sessionId === target.sessionId
        : target.userId
          ? member.userId === target.userId
          : true
      if (named) connection.close(REVOKED)
    }
  }

  async accept(request: Request, member: RealtimeMember): Promise<Response> {
    this.accepted.push({ url: request.url, member: { ...member } })
    const connection = new MemoryRealtimeConnection({ ...member })
    this.connections.push(connection)
    const response = new Response('hub stub', { status: 501 })
    this.admitted.set(response, connection)
    return response
  }

  /** The connection an `accept` answered `response` for; `null` for any other response. */
  connectionOf(response: Response): MemoryRealtimeConnection | null {
    return this.admitted.get(response) ?? null
  }

  private deliver(
    targets: (connection: MemoryRealtimeConnection) => boolean,
    event: RealtimeEvent
  ): BroadcastResult {
    const frame = JSON.stringify(event)
    let delivered = 0
    for (const connection of this.connections) {
      if (!connection.open || !targets(connection)) continue
      connection.frames.push(frame)
      delivered++
    }
    return { delivered }
  }

  clear(): void {
    this.sends.length = 0
    this.closes.length = 0
    this.accepted.length = 0
    this.connections.length = 0
  }
}
