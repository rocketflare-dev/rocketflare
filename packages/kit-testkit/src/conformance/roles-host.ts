/**
 * The roles conformance suite's implementation (`./roles.ts`): the app as it is composed, read
 * through the test kit (`testHost`). What the roles kit check (`checks/api/roles-conformance`)
 * hands the suite. The database half makes people at any role, each with a browser session, on the test
 * database. The suite's own proof over other matrices is the test kit's
 * (`packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts`).
 */

import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '../fixtures/auth'
import { createTestEnv } from '../fixtures/bindings'
import { setupTestDatabase } from '../fixtures/db'
import { testHost } from '../fixtures/entry-points'
import { request } from '../fixtures/request'
import type { RolesImplementation } from './roles'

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
