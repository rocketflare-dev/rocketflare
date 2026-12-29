/**
 * The rate-limit and lock members of the platform seam, without a database. The rules every
 * implementation keeps (the window, its boundary, `retryAfterSeconds`, a lock's single holder,
 * release and expiry) are the conformance suite's (`@testkit/conformance/platform/limits`, run
 * on Cloudflare and on the fakes by `platform-limits-conformance.test.ts`); this file holds:
 *
 * - Cloudflare: the builder (and the app's `kit.platform`) yields a limiter and a lock store
 *   whenever `RATE_LIMIT_KV` is bound — the deployed case — and neither without it (local dev);
 *   what the KV implementation stores, byte for byte (the hit list, the TTLs, the `op_lock:`
 *   keys); and that it is not atomic, which the in-memory fakes reproduce;
 * - the POLICY in `middleware/rate-limit.ts` and `testAiConfigAs` over the neutral in-memory
 *   fakes: the 429 body and `Retry-After`, the 409 while a lock is held, the release when the work
 *   throws, and "nothing bound = nothing limited";
 *
 * The guard that the neutral files name no KV type reads across the kit's tree:
 * `apps/web/tests/kit-only/platform/platform-rate-limits-neutral.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { AI_CONFIG_TEST_RATE_LIMIT, testAiConfigAs } from '@rocketflare/kit-ai/models/configs'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { platformMiddleware } from '@rocketflare/kit-core/http/middleware/platform'
import {
  enforceRateLimit,
  operationLock,
  RATE_LIMITS_PER_MINUTE,
  rateLimit,
} from '@rocketflare/kit-core/http/middleware/rate-limit'
import { createRouter } from '@rocketflare/kit-core/http/router'
import {
  RECIPIENT_MAIL_MAX,
  RECIPIENT_MAIL_WINDOW_SECONDS,
  recipientMailAllowed,
} from '@rocketflare/kit-core/identity/sign-in/magic-link-sign-in'
import { EMPTY_PLATFORM, type Locks, type RateLimiter } from '@rocketflare/kit-core/platform/types'
import { MemoryLocks, MemoryRateLimiter } from '@rocketflare/kit-core/testing/internal/limits'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { kvLocks, kvRateLimiter, rateLimitBindingName } from '../../src/internal/rate-limits'
import { cloudflarePlatform } from '../../src/platform'
import {
  createTestEnv,
  MemoryKV,
  MemoryRateLimitBinding,
  stubs,
} from '../../src/testing/internal/bindings'

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0)

describe('Cloudflare: the platform builder', () => {
  it('yields a limiter and a lock store whenever RATE_LIMIT_KV is bound', () => {
    const env = createTestEnv()
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      kit.platform(env, loadConfig(env)),
    ]) {
      expect(platform.rateLimiter).not.toBeNull()
      expect(platform.locks).not.toBeNull()
    }
  })

  it('yields neither without the binding: nothing is limited, a locked operation just runs', () => {
    const env = createTestEnv({ RATE_LIMIT_KV: undefined })
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.rateLimiter).toBeNull()
    expect(platform.locks).toBeNull()
  })

  it('reads and writes the env’s own namespace', async () => {
    const kv = new MemoryKV()
    const env = createTestEnv({ RATE_LIMIT_KV: kv as unknown as KVNamespace })
    const platform = cloudflarePlatform(env, loadConfig(env))
    await platform.rateLimiter?.check('rl:x:1', { max: 1, windowSeconds: 60 })
    await platform.locks?.acquire('tenant:delete:t1', 600)
    expect([...kv.store.keys()].sort()).toEqual(['op_lock:tenant:delete:t1', 'rl:x:1'])
  })
})

describe('Cloudflare: the KV rate limiter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => vi.useRealTimers())

  it('stores each allowed hit’s time under the key, and a refusal writes nothing', async () => {
    const kv = new MemoryKV()
    const limiter = kvRateLimiter(kv)
    const options = { max: 3, windowSeconds: 60 }
    for (let i = 0; i < 3; i++) await limiter.check('rl:t:a', options)
    const stored = await kv.get('rl:t:a', 'json')
    expect(stored).toEqual([T0, T0, T0])
    expect((await limiter.check('rl:t:a', options)).allowed).toBe(false)
    expect(await kv.get('rl:t:a', 'json')).toEqual(stored)
  })

  it('stores under the caller’s key verbatim, with a TTL of the window but never under 60 s', async () => {
    const kv = new MemoryKV()
    const put = vi.spyOn(kv, 'put')
    const limiter = kvRateLimiter(kv)
    await limiter.check('rl:auth:203.0.113.7', { max: 5, windowSeconds: 10 })
    await limiter.check('rl:auth-email:abc', { max: 5, windowSeconds: 900 })
    expect(put.mock.calls).toEqual([
      ['rl:auth:203.0.113.7', JSON.stringify([T0]), { expirationTtl: 60 }],
      ['rl:auth-email:abc', JSON.stringify([T0]), { expirationTtl: 900 }],
    ])
  })

  it('ignores a stored value that is not a list of times', async () => {
    const kv = new MemoryKV()
    await kv.put('k', JSON.stringify(['x', null, T0 - 120_000]))
    expect(await kvRateLimiter(kv).check('k', { max: 1, windowSeconds: 60 })).toMatchObject({
      allowed: true,
      remaining: 0,
    })
  })

  it('lets an allowed check through when KV will not count it, unless the caller asked otherwise', async () => {
    const kv = new MemoryKV()
    vi.spyOn(kv, 'put').mockRejectedValue(new Error('429 Too Many Requests'))
    const options = { max: 5, windowSeconds: 60 }
    expect((await kvRateLimiter(kv).check('k', options)).allowed).toBe(true)
    await expect(
      kvRateLimiter(kv).check('k', { ...options, onStoreError: 'throw' })
    ).rejects.toThrow('429')
    // A mailbox's budget is somebody else's inbox: a burst of mail stays refused.
    await expect(recipientMailAllowed(kvRateLimiter(kv), 'ann@example.test')).rejects.toThrow('429')
  })

  it('throws when it cannot read the count', async () => {
    const kv = new MemoryKV()
    vi.spyOn(kv, 'get').mockRejectedValue(new Error('down'))
    await expect(kvRateLimiter(kv).check('k', { max: 5, windowSeconds: 60 })).rejects.toThrow(
      'down'
    )
  })

  it('is not atomic: two checks racing for the last slot are both allowed', async () => {
    const limiter = kvRateLimiter(new MemoryKV())
    const options = { max: 1, windowSeconds: 60 }
    const both = await Promise.all([limiter.check('k', options), limiter.check('k', options)])
    expect(both.map(d => d.allowed)).toEqual([true, true])
  })
})

describe('Cloudflare: the rate limiting bindings', () => {
  const limiterWith = (bound: Record<string, unknown>) => {
    const env = createTestEnv(bound)
    const config = loadConfig(env)
    const { rateLimiter } = cloudflarePlatform(env, config)
    return { rateLimiter: rateLimiter as RateLimiter, kv: stubs(env).kv, url: config.APP_URL }
  }

  it('counts a limit that has a binding there, under a key of this app’s own, and never in KV', async () => {
    const bound = new MemoryRateLimitBinding(10)
    const { rateLimiter, kv, url } = limiterWith({ RATE_LIMIT_10_PER_MINUTE: bound })
    const options = { max: 10, windowSeconds: 60 }
    for (let i = 0; i < 10; i++)
      expect((await rateLimiter.check('rl:auth:203.0.113.7', options)).allowed).toBe(true)
    expect(await rateLimiter.check('rl:auth:203.0.113.7', options)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    })
    expect(new Set(bound.keys)).toEqual(new Set([`${url} rl:auth:203.0.113.7`]))
    expect(kv.store.size).toBe(0)
  })

  it('counts every other limit and window in KV', async () => {
    const bound = new MemoryRateLimitBinding(10)
    const { rateLimiter, kv } = limiterWith({ RATE_LIMIT_10_PER_MINUTE: bound })
    await rateLimiter.check('a', { max: 11, windowSeconds: 60 })
    await rateLimiter.check('b', { max: 10, windowSeconds: 900 })
    await rateLimiter.check('c', { max: 10, windowSeconds: 10 })
    expect(bound.keys).toEqual([])
    expect([...kv.store.keys()].sort()).toEqual(['a', 'b', 'c'])
  })

  it('takes a binding of the app’s own by its name, for 10 seconds too', async () => {
    const bound = new MemoryRateLimitBinding(5, 10)
    const { rateLimiter, kv } = limiterWith({ RATE_LIMIT_5_PER_10_SECONDS: bound })
    await rateLimiter.check('a', { max: 5, windowSeconds: 10 })
    expect(bound.keys).toHaveLength(1)
    expect(kv.store.size).toBe(0)
  })

  it('falls back to KV when the binding throws', async () => {
    const limit = async () => {
      throw new Error('unavailable')
    }
    const { rateLimiter, kv } = limiterWith({ RATE_LIMIT_10_PER_MINUTE: { limit } })
    expect((await rateLimiter.check('a', { max: 10, windowSeconds: 60 })).allowed).toBe(true)
    expect([...kv.store.keys()]).toEqual(['a'])
  })

  it('names one for every standard limit', () => {
    expect(
      Object.values(RATE_LIMITS_PER_MINUTE).map(max =>
        rateLimitBindingName({ max, windowSeconds: 60 })
      )
    ).toEqual([10, 30, 60, 120, 300, 600, 3000].map(max => `RATE_LIMIT_${max}_PER_MINUTE`))
  })
})

describe('Cloudflare: the KV lock store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => vi.useRealTimers())

  it('stores op_lock:<key> holding { startedAt } for max(60, ttl)', async () => {
    const kv = new MemoryKV()
    const put = vi.spyOn(kv, 'put')
    const locks = kvLocks(kv)
    await locks.acquire('tenant:delete:t1', 600)
    await locks.acquire('tenant:create:u1', 5)
    expect(put.mock.calls).toEqual([
      ['op_lock:tenant:delete:t1', JSON.stringify({ startedAt: T0 }), { expirationTtl: 600 }],
      ['op_lock:tenant:create:u1', JSON.stringify({ startedAt: T0 }), { expirationTtl: 60 }],
    ])
  })

  it('holds a TTL under 60 s for 60 s, KV’s minimum', async () => {
    const locks = kvLocks(new MemoryKV())
    await locks.acquire('k', 5)
    vi.setSystemTime(T0 + 59_999)
    expect(await locks.acquire('k', 5)).toBe(false)
  })

  it('releases by deleting the key', async () => {
    const kv = new MemoryKV()
    const locks = kvLocks(kv)
    await locks.acquire('k', 600)
    await locks.release('k')
    expect(kv.store.has('op_lock:k')).toBe(false)
  })

  it('is not atomic: two acquires racing for a free key both win', async () => {
    const locks = kvLocks(new MemoryKV())
    expect(await Promise.all([locks.acquire('k', 600), locks.acquire('k', 600)])).toEqual([
      true,
      true,
    ])
  })
})

describe('the in-memory fakes keep the deployed store’s looseness', () => {
  it('two checks racing for the last slot are both allowed', async () => {
    const limiter = new MemoryRateLimiter()
    const options = { max: 1, windowSeconds: 60 }
    const both = await Promise.all([limiter.check('k', options), limiter.check('k', options)])
    expect(both.map(d => d.allowed)).toEqual([true, true])
  })

  it('two acquires racing for a free key both win', async () => {
    const locks = new MemoryLocks()
    expect(await Promise.all([locks.acquire('k', 600), locks.acquire('k', 600)])).toEqual([
      true,
      true,
    ])
  })

  it('a TTL under 60 s holds for 60 s, as deployed', async () => {
    let now = T0
    const locks = new MemoryLocks(() => now)
    await locks.acquire('k', 5)
    now = T0 + 59_999
    expect(await locks.acquire('k', 5)).toBe(false)
    now = T0 + 60_000
    expect(await locks.acquire('k', 5)).toBe(true)
  })
})

/** A bare app wired like `api/index.ts`: the error handler, the platform, then one limited route. */
function limitedApp(rateLimiter: RateLimiter | null) {
  const app = createRouter()
  app.onError(errorHandler)
  app.use(
    '*',
    platformMiddleware(() => ({ ...EMPTY_PLATFORM, rateLimiter }))
  )
  app.use('/limited', rateLimit({ name: 'test', max: 2, windowSeconds: 60 }))
  app.get('/limited', c => c.json({ ok: true }))
  return app
}

const fromIp = (ip: string) => ({ headers: { 'cf-connecting-ip': ip } })

describe('the rate-limit middleware over a neutral limiter', () => {
  it('lets max through per IP, then 429 rate_limited with Retry-After and the envelope', async () => {
    const limiter = new MemoryRateLimiter()
    const app = limitedApp(limiter)
    for (let i = 0; i < 2; i++) {
      expect((await app.request('/limited', fromIp('203.0.113.1'))).status).toBe(200)
    }
    const blocked = await app.request('/limited', fromIp('203.0.113.1'))
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBe('60')
    expect(await blocked.json()).toEqual({
      error: 'Too many requests, please try again later',
      statusCode: 429,
      code: 'rate_limited',
      details: { retryAfterSeconds: 60 },
    })
    expect((await app.request('/limited', fromIp('203.0.113.2'))).status).toBe(200)
    expect(limiter.checks.map(c => c.key)).toEqual([
      'rl:test:203.0.113.1',
      'rl:test:203.0.113.1',
      'rl:test:203.0.113.1',
      'rl:test:203.0.113.2',
    ])
  })

  it('keys on x-forwarded-for’s first address without cf-connecting-ip, else "unknown"', async () => {
    const limiter = new MemoryRateLimiter()
    const app = limitedApp(limiter)
    await app.request('/limited', { headers: { 'x-forwarded-for': '198.51.100.4, 10.0.0.1' } })
    await app.request('/limited')
    expect(limiter.checks.map(c => c.key)).toEqual(['rl:test:198.51.100.4', 'rl:test:unknown'])
  })

  it('limits nothing when the platform has no limiter', async () => {
    const app = limitedApp(null)
    for (let i = 0; i < 5; i++) {
      expect((await app.request('/limited', fromIp('203.0.113.3'))).status).toBe(200)
    }
  })

  it('enforceRateLimit throws the same 429 a service raises, and nothing with no limiter', async () => {
    const limiter = new MemoryRateLimiter()
    await enforceRateLimit(limiter, 'k', { max: 1, windowSeconds: 30 })
    await expect(
      enforceRateLimit(limiter, 'k', { max: 1, windowSeconds: 30 })
    ).rejects.toMatchObject({ statusCode: 429, code: 'rate_limited', retryAfterSeconds: 30 })
    await expect(
      enforceRateLimit(null, 'k', { max: 0, windowSeconds: 30 })
    ).resolves.toBeUndefined()
  })
})

describe('operationLock over a neutral lock store', () => {
  it('acquires with the TTL, runs the work, then releases', async () => {
    const locks = new MemoryLocks()
    expect(await operationLock(locks, 'tenant:delete:t1', async () => 'done')).toBe('done')
    expect(locks.acquired).toEqual([{ key: 'tenant:delete:t1', ttlSeconds: 600 }])
    expect(locks.released).toEqual(['tenant:delete:t1'])
    expect(locks.held.size).toBe(0)
  })

  it('refuses with 409 operation_in_progress while the lock is held, and never runs the work', async () => {
    const locks = new MemoryLocks()
    locks.holdLock('tenant:delete:t1')
    const work = vi.fn(async () => 'never')
    await expect(operationLock(locks, 'tenant:delete:t1', work)).rejects.toMatchObject({
      statusCode: 409,
      code: 'operation_in_progress',
    })
    expect(work).not.toHaveBeenCalled()
    expect(locks.released).toEqual([])
    expect(locks.held.has('tenant:delete:t1')).toBe(true)
  })

  it('releases the lock when the work throws, and rethrows', async () => {
    const locks = new MemoryLocks()
    await expect(
      operationLock(locks, 'k', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(locks.released).toEqual(['k'])
    expect(locks.held.size).toBe(0)
  })

  it('answers the work’s own result when the release itself fails', async () => {
    const failing: Locks = {
      acquire: async () => true,
      release: async () => {
        throw new Error('store down')
      },
    }
    expect(await operationLock(failing, 'k', async () => 'kept', 30)).toBe('kept')
  })

  it('just runs the work when there is no lock store', async () => {
    expect(await operationLock(null, 'k', async () => 'ran')).toBe('ran')
  })
})

describe('the AI connection test’s limit lives in the service', () => {
  // Nothing past the limit and the CASL assertion is reached here, so no database is needed.
  const deps = (rateLimiter: RateLimiter | null) => ({
    db: undefined as never,
    cfg: undefined as never,
    platform: { ai: null },
    tenantId: 't1',
    auth: { ability: { can: () => false, cannot: () => true } as never, user: { id: 'u1' } },
    rateLimiter,
    clientIp: '203.0.113.9',
  })

  it('counts every call against rl:ai-test:<ip>, 10 a minute, BEFORE the 403', async () => {
    const limiter = new MemoryRateLimiter()
    for (let i = 0; i < AI_CONFIG_TEST_RATE_LIMIT.max; i++) {
      await expect(testAiConfigAs(deps(limiter), { configId: 'x' })).rejects.toMatchObject({
        statusCode: 403,
      })
    }
    await expect(testAiConfigAs(deps(limiter), { configId: 'x' })).rejects.toMatchObject({
      statusCode: 429,
      code: 'rate_limited',
    })
    expect(new Set(limiter.checks.map(c => JSON.stringify(c)))).toEqual(
      new Set([JSON.stringify({ key: 'rl:ai-test:203.0.113.9', max: 10, windowSeconds: 60 })])
    )
  })

  it('with no limiter, goes straight to the CASL assertion', async () => {
    await expect(testAiConfigAs(deps(null), { configId: 'x' })).rejects.toMatchObject({
      statusCode: 403,
    })
  })
})

describe('the per-recipient sign-in mail budget over a neutral limiter', () => {
  it('allows RECIPIENT_MAIL_MAX per mailbox per window, keyed by a hash, never the address', async () => {
    const limiter = new MemoryRateLimiter()
    const allowed: boolean[] = []
    for (let i = 0; i <= RECIPIENT_MAIL_MAX; i++) {
      allowed.push(await recipientMailAllowed(limiter, `Person+${i}@Example.test`))
    }
    expect(allowed).toEqual([...Array(RECIPIENT_MAIL_MAX).fill(true), false])
    const [first] = limiter.checks
    expect(first).toMatchObject({
      max: RECIPIENT_MAIL_MAX,
      windowSeconds: RECIPIENT_MAIL_WINDOW_SECONDS,
    })
    expect(first?.key).toMatch(/^rl:auth-email:[0-9a-f]{64}$/)
    expect(first?.key).not.toContain('example')
    expect(new Set(limiter.checks.map(c => c.key)).size).toBe(1)
  })

  it('has no budget when there is no limiter, as without the binding before', async () => {
    for (let i = 0; i < RECIPIENT_MAIL_MAX + 3; i++) {
      expect(await recipientMailAllowed(null, 'someone@example.test')).toBe(true)
    }
  })
})
