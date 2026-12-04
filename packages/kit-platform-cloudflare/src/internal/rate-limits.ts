/**
 * `RateLimiter` and `Locks` over the `RATE_LIMIT_KV` namespace. The only file that reads or writes
 * it for either; kit code holds `platform.rateLimiter` / `platform.locks` and never sees the KV.
 *
 * - **Rate limit**: a sliding window over a JSON array of hit times (ms) stored under the caller's
 *   key verbatim (`rl:<name>:<ip>`, `rl:auth-email:<hash>`, `rl:mcp:…`). A refused request records
 *   nothing; `retryAfterSeconds` is when the oldest hit in the window leaves it (at least 1).
 * - **Locks**: `op_lock:<key>` holds `{ startedAt }` for `max(60, ttlSeconds)`; `release` deletes it.
 *
 * Neither is atomic: each is a KV read, then a write, and KV is eventually consistent across
 * locations. Two requests racing can both pass the last slot of a window, or both take a lock.
 * Right for login throttling and for keeping a double-click from running a deletion twice; not
 * for billing, and not a mutex a correctness argument may rest on.
 */
import type { Locks, RateLimitDecision, RateLimiter } from '@rocketflare/kit-core/platform/types'

/** The part of a KV namespace both use — `KVNamespace` deployed, `MemoryKV` in tests. */
export interface RateLimitKv {
  get(key: string, type: 'json'): Promise<unknown>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
}

/** The namespace as this file uses it. */
export interface RateLimitBindings {
  RATE_LIMIT_KV?: KVNamespace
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
      await kv.put(key, JSON.stringify(hits), {
        expirationTtl: Math.max(60, options.windowSeconds),
      })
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

/** The limiter, or `null` without the binding (tests, zero-config dev): nothing is then limited. */
export function cloudflareRateLimiter(env: RateLimitBindings): RateLimiter | null {
  return env.RATE_LIMIT_KV ? kvRateLimiter(env.RATE_LIMIT_KV) : null
}

/** The lock store, or `null` without the binding: a locked operation then simply runs. */
export function cloudflareLocks(env: RateLimitBindings): Locks | null {
  return env.RATE_LIMIT_KV ? kvLocks(env.RATE_LIMIT_KV) : null
}
