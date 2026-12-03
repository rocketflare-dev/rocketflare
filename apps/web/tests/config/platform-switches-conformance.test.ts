/**
 * The public-site switches conformance suite (`@testkit/conformance/platform/switches`) over the
 * kit's two implementations: the Cloudflare one — `platform.publicSiteSwitches` as the app builds it
 * over the `RATE_LIMIT_KV` binding fake, on vitest's clock (the KV fake reads `Date.now()` for
 * expiry) — and the in-memory fake (`MemoryPublicSiteSwitches`). Another runtime with the
 * capability runs the same suite with its own implementation.
 */

import type { PublicSiteSwitches } from '@rocketflare/kit-core/platform/types'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  describeSwitches,
  type SwitchesImplementation,
} from '@testkit/conformance/platform/switches'
import { afterEach, vi } from 'vitest'
import { loadConfig } from '@/config'
import { MemoryPublicSiteSwitches } from '../../../../packages/kit-core/src/testing/public-site-switches'

afterEach(() => {
  vi.useRealTimers()
})

const cloudflare: SwitchesImplementation = {
  name: 'Cloudflare KV',
  create() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 1))
    const env = createTestEnv()
    return {
      switches: cloudflarePlatform(env, loadConfig(env)).publicSiteSwitches as PublicSiteSwitches,
      advance: ms => vi.setSystemTime(Date.now() + ms),
    }
  },
}

const memory: SwitchesImplementation = {
  name: 'in-memory store',
  create: () => ({
    switches: new MemoryPublicSiteSwitches(),
    // It holds no clock: nothing in it can expire.
    advance: () => {},
  }),
}

describeSwitches(cloudflare)
describeSwitches(memory)
