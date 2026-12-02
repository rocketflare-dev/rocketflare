/**
 * A neutral `RateLimiter` and `Locks` (`src/platform/types.ts`) held in memory — the fakes for
 * tests of platform-neutral code (the rate-limit middleware, `operationLock`, a service handed a
 * limiter), which never needs a KV namespace. `MemoryRateLimiter` is a plain fixed count per key
 * over a window and records every `check`; `MemoryLocks` records every acquire and release, and
 * `holdLock` lets a test play the other holder.
 */
import type { Locks, RateLimitDecision, RateLimiter } from '@/platform/types'

export class MemoryRateLimiter implements RateLimiter {
  readonly checks: { key: string; max: number; windowSeconds: number }[] = []
  private readonly hits = new Map<string, number[]>()

  /** `now` is injectable so a test can move past a window without fake timers. */
  constructor(private readonly now: () => number = Date.now) {}

  async check(
    key: string,
    options: { max: number; windowSeconds: number }
  ): Promise<RateLimitDecision> {
    this.checks.push({ key, ...options })
    const now = this.now()
    const windowMs = options.windowSeconds * 1000
    const hits = (this.hits.get(key) ?? []).filter(t => now - t < windowMs)
    if (hits.length >= options.max) {
      this.hits.set(key, hits)
      const oldest = Math.min(...hits)
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      }
    }
    hits.push(now)
    this.hits.set(key, hits)
    return { allowed: true, remaining: options.max - hits.length, retryAfterSeconds: 0 }
  }
}

export class MemoryLocks implements Locks {
  readonly held = new Map<string, number>()
  readonly acquired: { key: string; ttlSeconds: number }[] = []
  readonly released: string[] = []

  /** `now` is injectable so a test can move past a lock's TTL without fake timers. */
  constructor(protected readonly now: () => number = Date.now) {}

  async acquire(key: string, ttlSeconds: number): Promise<boolean> {
    if (this.held.has(key)) return false
    this.held.set(key, ttlSeconds)
    this.acquired.push({ key, ttlSeconds })
    return true
  }

  async release(key: string): Promise<void> {
    this.held.delete(key)
    this.released.push(key)
  }

  /** Somebody else holds `key` (a concurrent caller, or a crashed one whose TTL has not run out). */
  holdLock(key: string, ttlSeconds = 600): void {
    this.held.set(key, ttlSeconds)
  }
}
