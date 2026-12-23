/**
 * `requireFeature` for a session with NO organisation. Such a session has no features at all, so
 * the gate used to answer 404 `feature_disabled` where every other tenant-scoped route answers 403
 * `no_tenant` — and the UI, which routes on `no_tenant`, read a missing surface instead. Found in
 * the field. A feature this deployment does not ship (`FEATURES_DISABLED`, or an environment-gated
 * one not in `FEATURES_ENABLED`) stays a 404 for everyone.
 */

import { contracts } from '@kit-app/shared/contracts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it, vi } from 'vitest'

vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()

async function tenantless() {
  const user = await createTestUser(db)
  return sessionCookieHeader(await createTestSession(db, user.id))
}

describe('requireFeature with no organisation selected', () => {
  it('answers 403 no_tenant on a feature this deployment ships', async () => {
    const res = await request('/api/knowledge/facts', { headers: await tenantless() })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: ERROR_CODES.noTenant })
  })

  it('stays 404 feature_disabled on a feature this deployment does not ship', async () => {
    const env = createTestEnv({ FEATURES_DISABLED: 'mcp' } as never)
    const res = await request('/api/mcp/settings', { headers: await tenantless() }, { env })
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.featureDisabled })
  })

  it('a member whose organisation has the feature off still gets 404 feature_disabled', async () => {
    // The highest role the app does not run ahead of rollout (`aheadOfRollout` on its role
    // contracts; none in the kit, so the owner there): one in that cohort sees the flag on.
    const role =
      (['owner', 'admin', 'member'] as const).find(
        r => !runsAheadOfRolloutIn(contracts.roles, r)
      ) ?? 'member'
    const { user, tenant } = await createTestTenantWithUser(db, role)
    const token = await createTestSession(db, user.id, tenant.id)
    const res = await request('/api/knowledge/facts', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.featureDisabled })
  })
})
