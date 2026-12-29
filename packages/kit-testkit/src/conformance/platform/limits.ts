/**
 * The CONFORMANCE suite for the limits capability (`Platform.rateLimiter`, a `RateLimiter`, and
 * `Platform.locks`, a `Locks`): one body, run against every implementation a runtime hands in
 * (`LimitsImplementation`) — the Cloudflare one over its KV binding fake, the in-memory fakes the
 * test kit hands tests, and any other runtime's. It imports no runtime and no app. One contract,
 * `platform:limits`, as declared: the two members share a store on Cloudflare and are read
 * together by the same callers (the rate-limit middleware and `operationLock`).
 *
 * Both are SAFETY code, so the rules say exactly where the boundaries sit. Time is the
 * implementation's: `advance(ms)` moves the clock the limiter and the locks read, so no rule waits
 * on a real clock.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * Rate limiter (`check(key, { max, windowSeconds })`, a sliding window per key). Callers: the
 * per-IP route limits (`rl:<name>:<ip>`), the sign-in mail budget per mailbox, the MCP caps per
 * grant, person and organisation, the OAuth token cap per grant, the AI connection test.
 * - R1 PROMISED: in a fresh window the first `max` checks of a key are allowed, `remaining`
 *   counting down from `max - 1` to 0, `retryAfterSeconds` 0.
 * - R2 PROMISED: the next check in the window is refused: `allowed` false, `remaining` 0,
 *   `retryAfterSeconds` at least 1 and at most `windowSeconds`.
 * - R3 PROMISED: a refused check counts for nothing: refusals inside the window never push back
 *   the moment the key admits again.
 * - R4 PROMISED: the window slides: an allowed check stops counting exactly `windowSeconds` after
 *   it was made (still counted one second before, gone at the second itself), one hit at a time.
 * - R5 PROMISED: `retryAfterSeconds` is the smallest whole number of seconds after which a check
 *   is allowed again: waiting that long admits one, waiting one second less does not. The 429's
 *   `Retry-After` is this number.
 * - R6 PROMISED: keys are independent and taken verbatim (any string: colons, a hex digest).
 * - A runtime may count APPROXIMATELY (`approximate`), as Cloudflare's rate limiting bindings do. It
 *   keeps R2, R3 and R6, but a window need not slide (no R4), `remaining` of an allowed check is only
 *   the most there can be (R1), and `retryAfterSeconds` is a wait long enough, not the shortest (R5).
 * - PROMISED, NOT CHECKED HERE: one key's count is shared by every instance of the app. Cloudflare
 *   shares it through KV, which another location sees within about a minute; its bindings count in
 *   each location apart.
 * - NOT PROMISED: atomicity. Two checks racing for the last slot may both be allowed (Cloudflare's
 *   is a KV read then a write, and the in-memory fake races the same way); a runtime may be
 *   stricter. No caller rests a correctness argument on a limit: login throttling, mail budgets and
 *   call caps tolerate a slot too many.
 * - NOT PROMISED: one key checked with two different limits (every caller fixes its limit per
 *   key); `max` below 1 or `windowSeconds` below 1 (every caller's limits are positive integers);
 *   the decision's values beyond these rules.
 *
 * Locks (`acquire(key, ttlSeconds)`, `release(key)`, advisory). Callers: `operationLock` around a
 * tenant's deletion (`tenant:delete:<id>`) and creation (`tenant:create:<user id>`), 600 s each.
 * - L1 PROMISED: `acquire` of a free key answers true; while it is held, every other `acquire` of
 *   it answers false, the holder's own included (a lock is not re-entrant).
 * - L2 PROMISED: `release` frees the key: the next `acquire` answers true. Releasing a key nobody
 *   holds resolves and changes nothing.
 * - L3 PROMISED: keys are independent.
 * - L4 PROMISED: an unreleased lock is held for its whole TTL (refused one second before it ends)
 *   and is free once the TTL has passed, for a TTL of 60 seconds or more. The TTL is the crash
 *   safety net: a holder that died never releases.
 * - NOT PROMISED: a TTL under 60 seconds expiring on time (Cloudflare holds it 60 s, KV's minimum
 *   TTL, and so does the in-memory fake); a caller needing a shorter hold has no lock for it.
 * - NOT PROMISED: the holder's identity. `release` frees the key whoever took it, so a holder that
 *   outlives its TTL, and whose key someone else then took, frees the other's lock when it
 *   releases. A caller keeps its work well inside the TTL (`operationLock`'s 600 s).
 * - NOT PROMISED: atomicity, as for the limiter: two `acquire`s racing for a free key may both
 *   answer true. Right for keeping a double-click from running a deletion twice; not a mutex a
 *   correctness argument may rest on (a database claim row is that).
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-rate-limits.test.ts`, "Cloudflare: …"): both live in
 * the `RATE_LIMIT_KV` namespace, `null` without it; a limiter key is stored verbatim as a JSON list
 * of hit times with a TTL of the window but never under 60 s; a lock is `op_lock:<key>` holding
 * `{ startedAt }` for `max(60, ttlSeconds)`; a stored value that is not a list of times is ignored;
 * two checks racing for the last slot are both allowed; the neutral files name no KV.
 */

import type { Locks, RateLimiter } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** A fresh limiter and lock store, empty, over one clock the suite moves. */
export interface LimitsInstance {
  readonly rateLimiter: RateLimiter
  readonly locks: Locks
  /** Move the clock both read forward by `ms`. */
  advance(ms: number): void
}

/** What a runtime hands the limits suite. */
export interface LimitsImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  /** The limiter counts approximately: the exact rules (R4, and R1's and R5's numbers) are not its. */
  readonly approximate?: true
  create(): LimitsInstance
}

const SECOND = 1000

export const describeLimits = conformance(
  'platform:limits',
  (implementation: LimitsImplementation) => `limits: ${implementation.name}`,
  implementation => {
    const create = () => implementation.create()
    const exact = it.skipIf(implementation.approximate === true)

    it('R1 allows the first max checks of a window', async () => {
      const { rateLimiter } = create()
      const options = { max: 3, windowSeconds: 60 }
      for (let left = 2; left >= 0; left--) {
        const decision = await rateLimiter.check('rl:r1:b', options)
        expect(decision).toMatchObject({ allowed: true, retryAfterSeconds: 0 })
        expect(decision.remaining).toBeGreaterThanOrEqual(left)
      }
    })

    exact('R1 allows the first max checks of a window, counting remaining down to 0', async () => {
      const { rateLimiter } = create()
      const options = { max: 3, windowSeconds: 60 }
      const decisions = []
      for (let i = 0; i < 3; i++) decisions.push(await rateLimiter.check('rl:r1:a', options))
      expect(decisions).toEqual([
        { allowed: true, remaining: 2, retryAfterSeconds: 0 },
        { allowed: true, remaining: 1, retryAfterSeconds: 0 },
        { allowed: true, remaining: 0, retryAfterSeconds: 0 },
      ])
    })

    it('R2 refuses the next check in the window, with a retry inside the window', async () => {
      const { rateLimiter, advance } = create()
      const options = { max: 2, windowSeconds: 60 }
      await rateLimiter.check('rl:r2', options)
      await rateLimiter.check('rl:r2', options)
      for (const step of [0, 10 * SECOND, 49 * SECOND]) {
        advance(step)
        const refused = await rateLimiter.check('rl:r2', options)
        expect(refused).toMatchObject({ allowed: false, remaining: 0 })
        expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1)
        expect(refused.retryAfterSeconds).toBeLessThanOrEqual(60)
      }
    })

    it('R3 counts a refused check for nothing', async () => {
      const { rateLimiter, advance } = create()
      const options = { max: 1, windowSeconds: 60 }
      expect((await rateLimiter.check('rl:r3', options)).allowed).toBe(true)
      for (let i = 0; i < 5; i++) {
        advance(10 * SECOND)
        expect((await rateLimiter.check('rl:r3', options)).allowed).toBe(false)
      }
      // 50 s in, refused five times since; the one allowed check leaves at 60 s.
      advance(10 * SECOND)
      expect(await rateLimiter.check('rl:r3', options)).toEqual({
        allowed: true,
        remaining: 0,
        retryAfterSeconds: 0,
      })
    })

    exact('R4 slides: each hit leaves exactly windowSeconds after it, one at a time', async () => {
      const { rateLimiter, advance } = create()
      const options = { max: 2, windowSeconds: 60 }
      await rateLimiter.check('rl:r4', options) // t = 0
      advance(20 * SECOND)
      await rateLimiter.check('rl:r4', options) // t = 20 s
      advance(39 * SECOND) // t = 59 s: both still counted
      expect((await rateLimiter.check('rl:r4', options)).allowed).toBe(false)
      advance(1 * SECOND) // t = 60 s: the first has left, the second has not
      expect(await rateLimiter.check('rl:r4', options)).toEqual({
        allowed: true,
        remaining: 0,
        retryAfterSeconds: 0,
      })
      advance(19 * SECOND) // t = 79 s: the hits of 20 s and 60 s count
      expect((await rateLimiter.check('rl:r4', options)).allowed).toBe(false)
      advance(1 * SECOND) // t = 80 s: the hit of 20 s has left
      expect((await rateLimiter.check('rl:r4', options)).allowed).toBe(true)
    })

    it('R5 answers a wait that admits a check again', async () => {
      const { rateLimiter, advance } = create()
      const options = { max: 1, windowSeconds: 60 }
      await rateLimiter.check('rl:r5:b', options)
      advance(20 * SECOND)
      const refused = await rateLimiter.check('rl:r5:b', options)
      advance(refused.retryAfterSeconds * SECOND)
      expect((await rateLimiter.check('rl:r5:b', options)).allowed).toBe(true)
    })

    exact('R5 answers the smallest wait that admits a check again', async () => {
      const { rateLimiter, advance } = create()
      const options = { max: 2, windowSeconds: 60 }
      await rateLimiter.check('rl:r5', options) // t = 0
      advance(20 * SECOND)
      await rateLimiter.check('rl:r5', options) // t = 20 s
      advance(10_500) // t = 30.5 s: the hit of 0 s leaves at 60 s, 29.5 s from now
      const refused = await rateLimiter.check('rl:r5', options)
      expect(refused).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 30 })
      advance(29 * SECOND) // one second less than asked
      const early = await rateLimiter.check('rl:r5', options)
      expect(early).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 1 })
      advance(1 * SECOND) // exactly what was asked
      expect((await rateLimiter.check('rl:r5', options)).allowed).toBe(true)
    })

    it('R6 keeps keys apart, each taken verbatim', async () => {
      const { rateLimiter } = create()
      const options = { max: 1, windowSeconds: 60 }
      const keys = [
        'rl:auth:203.0.113.7',
        'rl:auth:203.0.113.70',
        'rl:auth-email:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        'rl:mcp:user:t-1:u-1',
        'rl:mcp:user:t-1:u-1 ',
      ]
      for (const key of keys) expect((await rateLimiter.check(key, options)).allowed).toBe(true)
      for (const key of keys) expect((await rateLimiter.check(key, options)).allowed).toBe(false)
    })

    it('L1 admits one holder: every other acquire is refused, the holder’s own too', async () => {
      const { locks } = create()
      expect(await locks.acquire('tenant:delete:t-1', 600)).toBe(true)
      expect(await locks.acquire('tenant:delete:t-1', 600)).toBe(false)
      expect(await locks.acquire('tenant:delete:t-1', 5)).toBe(false)
    })

    it('L2 release frees the key; releasing a free key changes nothing', async () => {
      const { locks } = create()
      await locks.acquire('tenant:delete:t-2', 600)
      await locks.release('tenant:delete:t-2')
      expect(await locks.acquire('tenant:delete:t-2', 600)).toBe(true)
      await expect(locks.release('tenant:delete:never-held')).resolves.toBeUndefined()
      expect(await locks.acquire('tenant:delete:never-held', 600)).toBe(true)
      expect(await locks.acquire('tenant:delete:t-2', 600)).toBe(false)
    })

    it('L3 keeps keys apart', async () => {
      const { locks } = create()
      expect(await locks.acquire('tenant:delete:t-3', 600)).toBe(true)
      expect(await locks.acquire('tenant:create:t-3', 600)).toBe(true)
      expect(await locks.acquire('tenant:delete:t-30', 600)).toBe(true)
      await locks.release('tenant:create:t-3')
      expect(await locks.acquire('tenant:delete:t-3', 600)).toBe(false)
    })

    it('L4 holds an unreleased lock for its whole TTL, and frees it once the TTL has passed', async () => {
      const { locks, advance } = create()
      expect(await locks.acquire('tenant:delete:t-4', 600)).toBe(true)
      expect(await locks.acquire('tenant:create:u-4', 60)).toBe(true)
      advance(59 * SECOND)
      expect(await locks.acquire('tenant:create:u-4', 60)).toBe(false)
      advance(1 * SECOND)
      expect(await locks.acquire('tenant:create:u-4', 60)).toBe(true)
      advance(539 * SECOND) // 599 s
      expect(await locks.acquire('tenant:delete:t-4', 600)).toBe(false)
      advance(1 * SECOND) // 600 s
      expect(await locks.acquire('tenant:delete:t-4', 600)).toBe(true)
    })
  }
)
