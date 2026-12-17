/**
 * The database the driver checks (`checks/driver/`, the always tier) hand the driver conformance
 * suites (`./database`): `openDatabase`, the Worker's own path, over the app's schema, under the
 * driver the environment selects. The app is read through the test kit (`testApp()`: its schema
 * and its config loader), never imported. `pnpm test` runs the `driver` project under the suite
 * driver, and again under the other driver where the app runs both (kit-tools' `driverSeam`).
 *
 * Choosing what to dial per driver is setup, and lives here: under `neon` the proxy is what the
 * driver dials, so the unreachable database points THAT at the dead port. The suites themselves
 * never branch on the driver (`apps/web/tests/kit-only/driver-conformance.test.ts`).
 */

import { type DatabaseEnv, databaseDriver, openDatabase } from '@rocketflare/kit-core/db/client'
import { createTestEnv, type TestEnv } from '../fixtures/bindings'
import { runTestMigrations, testDatabaseUrl } from '../fixtures/db'
import { testPlatform } from '../fixtures/platform'
import { loadTestApp, needTestApp, testApp } from '../fixtures/test-app'
import type { DatabaseImplementation } from './database'

needTestApp()

/** An address nothing listens on. */
const DEAD = 'postgresql://nobody:nothing@127.0.0.1:1/nowhere'

/**
 * The implementation for `vars`, with the app loaded first: a suite reads the app's config while
 * it is collected (`describeIdentitySeam`), before any hook. What a check file hands its suite.
 */
export async function loadDatabaseImplementation(
  vars: Record<string, string | undefined>
): Promise<DatabaseImplementation> {
  await loadTestApp()
  return databaseImplementation(vars)
}

/**
 * The implementation for `vars` (the process environment in a run; a fixture in its guard). Its
 * methods read the app (`testApp()`): call them once it is loaded.
 */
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
    open: options => openDatabase(env(), testApp().schema, options),
    openUnreachable: () =>
      openDatabase(
        {
          DATABASE_DRIVER: driver,
          DATABASE_URL: DEAD,
          NEON_LOCAL_PROXY: driver === 'neon' ? 'http://127.0.0.1:1' : undefined,
        },
        testApp().schema
      ),
    // The run's own migrations and schema (the app's, or the fixture app's in a package run),
    // never the working directory's by default.
    migrate: () => runTestMigrations(),
    env: overrides => createTestEnv(overrides),
    config: env => testApp().kit.config(env),
    platform: env => testPlatform(env as TestEnv),
  }
}
