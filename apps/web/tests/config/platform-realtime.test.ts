/**
 * The realtime member of the platform seam, without a database: the Cloudflare builder with and
 * without the `NOTIFICATIONS_HUB` binding, `closeSockets` for every target shape, `accept`'s
 * forwarded request (the identity the route resolved, and nothing of the client's), and
 * `services/realtime.ts` over the neutral `RecordingRealtimeHub` — no Durable Object fake needed.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  closeSessionSockets,
  closeTenantSockets,
  closeUserSockets,
  collectingRealtime,
  nudge,
  nudgeUser,
  nudgeUsers,
  type Realtime,
  realtimeEvent,
} from '@/api/services/realtime'
import { loadConfig } from '@/config'
import { HUB_HEADERS } from '@/platform/cloudflare/notifications-hub'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import { EMPTY_PLATFORM, type RealtimeHub } from '@/platform/types'
import { createTestEnv, stubs } from '../mocks/bindings'
import { RecordingRealtimeHub } from '../mocks/realtime-hub'

const member = { tenantId: 't1', userId: 'u1', sessionId: 's1' }

/** A hub over the namespace stub, capturing what `accept` forwards to the tenant's object. */
function hubWithForwarding() {
  const env = createTestEnv()
  const namespace = stubs(env).hub
  const forwarded: { tenant: string; request: Request }[] = []
  const realGet = namespace.get.bind(namespace)
  namespace.get = ((id: { name: string }) => {
    const stub = realGet(id)
    return new Proxy(stub, {
      get: (target, prop: string) =>
        prop === 'fetch'
          ? async (request: Request) => {
              forwarded.push({ tenant: id.name, request })
              return new Response(null, { status: 204 })
            }
          : target[prop],
    })
  }) as typeof namespace.get
  const hub = cloudflarePlatform(env, loadConfig(env)).realtime as RealtimeHub
  return { env, hub, forwarded }
}

describe('cloudflarePlatform', () => {
  it('builds the hub over NOTIFICATIONS_HUB and leaves every unmoved member empty', () => {
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.realtime).not.toBeNull()
    // `jobs` (`platform-jobs.test.ts`), `rateLimiter` and `locks` (`platform-rate-limits.test.ts`),
    // `storage` and `bucket()` (`platform-storage.test.ts`), `ai` and `converter`
    // (`platform-ai.test.ts`) are filled too.
    const {
      realtime: _realtime,
      jobs: _jobs,
      rateLimiter: _rl,
      locks: _locks,
      ai: _ai,
      converter: _converter,
      storage: _storage,
      bucket: _bucket,
      ...rest
    } = platform
    const {
      realtime: _empty,
      jobs: _emptyJobs,
      rateLimiter: _emptyRl,
      locks: _emptyLocks,
      ai: _emptyAi,
      converter: _emptyConverter,
      storage: _emptyStorage,
      bucket: _emptyBucket,
      ...empty
    } = EMPTY_PLATFORM
    expect(rest).toEqual(empty)
  })

  it('has no hub without the binding, and nudging through it is a no-op that never throws', () => {
    const env = createTestEnv({ NOTIFICATIONS_HUB: undefined })
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.realtime).toBeNull()
    const deferred: unknown[] = []
    const rt: Realtime = { defer: fn => void deferred.push(fn), hub: platform.realtime }
    expect(() => {
      nudge(rt, realtimeEvent('tenant.changed', 't1'))
      closeUserSockets(rt, ['t1'], 'u1')
      closeTenantSockets(rt, 't1')
    }).not.toThrow()
    expect(deferred).toEqual([])
  })
})

describe('the Cloudflare hub: closeSockets', () => {
  it.each([
    [{ tenantId: 't1' }, ['closeAll']],
    [{ tenantId: 't1', userId: 'u1' }, ['closeUser', 'u1']],
    [{ tenantId: 't1', sessionId: 's1' }, ['closeSession', 's1']],
    // A session belongs to one person: the session is the narrower filter.
    [{ tenantId: 't1', userId: 'u1', sessionId: 's1' }, ['closeSession', 's1']],
  ])('%o calls %o on the tenant object', async (target, call) => {
    const env = createTestEnv()
    await cloudflarePlatform(env, loadConfig(env)).realtime?.closeSockets(target)
    expect(stubs(env).hub.broadcasts).toEqual([{ tenantId: 't1', args: call }])
  })
})

describe('the Cloudflare hub: accept', () => {
  it("forwards the upgrade to the member's tenant object with exactly the member's identity", async () => {
    const { hub, forwarded } = hubWithForwarding()
    const res = await hub.accept(new Request('https://app.example/ws?tenantId=t1'), member)
    expect(res.status).toBe(204)
    expect(forwarded).toHaveLength(1)
    const [{ tenant, request }] = forwarded
    expect(tenant).toBe('t1')
    expect(request.url).toBe('https://app.example/ws?tenantId=t1')
    expect([...request.headers.keys()].sort()).toEqual(
      ['upgrade', ...Object.values(HUB_HEADERS).map(h => h.toLowerCase())].sort()
    )
    expect(request.headers.get('Upgrade')).toBe('websocket')
    expect(request.headers.get(HUB_HEADERS.tenantId)).toBe('t1')
    expect(request.headers.get(HUB_HEADERS.userId)).toBe('u1')
    expect(request.headers.get(HUB_HEADERS.sessionId)).toBe('s1')
  })

  it("never lets the client's own headers through, identity headers of the same name included", async () => {
    const { hub, forwarded } = hubWithForwarding()
    const forged = new Request('https://app.example/ws', {
      headers: {
        Upgrade: 'websocket',
        Cookie: '__Host-session=secret',
        [HUB_HEADERS.tenantId]: 'other-tenant',
        [HUB_HEADERS.userId]: 'someone-else',
        [HUB_HEADERS.sessionId]: 'their-session',
      },
    })
    await hub.accept(forged, member)
    const [{ tenant, request }] = forwarded
    expect(tenant).toBe('t1')
    expect(request.headers.get(HUB_HEADERS.tenantId)).toBe('t1')
    expect(request.headers.get(HUB_HEADERS.userId)).toBe('u1')
    expect(request.headers.get(HUB_HEADERS.sessionId)).toBe('s1')
    expect(request.headers.get('Cookie')).toBeNull()
  })
})

describe('services/realtime over a neutral hub', () => {
  const event = realtimeEvent('member.changed', 't1', { id: 'm1' })

  it('nudges reach the hub only when the deferred work runs', async () => {
    const hub = new RecordingRealtimeHub()
    const rt = collectingRealtime(hub)
    nudge(rt, event)
    nudgeUser(rt, 'u1', event)
    nudgeUsers(rt, ['u1', 'u2'], event)
    nudgeUsers(rt, [], event)
    await rt.flush()
    expect(hub.sends).toEqual([
      { to: 'tenant', tenantId: 't1', event },
      { to: 'user', tenantId: 't1', userId: 'u1', event },
      { to: 'users', tenantId: 't1', userIds: ['u1', 'u2'], event },
    ])
  })

  it('closes by person in every listed tenant, by session, and the whole tenant', async () => {
    const hub = new RecordingRealtimeHub()
    const rt = collectingRealtime(hub)
    closeUserSockets(rt, ['t1', 't2'], 'u1')
    closeUserSockets(rt, 't3', 'u1')
    closeSessionSockets(rt, ['t1'], 's1')
    closeTenantSockets(rt, 't4')
    await rt.flush()
    expect(hub.closes).toEqual([
      { tenantId: 't1', userId: 'u1' },
      { tenantId: 't2', userId: 'u1' },
      { tenantId: 't3', userId: 'u1' },
      { tenantId: 't1', sessionId: 's1' },
      { tenantId: 't4' },
    ])
  })

  it('a null hub defers nothing', () => {
    let deferred = 0
    const rt: Realtime = { defer: () => void deferred++, hub: null }
    nudge(rt, event)
    nudgeUser(rt, 'u1', event)
    nudgeUsers(rt, ['u1'], event)
    closeUserSockets(rt, ['t1'], 'u1')
    closeSessionSockets(rt, ['t1'], 's1')
    closeTenantSockets(rt, 't1')
    expect(deferred).toBe(0)
    nudge(undefined, event)
  })
})

describe('the platform builder outside the Workers runtime', () => {
  // Under vitest `cloudflare:workers` is aliased, so only the import graph shows the leak: the
  // plugin API and the scripts (`pnpm seed`) reach `cloudflarePlatform` under plain Node, which
  // cannot load that module. Only `worker.ts` may load the hub class itself.
  it('names the hub class as a type only', () => {
    for (const file of [
      'realtime.ts',
      'platform.ts',
      'hub-headers.ts',
      'jobs.ts',
      'queue.ts',
      'rate-limits.ts',
    ]) {
      const source = readFileSync(
        fileURLToPath(new URL(`../../src/platform/cloudflare/${file}`, import.meta.url)),
        'utf8'
      )
      const valueImports = source.match(/^import (?!type )[^\n]*from '[^']*notifications-hub'/gm)
      expect(valueImports, file).toBeNull()
      expect(source, file).not.toMatch(/from 'cloudflare:workers'/)
    }
  })
})
