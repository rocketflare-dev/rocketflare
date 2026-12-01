/**
 * A neutral `RealtimeHub` (`src/platform/types.ts`) that records what it was asked to do — the fake
 * for tests of platform-neutral code, which never needs a Durable Object namespace to see a nudge.
 * `sends` holds every broadcast in call order, `closes` every `closeSockets` target, `accepted` every
 * upgrade handed over; `accept` answers 501 like the namespace stub (Node cannot carry a 101).
 */
import type { RealtimeEvent } from '@rocketflare/shared/kit/realtime'
import type {
  BroadcastResult,
  RealtimeHub,
  RealtimeMember,
  SocketCloseTarget,
} from '@/platform/types'

export type RecordedSend =
  | { to: 'tenant'; tenantId: string; event: RealtimeEvent }
  | { to: 'user'; tenantId: string; userId: string; event: RealtimeEvent }
  | { to: 'users'; tenantId: string; userIds: string[]; event: RealtimeEvent }

export class RecordingRealtimeHub implements RealtimeHub {
  readonly sends: RecordedSend[] = []
  readonly closes: SocketCloseTarget[] = []
  readonly accepted: { url: string; member: RealtimeMember }[] = []

  async toTenant(tenantId: string, event: RealtimeEvent): Promise<BroadcastResult> {
    this.sends.push({ to: 'tenant', tenantId, event })
    return { delivered: 0 }
  }

  async toUser(tenantId: string, userId: string, event: RealtimeEvent): Promise<BroadcastResult> {
    this.sends.push({ to: 'user', tenantId, userId, event })
    return { delivered: 0 }
  }

  async toUsers(
    tenantId: string,
    userIds: string[],
    event: RealtimeEvent
  ): Promise<BroadcastResult> {
    this.sends.push({ to: 'users', tenantId, userIds: [...userIds], event })
    return { delivered: 0 }
  }

  async closeSockets(target: SocketCloseTarget): Promise<void> {
    this.closes.push({ ...target })
  }

  async accept(request: Request, member: RealtimeMember): Promise<Response> {
    this.accepted.push({ url: request.url, member: { ...member } })
    return new Response('hub stub', { status: 501 })
  }

  clear(): void {
    this.sends.length = 0
    this.closes.length = 0
    this.accepted.length = 0
  }
}
