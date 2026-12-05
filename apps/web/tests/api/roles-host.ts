/**
 * The roles conformance suite's implementation (`@testkit/conformance/roles`): the app as it is
 * composed (no `matrix`), or the app with kit-core's unit rebuilt from `matrix` — composed the way
 * an app's `src/kit.ts` would compose it, and served by an app built over those units. The
 * database half makes people at any role, each with a browser session, on the test database.
 *
 * The app's own file, not the test kit's: it builds the app (`createApp`) over another unit list,
 * which only the app can import.
 */

import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { type RoleMatrix, roleContractsOf } from '@rocketflare/kit-core/permissions/roles'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import type { RolesImplementation } from '@testkit/conformance/roles'
import type { Hono } from 'hono'
import { createApp } from '@/api/index'

/** Kit-core's unit in `units`: the one that carries the role matrix. */
const coreUnitOf = (units: readonly CoreUnit[]) => {
  const core = units.find(u => u.kind === 'kit' && u.id === KIT_UNIT_IDS.core)
  if (!core) throw new Error('the unit list has no kit-core unit')
  return core
}

export function rolesImplementation(
  name: string,
  matrix?: () => RoleMatrix<string>
): RolesImplementation {
  const db = setupTestDatabase()
  const env = createTestEnv()
  let built: { units: readonly CoreUnit[]; app: Hono<AppEnv> } | null = null
  const host = (): { units: readonly CoreUnit[]; app?: Hono<AppEnv> } => {
    if (!matrix) return { units: testHost.units }
    if (!built) {
      const units = testHost.units.map(u =>
        u.id === KIT_UNIT_IDS.core && u.kind === 'kit' ? createKitCoreUnit(matrix()) : u
      )
      built = { units, app: createApp(units as never) }
    }
    return built
  }
  return {
    name,
    units: () => host().units,
    // The rebuilt core unit carries the matrix, checked as the app's composition checks its own.
    roles: () =>
      matrix ? roleContractsOf(coreUnitOf(host().units).roles) : testHost.contracts.roles,
    database: {
      db,
      organisation: async () => (await createTestTenant(db)).id,
      person: async (tenantId, role) => {
        const user = await createTestUser(db)
        await linkUserToTenant(db, user.id, tenantId, role as never)
        const headers = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
        return { userId: user.id, role, headers }
      },
      send: ({ method, path, headers, json }) => {
        const app = host().app
        return request(
          path,
          { method, ...(headers && { headers }) },
          { env, ...(json !== undefined && { json }), ...(app && { app }) }
        )
      },
    },
  }
}
