/**
 * `RateLimiter` and `Locks` on Cloudflare; kit code holds `platform.rateLimiter` / `platform.locks`
 * and never sees a binding.
 *
 * - **Rate limit, by binding**: Cloudflare's rate limiting binding, for a limit the tomls bind one
 *   for (`[[ratelimits]]`, found by name: `RATE_LIMIT_<max>_PER_MINUTE`, or `RATE_LIMIT_<max>_PER_10_SECONDS`).
 *   It counts in the memory of the Cloudflare location and adds almost no wait. It answers yes or no only:
 *   `remaining` is then the most there can be, and `retryAfterSeconds` the whole period. Keys start with
 *   the app's `APP_URL`: a `namespace_id` is shared by every Worker of the account that names it.
 * - **Rate limit, over `RATE_LIMIT_KV`**: every other limit (another number, a longer window), an app
 *   without the bindings, and a binding that throws. A sliding window over a JSON array of hit times (ms) stored under the caller's
 *   key verbatim (`rl:<name>:<ip>`, `rl:auth-email:<hash>`, `rl:mcp:…`). A refused request records
 *   nothing; `retryAfterSeconds` is when the oldest hit in the window leaves it (at least 1). KV refuses a
 *   second write to one key within a second: the request was allowed, so it goes on uncounted, unless
 *   the caller asked for `onStoreError: 'throw'`.
 * - **Locks**: `op_lock:<key>` holds `{ startedAt }` for `max(60, ttlSeconds)`; `release` deletes it.
 *
 * No KV half is atomic: each is a KV read, then a write, and KV is eventually consistent across
 * locations. Two requests racing can both pass the last slot of a window, or both take a lock.
 * Right for login throttling and for keeping a double-click from running a deletion twice; not
 * for billing, and not a mutex a correctness argument may rest on.
 */
import type {
  Locks,
  RateLimitDecision,
  RateLimiter,
  RateLimitRequest,
} from '@rocketflare/kit-core/platform/types'

/** The part of a KV namespace both use — `KVNamespace` deployed, `MemoryKV` in tests. */
export interface RateLimitKv {
  get(key: string, type: 'json'): Promise<unknown>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
}

/** The namespace as this file uses it. The rate limiting bindings are found by name (`bindingFor`). */
export interface RateLimitBindings {
  RATE_LIMIT_KV?: KVNamespace
}

/** The part of a rate limiting binding this file uses: `RateLimit` deployed, a fake in tests. */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** The binding's name for a limit it can hold; null for a period Cloudflare does not count in. */
export function rateLimitBindingName({
  max,
  windowSeconds,
}: Pick<RateLimitRequest, 'max' | 'windowSeconds'>): string | null {
  if (windowSeconds === 60) return `RATE_LIMIT_${max}_PER_MINUTE`
  if (windowSeconds === 10) return `RATE_LIMIT_${max}_PER_10_SECONDS`
  return null
}

function bindingFor(env: object, options: RateLimitRequest): RateLimitBinding | null {
  const name = rateLimitBindingName(options)
  const bound = name ? (env as Record<string, unknown>)[name] : undefined
  return typeof (bound as RateLimitBinding | undefined)?.limit === 'function'
    ? (bound as RateLimitBinding)
    : null
}

/** The sliding window over `kv`: read the hits, drop stale ones, decide, write back. */
export function kvRateLimiter(kv: RateLimitKv): RateLimiter {
  return {
    async check(key, options): Promise<RateLimitDecision> {
      const now = Date.now()
      const windowMs = options.windowSeconds * 1000
      const raw = (await kv.get(key, 'json')) as number[] | null
      const hits = (raw ?? []).filter(t => typeof t === 'number' && now - t < windowMs)
      if (hits.length >= options.max) {
        const oldest = Math.min(...hits)
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
        }
      }
      hits.push(now)
      // KV enforces a 60s minimum TTL; the window filter above is what actually bounds the count.
      try {
        await kv.put(key, JSON.stringify(hits), {
          expirationTtl: Math.max(60, options.windowSeconds),
        })
      } catch (error) {
        if (options.onStoreError === 'throw') throw error
      }
      return { allowed: true, remaining: options.max - hits.length, retryAfterSeconds: 0 }
    },
  }
}

/** Advisory locks over `kv`, each under `op_lock:<key>`. */
export function kvLocks(kv: RateLimitKv): Locks {
  return {
    async acquire(key, ttlSeconds) {
      const lockKey = `op_lock:${key}`
      if ((await kv.get(lockKey, 'json')) !== null) return false
      await kv.put(lockKey, JSON.stringify({ startedAt: Date.now() }), {
        expirationTtl: Math.max(60, ttlSeconds),
      })
      return true
    },
    async release(key) {
      await kv.delete(`op_lock:${key}`)
    },
  }
}

/** The limiter, or `null` without `RATE_LIMIT_KV` (tests, zero-config dev): nothing is then limited. */
export function cloudflareRateLimiter(
  env: RateLimitBindings,
  config: { readonly APP_URL: string }
): RateLimiter | null {
  if (!env.RATE_LIMIT_KV) return null
  const kv = kvRateLimiter(env.RATE_LIMIT_KV)
  return {
    async check(key, options) {
      const binding = bindingFor(env, options)
      if (!binding) return kv.check(key, options)
      let success: boolean
      try {
        ;({ success } = await binding.limit({ key: `${config.APP_URL} ${key}` }))
      } catch {
        return kv.check(key, options)
      }
      return success
        ? { allowed: true, remaining: options.max - 1, retryAfterSeconds: 0 }
        : { allowed: false, remaining: 0, retryAfterSeconds: options.windowSeconds }
    },
  }
}

/** The lock store, or `null` without the binding: a locked operation then simply runs. */
export function cloudflareLocks(env: RateLimitBindings): Locks | null {
  return env.RATE_LIMIT_KV ? kvLocks(env.RATE_LIMIT_KV) : null
}
