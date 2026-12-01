/**
 * The rate-limit and lock members of the platform seam, without a database:
 *
 * - the Cloudflare builder (and the app's `host.platform`) yields a limiter and a lock store
 *   whenever `RATE_LIMIT_KV` is bound — the deployed case — and neither without it (local dev);
 * - the KV implementation, byte for byte what it stores: the window, exactly-at-limit,
 *   `retryAfterSeconds`, the rollover, the TTLs, the `op_lock:` keys, expiry and release;
 * - the POLICY in `middleware/rate-limit.ts` and `testAiConfigAs` over the neutral in-memory
 *   fakes: the 429 body and `Retry-After`, the 409 while a lock is held, the release when the work
 *   throws, and "nothing bound = nothing limited";
 * - a guard that the neutral files name no KV type and read no binding.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RECIPIENT_MAIL_MAX,
  RECIPIENT_MAIL_WINDOW_SECONDS,
  recipientMailAllowed,
} from '@/api/auth/magic-link-sign-in'
import { errorHandler } from '@/api/middleware/error-handler'
import { platformMiddleware } from '@/api/middleware/platform'
import { enforceRateLimit, operationLock, rateLimit } from '@/api/middleware/rate-limit'
import { AI_CONFIG_TEST_RATE_LIMIT, testAiConfigAs } from '@/api/services/ai/configs'
import { createRouter } from '@/api/utils/routes/router'
import { loadConfig } from '@/config'
import { host } from '@/host'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import { kvLocks, kvRateLimiter } from '@/platform/cloudflare/rate-limits'
import { EMPTY_PLATFORM, type Locks, type RateLimiter } from '@/platform/types'
import { createTestEnv, MemoryKV } from '../mocks/bindings'
import { MemoryLocks, MemoryRateLimiter } from '../mocks/limits'

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0)

describe('the platform builder', () => {
  it('yields a limiter and a lock store whenever RATE_LIMIT_KV is bound', () => {
    const env = createTestEnv()
    for (const platform of [
      cloudflarePlatform(env, loadConfig(env)),
      host.platform(env, loadConfig(env)),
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

describe('the KV rate limiter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => vi.useRealTimers())

  it('allows exactly max in a window, counts down remaining, then refuses without recording', async () => {
    const kv = new MemoryKV()
    const limiter = kvRateLimiter(kv)
    const options = { max: 3, windowSeconds: 60 }
    const remaining: number[] = []
    for (let i = 0; i < 3; i++) {
      const decision = await limiter.check('rl:t:a', options)
      expect(decision.allowed).toBe(true)
      expect(decision.retryAfterSeconds).toBe(0)
      remaining.push(decision.remaining)
    }
    expect(remaining).toEqual([2, 1, 0])
    const stored = await kv.get('rl:t:a', 'json')
    expect(await limiter.check('rl:t:a', options)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    })
    // A refusal writes nothing: the stored hits are exactly the three allowed ones.
    expect(await kv.get('rl:t:a', 'json')).toEqual(stored)
    expect(stored).toEqual([T0, T0, T0])
  })

  it('answers retryAfterSeconds from the OLDEST hit in the window, rounded up, at least 1', async () => {
    const limiter = kvRateLimiter(new MemoryKV())
    const options = { max: 2, windowSeconds: 60 }
    await limiter.check('k', options) // T0
    vi.setSystemTime(T0 + 20_000)
    await limiter.check('k', options) // T0 + 20 s
    vi.setSystemTime(T0 + 30_500)
    expect((await limiter.check('k', options)).retryAfterSeconds).toBe(30) // ceil(29.5)
    vi.setSystemTime(T0 + 59_999)
    expect((await limiter.check('k', options)).retryAfterSeconds).toBe(1) // ceil(0.001)
  })

  it('rolls the window: a hit leaves it exactly windowSeconds later', async () => {
    const limiter = kvRateLimiter(new MemoryKV())
    const options = { max: 1, windowSeconds: 60 }
    expect((await limiter.check('k', options)).allowed).toBe(true)
    vi.setSystemTime(T0 + 59_999)
    expect((await limiter.check('k', options)).allowed).toBe(false)
    vi.setSystemTime(T0 + 60_000)
    expect((await limiter.check('k', options)).allowed).toBe(true)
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
})

describe('the KV lock store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => vi.useRealTimers())

  it('takes op_lock:<key> once, with a TTL never under 60 s, and refuses a second holder', async () => {
    const kv = new MemoryKV()
    const put = vi.spyOn(kv, 'put')
    const locks = kvLocks(kv)
    expect(await locks.acquire('tenant:delete:t1', 600)).toBe(true)
    expect(await locks.acquire('tenant:delete:t1', 600)).toBe(false)
    expect(await locks.acquire('tenant:create:u1', 5)).toBe(true)
    expect(put.mock.calls).toEqual([
      ['op_lock:tenant:delete:t1', JSON.stringify({ startedAt: T0 }), { expirationTtl: 600 }],
      ['op_lock:tenant:create:u1', JSON.stringify({ startedAt: T0 }), { expirationTtl: 60 }],
    ])
  })

  it('expires with its TTL — the crash safety net', async () => {
    const locks = kvLocks(new MemoryKV())
    expect(await locks.acquire('k', 600)).toBe(true)
    vi.setSystemTime(T0 + 599_999)
    expect(await locks.acquire('k', 600)).toBe(false)
    vi.setSystemTime(T0 + 600_000)
    expect(await locks.acquire('k', 600)).toBe(true)
  })

  it('releases by deleting the key', async () => {
    const kv = new MemoryKV()
    const locks = kvLocks(kv)
    await locks.acquire('k', 600)
    await locks.release('k')
    expect(kv.store.has('op_lock:k')).toBe(false)
    expect(await locks.acquire('k', 600)).toBe(true)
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

describe('the neutral side names no KV', () => {
  // These hold the policy and its callers; only `src/platform/cloudflare/` may know it is KV.
  const NEUTRAL = [
    'platform/types.ts',
    'api/middleware/rate-limit.ts',
    'api/auth/magic-link-sign-in.ts',
    'api/services/tenant-admin.ts',
    'api/services/admin-console.ts',
    'api/services/mcp/server.ts',
    'api/services/ai/configs.ts',
    'api/routes/oauth.ts',
    'api/routes/mcp.ts',
    'api/routes/ai-config.ts',
    'api/routes/auth/magic-link.ts',
    'api/routes/tenant.ts',
    'api/routes/tenants.ts',
    'api/routes/admin.ts',
  ]
  const source = (file: string) =>
    readFileSync(fileURLToPath(new URL(`../../src/${file}`, import.meta.url)), 'utf8')

  it.each(NEUTRAL)('%s', file => {
    const text = source(file)
    expect(text).not.toMatch(/\bKVNamespace\b/)
    expect(text).not.toMatch(/\bRateLimitKv\b/)
    expect(text).not.toMatch(/\.RATE_LIMIT_KV\b/)
    expect(text).not.toMatch(/from '[^']*platform\/cloudflare\//)
  })

  it('the KV implementation loads outside the Workers runtime', () => {
    // Like the hub's files: `pnpm seed` and the plugin API reach `cloudflarePlatform` under Node.
    const text = source('platform/cloudflare/rate-limits.ts')
    expect(text).not.toMatch(/from 'cloudflare:workers'/)
    expect(text).not.toMatch(/^import (?!type )/m)
  })
})
