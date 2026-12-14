/**
 * A role that runs ahead of rollout (`RoleContractOptions.aheadOfRollout`), end to end through the
 * kit's three member paths: the cookie session, a Bearer key (`tenantAuthContext`) and an
 * off-request member (`memberAbility`). The "app" declares `fixtureTester`, a copy of `member`, and
 * puts it in the cohort; the kit's own app has no cohort, so its member is the control.
 *
 * It registers its OWN flag, `off` by default with no row, so only the cohort can see it; the
 * organisation's override still decides (`ahead-of-rollout.test.ts` in kit-contracts holds the
 * whole order).
 */

import { createApp } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import { featureFlags, tenantFeatureOverrides } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { FEATURE_FLAGS, FEATURE_KEYS, type FeatureDefinition } from '@kit-app/shared/features'
import type { FeatureName } from '@kit-app/shared/permissions'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestApiKey,
  createTestGlobalAdmin,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { kitRoles, type RoleMatrix, withAppRoles } from '../../src/permissions/internal'
import { memberAbility } from '../../src/permissions/internal/member-ability'
import { createKitCoreUnit } from '../../src/unit'
import { KIT_UNIT_IDS } from '../../src/units/units'

vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())

const KEY = 'roles-ahead-of-rollout-fixture' as unknown as FeatureName
const FIXTURE: FeatureDefinition = {
  label: 'Ahead-of-rollout fixture',
  description: 'Registered by tests/api/roles-ahead-of-rollout.test.ts',
  defaultState: 'off',
  defaultRolloutUnit: 'tenant',
  environmentGated: false,
}

/** The app's declaration: one added role, and it alone in the cohort. */
const ROLES = buildRoleContracts(
  { fixtureTester: { label: 'Tester', rank: 100, like: 'member' } },
  { aheadOfRollout: ['fixtureTester'] }
)
const MATRIX: RoleMatrix<string> = withAppRoles(kitRoles, ROLES)
const UNITS = kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(MATRIX) : u))
const app = createApp(UNITS as never)
const host = { units: UNITS, contracts: kit.contracts }

let tenantId: string
let testerId: string
let memberId: string
let testerCookie: Record<string, string>
let memberCookie: Record<string, string>
let testerKey: string
let adminCookie: Record<string, string>

const featuresFor = async (headers: Record<string, string>, path = '/auth/session') => {
  const res = await request(path, { headers }, { app })
  expect(res.status).toBe(200)
  return (await json<{ features: string[] }>(res)).features
}

const resetFlag = async () => {
  await db.delete(tenantFeatureOverrides).where(eq(tenantFeatureOverrides.flagKey, KEY))
  await db.delete(featureFlags).where(eq(featureFlags.key, KEY))
}

beforeAll(async () => {
  ;(FEATURE_FLAGS as Record<string, FeatureDefinition>)[KEY] = FIXTURE
  FEATURE_KEYS.push(KEY)
  tenantId = (await createTestTenant(db)).id
  const tester = await createTestUser(db)
  await linkUserToTenant(db, tester.id, tenantId, 'fixtureTester' as never)
  testerId = tester.id
  testerCookie = sessionCookieHeader(await createTestSession(db, tester.id, tenantId))
  testerKey = (await createTestApiKey(db, tenantId, tester.id)).key
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  memberId = member.id
  memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenantId))
  const staff = await createTestGlobalAdmin(db)
  adminCookie = sessionCookieHeader(await createTestSession(db, staff.id))
})

afterAll(async () => {
  await resetFlag()
  delete (FEATURE_FLAGS as Record<string, FeatureDefinition>)[KEY]
  FEATURE_KEYS.splice(FEATURE_KEYS.indexOf(KEY), 1)
})

describe('a role ahead of rollout', () => {
  it('sees an off flag on every member path; a member does not', async () => {
    await resetFlag()
    expect(await featuresFor(testerCookie)).toContain(KEY)
    expect(await featuresFor({ Authorization: `Bearer ${testerKey}` }, '/api/features')).toContain(
      KEY
    )
    const offRequest = async (userId: string) =>
      (await memberAbility(db, cfg, host, tenantId, userId))?.can('access', `Feature:${KEY}`)
    expect(await offRequest(testerId)).toBe(true)
    expect(await featuresFor(memberCookie)).not.toContain(KEY)
    expect(await offRequest(memberId)).toBe(false)
  })

  it("never runs past the organisation's override", async () => {
    await resetFlag()
    const patched = await request(
      `/api/admin/feature-flags/${KEY}`,
      { method: 'PATCH', headers: adminCookie },
      { json: { state: 'off' } }
    )
    expect(patched.status).toBe(200)
    const overridden = await request(
      `/api/admin/feature-flags/${KEY}/overrides/${tenantId}`,
      { method: 'PUT', headers: adminCookie },
      { json: { enabled: false } }
    )
    expect(overridden.status).toBe(204)
    expect(await featuresFor(testerCookie)).not.toContain(KEY)
  })
})
