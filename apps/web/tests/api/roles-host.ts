/**
 * The roles conformance suite's implementation (`@testkit/conformance/roles`): the app as it is
 * composed. The database half makes people at any role, each with a browser session, on the test
 * database. The suite's own proof over other matrices is the test kit's
 * (`packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts`).
 */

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

export function rolesImplementation(name: string): RolesImplementation {
  const db = setupTestDatabase()
  const env = createTestEnv()
  return {
    name,
    units: () => testHost.units,
    roles: () => testHost.contracts.roles,
    database: {
      db,
      organisation: async () => (await createTestTenant(db)).id,
      person: async (tenantId, role) => {
        const user = await createTestUser(db)
        await linkUserToTenant(db, user.id, tenantId, role as never)
        const headers = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
        return { userId: user.id, role, headers }
      },
      send: ({ method, path, headers, json }) =>
        request(
          path,
          { method, ...(headers && { headers }) },
          { env, ...(json !== undefined && { json }) }
        ),
    },
  }
}
