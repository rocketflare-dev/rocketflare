/**
 * Registers the fixture unit, exactly as an app's `src/units.ts` registers its tuple, and the
 * fixture bindings, as the web app's `src/env.ts` registers its own: by augmenting the module that
 * DECLARES `KitRegistry`.
 */
import type { RoleKeyFrom } from '../../src/registry/roles'
import type { FIXTURE_ROLES, FIXTURE_UNITS } from './units'

/** A stand-in for the app's binding type: platform-shaped, but no platform type in sight. */
export interface FixtureBindings {
  ORDERS_QUEUE: { send(body: unknown): Promise<void> }
  ORDERS_REGION: string
  OPTIONAL_CACHE?: { get(key: string): Promise<string | null> }
}

declare module '../../src/registry/registry' {
  interface KitRegistry {
    units: typeof FIXTURE_UNITS
    roles: RoleKeyFrom<typeof FIXTURE_ROLES>
    bindings: FixtureBindings
  }
}
