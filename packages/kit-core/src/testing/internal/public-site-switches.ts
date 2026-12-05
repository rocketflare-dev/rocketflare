/**
 * A neutral `PublicSiteSwitches` (`src/platform/types.ts`) held in memory: the fake for a test of
 * platform-neutral code that reads or bumps a unit's kill-switch value
 * (`org/internal/public-site-switch.ts`) without a KV namespace. `writes` records every write in order.
 * Values never expire, as the interface promises.
 */
import type { PublicSiteSwitches } from '../../platform/types'

export class MemoryPublicSiteSwitches implements PublicSiteSwitches {
  readonly writes: { unitId: string; value: string }[] = []
  private readonly values = new Map<string, string>()

  async read(unitId: string): Promise<string | null> {
    return this.values.get(unitId) ?? null
  }

  async write(unitId: string, value: string): Promise<void> {
    this.writes.push({ unitId, value })
    this.values.set(unitId, value)
  }
}
