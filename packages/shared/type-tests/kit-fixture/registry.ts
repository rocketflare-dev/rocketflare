/**
 * Registers the fixture unit, exactly as an app's `src/units.ts` registers its tuple: by
 * augmenting the module that DECLARES `KitRegistry`.
 */
import type { FIXTURE_UNITS } from './units'

declare module '../../src/kit/registry' {
  interface KitRegistry {
    units: typeof FIXTURE_UNITS
  }
}
