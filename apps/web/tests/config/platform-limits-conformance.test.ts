/**
 * The limits conformance suite (`@testkit/conformance/platform/limits`) over the kit's two
 * implementations: the Cloudflare one — `platform.rateLimiter` and `platform.locks` as the app
 * builds them over the `RATE_LIMIT_KV` binding fake, on vitest's clock (the KV code and its fake
 * read `Date.now()`) — and the in-memory fakes the test kit hands tests (`MemoryRateLimiter`,
 * `MemoryLocks`), on a clock of their own. Another runtime runs the same suite with its own
 * implementation.
 */

import type { Locks, RateLimiter } from '@rocketflare/kit-core/platform/types'
import { MemoryLocks, MemoryRateLimiter } from '@rocketflare/kit-core/testing/internal/limits'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
describeLimits(memory)
