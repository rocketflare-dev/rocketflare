/**
 * The database this app hands the driver conformance suites (`@testkit/conformance/database`):
 * `openDatabase`, the Worker's own path, under the driver the environment selects. `pnpm test`
 * runs the `driver` project under `postgres`, then again under `neon` through the local proxy, so
 * the same suites meet both.
 *
 * Choosing what to dial per driver is setup, and lives here: under `neon` the proxy is what the
 * driver dials, so the unreachable database points THAT at the dead port. The suites themselves
 * never branch on the driver (`tests/config/driver-conformance.test.ts`).
 */

import { type DatabaseEnv, databaseDriver, openDatabase } from '@rocketflare/kit-core/db/client'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { runMigrations } from '@rocketflare/kit-tools/database/migrate'
import type { DatabaseImplementation } from '@testkit/conformance/database'
import { loadConfig } from '@/config'
import { registeredSchema as appSchema } from '@/db/registered-schema'

/** An address nothing listens on. */
const DEAD = 'postgresql://nobody:nothing@127.0.0.1:1/nowhere'

/** The implementation for `vars` (the process environment in a run; a fixture in its guard). */
export function databaseImplementation(
  vars: Record<string, string | undefined>
): DatabaseImplementation {
  const driver = databaseDriver({ DATABASE_DRIVER: vars.DATABASE_DRIVER })
  const env = (): DatabaseEnv => ({
    DATABASE_DRIVER: vars.DATABASE_DRIVER,
    NEON_LOCAL_PROXY: vars.NEON_LOCAL_PROXY,
    DATABASE_URL: testDatabaseUrl(),
  })
  return {
    driver,
    open: () => openDatabase(env(), appSchema),
    openUnreachable: () =>
      openDatabase(
        {
          DATABASE_DRIVER: driver,
          DATABASE_URL: DEAD,
          NEON_LOCAL_PROXY: driver === 'neon' ? 'http://127.0.0.1:1' : undefined,
        },
        appSchema
      ),
    migrate: () =>
      runMigrations(testDatabaseUrl(), { quiet: true, maxAttempts: 5, env: process.env }),
    env: overrides => createTestEnv(overrides),
    config: env => loadConfig(env),
    platform: env => testPlatform(env as TestEnv),
  }
}
