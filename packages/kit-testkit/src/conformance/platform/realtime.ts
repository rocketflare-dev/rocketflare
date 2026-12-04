/**
 * The CONFORMANCE suite for the realtime capability (`Platform.realtime`, a `RealtimeHub`): one
 * body, run against every implementation a runtime hands in (`RealtimeImplementation`) — the
 * Cloudflare one (the kit's hub over a namespace hosting its Durable Object class) over its fakes,
 * the in-memory hub the test kit hands tests, and any other runtime's. It imports no runtime and no
 * app: the members and events are its own.
 *
 * The contract, each rule one sentence, read from the interface and from what its callers rely
 * on: the nudges (`packages/kit-core/src/realtime/internal/realtime.ts`: `nudge`, `nudgeUser`, `nudgeUsers`, the socket closes on
 * a removal, a sign-out, a block, a suspension), `/ws` (`accept`) and the browser's client
 * (`packages/kit-ui/src/streams/internal/websocketClient.ts`, which parses each text frame as one event and refetches). PROMISED
 * rules are asserted below (their ids head the tests); the rest are stated so nobody adds them, or
 * are a runtime's detail, tested where that runtime is.
 *
 * - H1 PROMISED: `toTenant` reaches every open connection admitted for that tenant, once each, and
 *   none of another tenant's; it answers `{ delivered }`, how many it reached.
 * - H2 PROMISED: `toUser` reaches every open connection of that person in that tenant (each
 *   session's), and nobody else's — the same person's in another tenant included.
 * - H3 PROMISED: `toUsers` reaches each listed person's connections once, an id listed twice
 *   counted once; `delivered` counts connections; an empty list reaches nobody and answers 0.
 * - H4 PROMISED: a publish nobody listens to (a tenant never connected, a person with no
 *   connection) resolves `{ delivered: 0 }`; a publish never rejects for want of a listener.
 * - H5 PROMISED: what one publish puts on a connection is ONE text frame, the event's JSON: it
 *   parses back deep-equal to the event (the client reads each frame as one `RealtimeEvent`).
 * - H6 PROMISED: `accept` admits exactly the member it is handed: nothing in the request — a
 *   cookie, identity headers naming another tenant, person or session — changes whom the
 *   connection belongs to.
 * - H7 PROMISED: `closeSockets` ends, with code 4001, every connection in the tenant
 *   (`{ tenantId }`), that person's there (`+ userId`), or that session's only (`+ sessionId`,
 *   which wins over `userId`; the same person's other session stays open), and nothing in another
 *   tenant. A closed connection receives no later publish and is not counted.
 * - H8 PROMISED: a connection its client closed receives nothing more and is not counted.
 * - H9 PROMISED: one publish reaches every one of 200 connections in a tenant.
 * - NOT PROMISED: delivery beyond best effort — nothing is queued for a connection admitted after
 *   the publish (a client that reconnects refetches: the database is the truth), nothing is
 *   retried; the order of two publishes as one connection sees them; a cap on connections; what
 *   happens to the others when one connection's send fails (Cloudflare closes that one with 1011
 *   and does not count it); `accept`'s response beyond being a `Response` (Cloudflare answers 101
 *   with the socket, which Node cannot build).
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-realtime.test.ts`,
 * `packages/kit-platform-cloudflare/tests/api/notifications-hub.test.ts`): one hub object per tenant (`idFromName(tenantId)`), sends and closes by RPC, the
 * identity headers private to the folder, the `ping` → `pong` auto-response, a 400 for anything but
 * an upgrade, `null` without the `NOTIFICATIONS_HUB` binding.
 */
import type { RealtimeEvent } from '@rocketflare/kit-contracts/registry/realtime'
import type { RealtimeHub, RealtimeMember } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** One admitted connection, as its client sees it. */
export interface RealtimeClient {
  /** The text frames received, in arrival order. */
  frames(): readonly string[]
  /** The code the hub closed the connection with; `null` while it is open. */
  closeCode(): number | null
  /** The client goes away. */
  close(): void
}

/** A fresh hub with no connections, and the probe the interface hides. */
export interface RealtimeInstance {
  readonly hub: RealtimeHub
  /** The connection `hub.accept` admitted when it answered `response`. */
  clientOf(response: Response): RealtimeClient
}

/** What a runtime hands the realtime suite. */
export interface RealtimeImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  create(): RealtimeInstance
}

const REVOKED = 4001

let counter = 0
/** An event of the kit's closed set, unique per call. */
function event(type: RealtimeEvent['type'] = 'entity.changed', tenantId = 't1'): RealtimeEvent {
  counter++
  return {
    type,
    tenantId,
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, counter)).toISOString(),
    payload: { entity: 'probe:thing', id: `e${counter}` },
  }
}

const member = (tenantId: string, userId: string, sessionId = `${userId}-s1`): RealtimeMember => ({
  tenantId,
  userId,
  sessionId,
})

const parsed = (client: RealtimeClient) => client.frames().map(frame => JSON.parse(frame))

export const describeRealtime = conformance(
  'platform:realtime',
  (implementation: RealtimeImplementation) => `realtime: ${implementation.name}`,
  implementation => {
    /** A hub and a `connect` that goes through `accept`, as `/ws` does. */
    function create() {
      const { hub, clientOf } = implementation.create()
      const connect = async (who: RealtimeMember, request?: Request) =>
        clientOf(await hub.accept(request ?? new Request('https://app.example/ws'), who))
      return { hub, connect }
    }

    it('H1 reaches every connection in the tenant once, none in another, and counts them', async () => {
      const { hub, connect } = create()
      const a = await connect(member('t1', 'u1'))
      const b = await connect(member('t1', 'u2'))
      const a2 = await connect(member('t1', 'u1', 'u1-s2'))
      const other = await connect(member('t2', 'u1'))
      const sent = event()
      expect(await hub.toTenant('t1', sent)).toEqual({ delivered: 3 })
      for (const client of [a, b, a2]) expect(parsed(client)).toEqual([sent])
      expect(other.frames()).toEqual([])
    })

    it('H2 reaches one person’s connections in the tenant, nobody else’s', async () => {
      const { hub, connect } = create()
      const mine = await connect(member('t1', 'u1'))
      const mine2 = await connect(member('t1', 'u1', 'u1-s2'))
      const theirs = await connect(member('t1', 'u2'))
      const elsewhere = await connect(member('t2', 'u1'))
      const sent = event()
      expect(await hub.toUser('t1', 'u1', sent)).toEqual({ delivered: 2 })
      expect(parsed(mine)).toEqual([sent])
      expect(parsed(mine2)).toEqual([sent])
      expect(theirs.frames()).toEqual([])
      expect(elsewhere.frames()).toEqual([])
    })

    it('H3 reaches each listed person once, counting connections; an empty list nobody', async () => {
      const { hub, connect } = create()
      const one = await connect(member('t1', 'u1'))
      const one2 = await connect(member('t1', 'u1', 'u1-s2'))
      const two = await connect(member('t1', 'u2'))
      const three = await connect(member('t1', 'u3'))
      const elsewhere = await connect(member('t2', 'u2'))
      const sent = event()
      expect(await hub.toUsers('t1', ['u1', 'u2', 'u1'], sent)).toEqual({ delivered: 3 })
      for (const client of [one, one2, two]) expect(parsed(client)).toEqual([sent])
      expect(three.frames()).toEqual([])
      expect(elsewhere.frames()).toEqual([])
      expect(await hub.toUsers('t1', [], event())).toEqual({ delivered: 0 })
      expect(one.frames()).toHaveLength(1)
    })

    it('H4 answers 0 for a publish nobody listens to', async () => {
      const { hub, connect } = create()
      expect(await hub.toTenant('never-connected', event())).toEqual({ delivered: 0 })
      expect(await hub.toUser('never-connected', 'u1', event())).toEqual({ delivered: 0 })
      await connect(member('t1', 'u1'))
      expect(await hub.toUser('t1', 'nobody', event())).toEqual({ delivered: 0 })
      expect(await hub.toUsers('t1', ['nobody'], event())).toEqual({ delivered: 0 })
    })

    it('H5 puts one publish on a connection as one frame, the event’s JSON', async () => {
      const { hub, connect } = create()
      const client = await connect(member('t1', 'u1'))
      const sent = { ...event('member.changed'), payload: { id: 'm1', nested: { list: [1, 'é'] } } }
      await hub.toTenant('t1', sent)
      expect(client.frames()).toHaveLength(1)
      expect(typeof client.frames()[0]).toBe('string')
      expect(JSON.parse(client.frames()[0] as string)).toEqual(sent)
    })

    it('H6 admits exactly the member handed in, whatever the request says', async () => {
      const { hub, connect } = create()
      const forged = new Request('https://app.example/ws?tenantId=t2', {
        headers: {
          Upgrade: 'websocket',
          Cookie: '__Host-session=someone-else',
          'X-Tenant-Id': 't2',
          'X-User-Id': 'u9',
          'X-Session-Id': 'u9-s1',
        },
      })
      const client = await connect(member('t1', 'u1'), forged)
      expect(await hub.toTenant('t2', event('tenant.changed', 't2'))).toEqual({ delivered: 0 })
      expect(await hub.toUser('t1', 'u9', event())).toEqual({ delivered: 0 })
      await hub.closeSockets({ tenantId: 't1', sessionId: 'u9-s1' })
      expect(client.closeCode()).toBeNull()
      const sent = event()
      expect(await hub.toUser('t1', 'u1', sent)).toEqual({ delivered: 1 })
      expect(parsed(client)).toEqual([sent])
    })

    it('H7 closes a whole tenant’s connections with 4001, and none elsewhere', async () => {
      const { hub, connect } = create()
      const a = await connect(member('t1', 'u1'))
      const b = await connect(member('t1', 'u2'))
      const other = await connect(member('t2', 'u1'))
      await hub.closeSockets({ tenantId: 't1' })
      expect([a.closeCode(), b.closeCode(), other.closeCode()]).toEqual([REVOKED, REVOKED, null])
      expect(await hub.toTenant('t1', event())).toEqual({ delivered: 0 })
      expect(a.frames()).toEqual([])
      expect(await hub.toTenant('t2', event('tenant.changed', 't2'))).toEqual({ delivered: 1 })
    })

    it('H7 closes one person’s connections in the tenant', async () => {
      const { hub, connect } = create()
      const mine = await connect(member('t1', 'u1'))
      const mine2 = await connect(member('t1', 'u1', 'u1-s2'))
      const theirs = await connect(member('t1', 'u2'))
      const elsewhere = await connect(member('t2', 'u1'))
      await hub.closeSockets({ tenantId: 't1', userId: 'u1' })
      expect([mine, mine2, theirs, elsewhere].map(c => c.closeCode())).toEqual([
        REVOKED,
        REVOKED,
        null,
        null,
      ])
      expect(await hub.toTenant('t1', event())).toEqual({ delivered: 1 })
    })

    it('H7 closes one session only; the session wins over the person', async () => {
      const { hub, connect } = create()
      const signedOut = await connect(member('t1', 'u1', 'u1-s1'))
      const stillIn = await connect(member('t1', 'u1', 'u1-s2'))
      await hub.closeSockets({ tenantId: 't1', sessionId: 'u1-s1' })
      expect([signedOut.closeCode(), stillIn.closeCode()]).toEqual([REVOKED, null])
      await hub.closeSockets({ tenantId: 't1', userId: 'u1', sessionId: 'u1-s3' })
      expect(stillIn.closeCode()).toBeNull()
      expect(await hub.toUser('t1', 'u1', event())).toEqual({ delivered: 1 })
      expect(signedOut.frames()).toEqual([])
    })

    it('H8 reaches nothing on a connection its client closed, and does not count it', async () => {
      const { hub, connect } = create()
      const gone = await connect(member('t1', 'u1'))
      const here = await connect(member('t1', 'u2'))
      gone.close()
      expect(await hub.toTenant('t1', event())).toEqual({ delivered: 1 })
      expect(gone.frames()).toEqual([])
      expect(here.frames()).toHaveLength(1)
    })

    it('H9 reaches every one of 200 connections in a tenant', async () => {
      const { hub, connect } = create()
      const clients = []
      for (let i = 0; i < 200; i++) clients.push(await connect(member('t1', `u${i}`)))
      expect(await hub.toTenant('t1', event())).toEqual({ delivered: 200 })
      expect(clients.every(client => client.frames().length === 1)).toBe(true)
    })
  }
)
