/**
 * A neutral `RateLimiter` and `Locks` (`src/platform/types.ts`) held in memory — the fakes for
 * tests of platform-neutral code (the rate-limit middleware, `operationLock`, a service handed a
 * limiter), which never needs a KV namespace. `MemoryRateLimiter` is a sliding window per key and
 * records every `check`; `MemoryLocks` records every acquire and release, and `holdLock` lets a
 * test play the other holder. Both read an injectable clock.
 *
 * They keep the interface's promises and no more (`@testkit/conformance/platform/limits`): a lock
 * expires with its TTL, held at least 60 s as the deployed store holds it; and neither is atomic.
 * Each reads its state, yields, then writes, as the deployed store's read-then-write does, so two
 * calls racing for the last slot or a free lock may both win. A test that needs exactly one winner
 * of a race is relying on something no runtime promises.
 */
import type { Locks, RateLimitDecision, RateLimiter } from '../../platform/types'

/** The shortest hold a lock gets: KV's minimum TTL, which the deployed lock store inherits. */
const MIN_LOCK_TTL_SECONDS = 60

/** Between a read and the write it decides, as the deployed store's round trip does. */
const roundTrip = () => Promise.resolve()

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
      const oldest = Math.min(...hits)
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      }
    }
    await roundTrip()
    hits.push(now)
    this.hits.set(key, hits)
    return { allowed: true, remaining: options.max - hits.length, retryAfterSeconds: 0 }
  }
}

export class MemoryLocks implements Locks {
  /** Every key held now, with the TTL it was taken for. */
  readonly held = new Map<string, number>()
  readonly acquired: { key: string; ttlSeconds: number }[] = []
  readonly released: string[] = []
  private readonly expiresAt = new Map<string, number>()

  /** `now` is injectable so a test can move past a lock's TTL without fake timers. */
  constructor(protected readonly now: () => number = Date.now) {}

  async acquire(key: string, ttlSeconds: number): Promise<boolean> {
    if (this.isHeld(key)) return false
    await roundTrip()
    this.take(key, ttlSeconds)
    this.acquired.push({ key, ttlSeconds })
    return true
  }

  async release(key: string): Promise<void> {
    this.held.delete(key)
    this.expiresAt.delete(key)
    this.released.push(key)
  }

  /** Somebody else holds `key` (a concurrent caller, or a crashed one whose TTL has not run out). */
  holdLock(key: string, ttlSeconds = 600): void {
    this.take(key, ttlSeconds)
  }

  private take(key: string, ttlSeconds: number): void {
    this.held.set(key, ttlSeconds)
    this.expiresAt.set(key, this.now() + Math.max(MIN_LOCK_TTL_SECONDS, ttlSeconds) * 1000)
  }

  /** Whether `key` is held now; an expired hold is dropped. */
  private isHeld(key: string): boolean {
    const expiresAt = this.expiresAt.get(key)
    if (expiresAt === undefined) return false
    if (expiresAt > this.now()) return true
    this.held.delete(key)
    this.expiresAt.delete(key)
    return false
  }
}
