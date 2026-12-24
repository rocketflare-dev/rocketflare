/**
 * The example sales domain in an app that has an external role: a lead is given to a colleague,
 * never to an outside person, although both hold a membership. In this folder and not among the example's own
 * tests, which may not import what builds a role matrix (`@rocketflare/kit-core`).
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { checkMatrix, kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/roles'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { isMember } from '@rocketflare/kit-examples/example-sales/web/server/leads'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { expect, it } from 'vitest'

const db = setupTestDatabase()

it('gives a lead to a member, never to an outside person', async () => {
  const tenant = await createTestTenant(db)
  const [colleague, outside] = [await createTestUser(db), await createTestUser(db)]
  await linkUserToTenant(db, colleague.id, tenant.id, 'member')
  await linkUserToTenant(db, outside.id, tenant.id, 'fixturePartner' as never)
  const roles = buildRoleContracts({
    fixturePartner: { label: 'Partner', rank: 50, like: 'member', external: true },
  })
  const units = [createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, roles)))]
  const ctx = { db, tenantId: tenant.id, units } as unknown as RequestCtx
  expect(await isMember(ctx, colleague.id)).toBe(true)
  expect(await isMember(ctx, outside.id)).toBe(false)
})
