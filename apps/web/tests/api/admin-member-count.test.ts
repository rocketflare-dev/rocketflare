/**
 * The global admin console's member count reads the app's matrix: a membership counts when its
 * role `countsAsMember` there — the kit's support does not, an added role does unless the app says
 * otherwise — and a stored role the matrix no longer holds still counts, as it always did.
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { getAdminTenantAs } from '@rocketflare/kit-core/admin/admin-console'
import { getAdminTenant } from '@rocketflare/kit-core/admin/internal/admin'
import { buildAbility, kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { beforeAll, describe, expect, it } from 'vitest'
import { tenantUsers } from '@/db/schema'

const db = setupTestDatabase()

/** The kit's matrix with two added roles: one that counts as a member, one that does not. */
const withAdded = withAppRoles(
  kitRoles,
  buildRoleContracts({
    fixtureReviewer: { label: 'Reviewer', rank: 150, like: 'member' },
    fixtureGuest: { label: 'Guest', rank: 50, like: 'member', countsAsMember: false },
  })
)

let tenantId: string
let admin: string
beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  admin = (await createTestUser(db, { isGlobalAdmin: true })).id
  for (const role of ['owner', 'member', 'support'] as const) {
    await linkUserToTenant(db, (await createTestUser(db)).id, tenantId, role)
  }
  for (const role of ['fixtureReviewer', 'fixtureGuest']) {
    const userId = (await createTestUser(db)).id
    await db.insert(tenantUsers).values({ tenantId, userId, role: role as never })
  }
})

const cfg = () => testHost.config(createTestEnv() as never)

describe('the admin console member count', () => {
  it("counts the roles that count as members in the app's matrix", async () => {
    // owner, member, fixtureReviewer: support and fixtureGuest are not the organisation's people.
    expect((await getAdminTenant(db, cfg(), tenantId, admin, withAdded)).memberCount).toBe(3)
  })

  it('still counts a stored role the matrix does not hold', async () => {
    // The kit's matrix knows neither added role: only support is left out.
    expect((await getAdminTenant(db, cfg(), tenantId, admin, kitRoles)).memberCount).toBe(4)
  })

  it("reads the matrix the global admin's ability was compiled from", async () => {
    const units = testHost.units.map(u =>
      u.id === KIT_UNIT_IDS.core && u.kind === 'kit' ? createKitCoreUnit(withAdded) : u
    )
    const ability = buildAbility({ role: null, isGlobalAdmin: true, features: [] }, units)
    const detail = await getAdminTenantAs(
      {
        db,
        cfg: cfg(),
        auth: { isGlobalAdmin: true, user: { id: admin } as never, actor: null as never, ability },
      },
      tenantId
    )
    expect(detail.memberCount).toBe(3)
  })
})
