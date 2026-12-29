/**
 * The limits conformance suite (`@testkit/conformance/platform/limits`) over the kit's
 * implementations: Cloudflare's rate limiting bindings, which count approximately; the KV one — `platform.rateLimiter` and `platform.locks` as the app
 * builds them over the `RATE_LIMIT_KV` binding fake, on vitest's clock (the KV code and its fake
 * read `Date.now()`) — and the in-memory fakes the test kit hands tests (`MemoryRateLimiter`,
 * `MemoryLocks`), on a clock of their own. Another runtime runs the same suite with its own
 * implementation.
 */

import type { Locks, RateLimiter } from '@rocketflare/kit-core/platform/types'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { MemoryRateLimitBinding } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { MemoryLocks, MemoryRateLimiter } from '@rocketflare/kit-testkit/unit'
import { describeLimits, type LimitsImplementation } from '@testkit/conformance/platform/limits'
import { afterEach, vi } from 'vitest'
import { loadConfig } from '@/config'

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0)

afterEach(() => {
  vi.useRealTimers()
})

const cloudflare: LimitsImplementation = {
  name: 'Cloudflare KV',
  create() {
    // Only `Date` is faked: nothing here waits on a timer.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    return {
      rateLimiter: platform.rateLimiter as RateLimiter,
      locks: platform.locks as Locks,
      advance: ms => vi.setSystemTime(Date.now() + ms),
    }
  },
}

const bindings: LimitsImplementation = {
  name: 'Cloudflare rate limiting bindings',
  approximate: true,
  create() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    const bound = Object.fromEntries(
      [1, 2, 3].map(max => [`RATE_LIMIT_${max}_PER_MINUTE`, new MemoryRateLimitBinding(max)])
    )
    const env = createTestEnv(bound)
    const platform = cloudflarePlatform(env, loadConfig(env))
    return {
      rateLimiter: platform.rateLimiter as RateLimiter,
      locks: platform.locks as Locks,
      advance: ms => vi.setSystemTime(Date.now() + ms),
    }
  },
}

const memory: LimitsImplementation = {
  name: 'in-memory fakes',
  create() {
    let now = T0
    const clock = () => now
    return {
      rateLimiter: new MemoryRateLimiter(clock),
      locks: new MemoryLocks(clock),
      advance: ms => {
        now += ms
      },
    }
  },
}

describeLimits(cloudflare)
describeLimits(bindings)
describeLimits(memory)
