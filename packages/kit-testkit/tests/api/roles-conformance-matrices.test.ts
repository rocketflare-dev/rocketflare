/**
 * The roles conformance suite (`@testkit/conformance/roles`) holds for matrices an app may compose,
 * each built the way an app's `src/kit.ts` builds its own (no kit file edited) and served by an app
 * built over those units:
 *
 * - the kit's default cells;
 * - a member who may only chat (one agent, their own runs, no document writes, four roster
 *   fields, no AI settings);
 * - admins who administer without reading (`seesAllRows` off, the member's own-runs cell);
 * - an added role (`fixtureAuditor`, like member, reading every run, adding no document).
 *
 * The suite derives every expectation from the matrix it is handed, so the same rules pass under
 * all four. That is what lets an app change its matrix and edit no kit test. This is the suite's
 * own proof, so it lives with the suite; every app runs it over its own matrix (the roles kit
 * check, `checks/api/roles-conformance.test.ts`).
 */

import { createApp } from '@kit-app/api/index'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import {
  actorRef,
  kitRoles,
  type RoleMatrix,
  roleContractsOf,
  withAppRoles,
  withCells,
  withProperties,
} from '@rocketflare/kit-core/permissions/roles'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import type { Hono } from 'hono'
import { describeRoles, type RolesImplementation } from '../../src/conformance/roles'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '../../src/fixtures/auth'
import { createTestEnv } from '../../src/fixtures/bindings'
import { setupTestDatabase } from '../../src/fixtures/db'
import { testHost } from '../../src/fixtures/entry-points'
import { request } from '../../src/fixtures/request'

/**
 * The checkout's units with kit-core's rebuilt from `matrix`, as an app's `src/kit.ts` would
 * compose it, served by an app built over them; the database half makes people at any role, each
 * with a browser session, on the test database.
 */
function rolesImplementation(name: string, matrix: () => RoleMatrix<string>): RolesImplementation {
  const db = setupTestDatabase()
  const env = createTestEnv()
  let built: { units: readonly CoreUnit[]; app: Hono<AppEnv> } | null = null
  const host = () => {
    if (!built) {
      const units = testHost.units.map(u =>
        u.id === KIT_UNIT_IDS.core && u.kind === 'kit' ? createKitCoreUnit(matrix()) : u
      )
      built = { units, app: createApp(units as never) }
    }
    return built
  }
  const coreUnit = () => {
    const core = host().units.find(u => u.kind === 'kit' && u.id === KIT_UNIT_IDS.core)
    if (!core) throw new Error('the unit list has no kit-core unit')
    return core
  }
  return {
    name,
    units: () => host().units,
    roles: () => roleContractsOf(coreUnit().roles),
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
          { env, ...(json !== undefined && { json }), app: host().app }
        ),
    },
  }
}

const me = actorRef('userId')
/** The kit's cells, with whatever roles the app itself declares. */
const kitDefault = (): RoleMatrix<string> => withAppRoles(kitRoles, testHost.contracts.roles)

describeRoles(rolesImplementation("the kit's default matrix", kitDefault))

describeRoles(
  rolesImplementation('a member who may only chat', () =>
    withCells(kitDefault(), 'member', {
      AgentRun: [
        { actions: ['create'], when: { agentKey: 'probe-agent' } },
        { actions: ['read', 'update'], when: { requestedByUserId: me } },
      ],
      Document: ['read'],
      TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'role', 'avatarUrl'] }],
      AiConfig: [],
    })
  )
)

describeRoles(
  rolesImplementation('admins who administer without reading', () =>
    withCells(withProperties(kitDefault(), 'admin', { seesAllRows: false }), 'admin', {
      AgentRun: kitRoles.roles.member.cells.AgentRun,
    })
  )
)

describeRoles(
  rolesImplementation('an added role', () => {
    const roles = buildRoleContracts({
      fixtureAuditor: { label: 'Auditor', rank: 120, like: 'member' },
    })
    return withCells(withAppRoles(kitRoles, roles), 'fixtureAuditor', {
      AgentRun: [
        { actions: ['create', 'read'] },
        { actions: ['manage'], when: { requestedByUserId: me } },
      ],
      Document: ['read'],
    })
  })
)
