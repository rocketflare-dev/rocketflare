/**
 * `PublicSiteSwitches` over the `RATE_LIMIT_KV` namespace: each unit's value under
 * `public-site-switch:<unit id>`, unexpiring. The key is a stored format — a deployed app's values
 * were written under it — so it never changes. KV is eventually consistent, which the switch
 * allows (`packages/kit-core/src/org/internal/public-site-switch.ts`).
 */
import type { PublicSiteSwitches } from '@rocketflare/kit-core/platform/types'
import type { RateLimitBindings } from './internal/rate-limits'

/** The part of a KV namespace the switches use — `KVNamespace` deployed, `MemoryKV` in tests. */
export interface SwitchKv {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
}

const keyOf = (unitId: string) => `public-site-switch:${unitId}`

export function kvPublicSiteSwitches(kv: SwitchKv): PublicSiteSwitches {
  return {
    read: unitId => kv.get(keyOf(unitId)),
    write: (unitId, value) => kv.put(keyOf(unitId), value),
  }
}

/** The switches, or `null` without the binding: the cache key is then the generation alone. */
export function cloudflarePublicSiteSwitches(env: RateLimitBindings): PublicSiteSwitches | null {
  return env.RATE_LIMIT_KV ? kvPublicSiteSwitches(env.RATE_LIMIT_KV) : null
}
