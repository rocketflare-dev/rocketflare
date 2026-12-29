/**
 * The realtime member of the platform seam, without a database: what is Cloudflare's alone — the
 * builder with and without the `NOTIFICATIONS_HUB` binding, `closeSockets` as one RPC on the tenant
 * object for every target shape, `accept`'s forwarded request (a fresh one: the identity headers and
 * the upgrade, nothing of the client's) — and `services/realtime.ts` over the neutral
 * `RecordingRealtimeHub`. What every hub promises (who a publish reaches, the frame, the closes,
 * that `accept` admits exactly its member) is the conformance suite's
 * (`platform-realtime-conformance.test.ts`).
 */

import { loadConfig } from '@kit-app/config'
import { withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import type { TraceHandle } from '@rocketflare/kit-core/observability/internal/tracer'
import { EMPTY_PLATFORM, type RealtimeHub } from '@rocketflare/kit-core/platform/types'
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
} from '@rocketflare/kit-core/realtime/internal/realtime'
import { RecordingRealtimeHub } from '@rocketflare/kit-core/testing/internal/realtime-hub'
import { readKitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import { HUB_HEADERS } from '../../src/internal/hub-headers'
import { cloudflarePlatform } from '../../src/platform'
import { cloudflareRealtime, type HubBindings } from '../../src/realtime'
import {
  createTestEnv,
  RecordingDurableObjectNamespace,
  stubs,
} from '../../src/testing/internal/bindings'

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

describe('Cloudflare: the platform builder', () => {
  it('builds the hub over NOTIFICATIONS_HUB, beside every other member', () => {
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.realtime).not.toBeNull()
    // Every member is built by the Cloudflare platform now (each file `platform-<member>.test.ts`
    // pins its own); none is left to `EMPTY_PLATFORM`.
    expect(Object.keys(platform).sort()).toEqual(Object.keys(EMPTY_PLATFORM).sort())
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

describe('Cloudflare: closeSockets is one RPC on the tenant object', () => {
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

describe('Cloudflare: every hub call is a span', () => {
  it('inside the active span, by operation and organisation, never a person or an event', async () => {
    const spans: { name: string; attributes?: unknown; ended?: unknown }[] = []
    const parent = {
      span(params: { name: string; attributes?: unknown }) {
        const span: (typeof spans)[number] = { name: params.name, attributes: params.attributes }
        spans.push(span)
        return {
          setAttributes() {},
          end(result: { error?: unknown }) {
            span.ended = result.error ?? 'ok'
          },
        }
      },
    } as unknown as TraceHandle
    const { hub } = hubWithForwarding()
    const event = realtimeEvent('tenant.changed', 't1')
    await withActiveSpan(parent, async () => {
      await hub.accept(new Request('https://app.example/ws'), member)
      await hub.toTenant('t1', event)
      await hub.toUser('t1', 'u1', event)
      await hub.toUsers('t1', ['u1'], event)
      await hub.closeSockets({ tenantId: 't1' })
    })
    const attributes = { 'rocketflare.tenant_id': 't1' }
    expect(spans).toEqual(
      ['accept', 'toTenant', 'toUser', 'toUsers', 'closeSockets'].map(operation => ({
        name: `realtime.${operation}`,
        attributes,
        ended: 'ok',
      }))
    )
  })

  it('through the app’s own instrumentation where it passes one, failures included', async () => {
    const env = createTestEnv()
    const seen: unknown[] = []
    const hub = cloudflarePlatform(env, loadConfig(env), {
      instrumentHub: async (about, call) => {
        seen.push(about)
        return call()
      },
    }).realtime as RealtimeHub
    await hub.toTenant('t1', realtimeEvent('tenant.changed', 't1'))
    stubs(env).hub.get = () => {
      throw new Error('hub down')
    }
    await expect(hub.closeSockets({ tenantId: 't1' })).rejects.toThrow('hub down')
    expect(seen).toEqual([
      { operation: 'toTenant', tenantId: 't1' },
      { operation: 'closeSockets', tenantId: 't1' },
    ])
  })
})

describe('Cloudflare: the hub ids follow DATA_JURISDICTION', () => {
  it('addresses each tenant object inside the jurisdiction when one is set', async () => {
    const env = createTestEnv({ DATA_JURISDICTION: 'eu' })
    const hub = cloudflarePlatform(env, loadConfig(env)).realtime
    await hub?.toTenant('t1', realtimeEvent('tenant.changed', 't1'))
    await hub?.closeSockets({ tenantId: 't2' })
    expect(stubs(env).hub.reachedIn).toEqual(['eu', 'eu'])
    expect(stubs(env).hub.broadcasts.map(b => b.tenantId)).toEqual(['t1', 't2'])
  })

  it('falls back to the namespace itself only in development, where workerd has no jurisdictions', async () => {
    const workerdLike = () => {
      const namespace = new RecordingDurableObjectNamespace()
      namespace.jurisdiction = () => {
        throw new Error('Jurisdiction restrictions are not implemented in workerd.')
      }
      return { NOTIFICATIONS_HUB: namespace } as unknown as HubBindings
    }
    const local = workerdLike()
    const hub = cloudflareRealtime(local, { APP_ENV: 'development', DATA_JURISDICTION: 'eu' })
    await hub?.closeSockets({ tenantId: 't1' })
    expect(
      (local.NOTIFICATIONS_HUB as unknown as RecordingDurableObjectNamespace).reachedIn
    ).toEqual([undefined])
    expect(() =>
      cloudflareRealtime(workerdLike(), { APP_ENV: 'production', DATA_JURISDICTION: 'eu' })
    ).toThrow(/not implemented in workerd/)
  })

  it('addresses the namespace itself with none', async () => {
    const env = createTestEnv()
    await cloudflarePlatform(env, loadConfig(env)).realtime?.closeSockets({ tenantId: 't1' })
    expect(stubs(env).hub.reachedIn).toEqual([undefined])
  })
})

describe('Cloudflare: accept', () => {
  it("forwards a fresh upgrade to the member's tenant object: the member's identity, nothing else", async () => {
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

describe('Cloudflare: the platform builder outside the Workers runtime', () => {
  // Under vitest `cloudflare:workers` is aliased, so only the import graph shows the leak: the
  // plugin API and the scripts (`pnpm seed`) reach `cloudflarePlatform` under plain Node, which
  // cannot load that module. Only `worker.ts` may load the hub class itself.
  it('names the hub class as a type only', () => {
    for (const file of [
      'kit-platform-cloudflare/realtime',
      'kit-platform-cloudflare/platform',
      'kit-platform-cloudflare/internal/hub-headers',
      'kit-platform-cloudflare/jobs',
      'kit-platform-cloudflare/queue',
      'kit-platform-cloudflare/internal/rate-limits',
    ]) {
      const source = readKitFile(file)
      const valueImports = source.match(/^import (?!type )[^\n]*from '[^']*notifications-hub'/gm)
      expect(valueImports, file).toBeNull()
      expect(source, file).not.toMatch(/from 'cloudflare:workers'/)
    }
  })
})
