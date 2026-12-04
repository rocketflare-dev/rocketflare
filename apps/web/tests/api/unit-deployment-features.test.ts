/**
 * A unit's `deploymentFeatures` reaches every credential's features through the request's unit
 * list: an `environmentGated` flag that `FEATURES_ENABLED` does not name is on wherever an installed
 * unit's own config switches it on — on a cookie session, on an API key, and in the admin list.
 *
 * Registers a fixture flag (and restores the registry after), like `feature-flags.test.ts`, so
 * this file shares the `api` registry.
 */

import {
  bearerHeader,
  createTestApiKey,
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { FEATURE_FLAGS, FEATURE_KEYS, type FeatureDefinition } from '@rocketflare/shared/features'
import type { FeatureName } from '@rocketflare/shared/permissions'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AnyServerPlugin } from '@/plugins/server'

const KEY = 'unit-deployment-fixture' as unknown as FeatureName
const FIXTURE: FeatureDefinition = {
  label: 'Unit deployment fixture',
  description: 'Registered by tests/api/unit-deployment-features.test.ts',
  defaultState: 'on',
  defaultRolloutUnit: 'tenant',
  environmentGated: true,
}

withServerPlugins([
  { shared: { id: 'deploy-fixture' }, deploymentFeatures: () => [KEY] },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

beforeAll(() => {
  ;(FEATURE_FLAGS as Record<string, FeatureDefinition>)[KEY] = FIXTURE
  FEATURE_KEYS.push(KEY)
})

afterAll(() => {
  delete (FEATURE_FLAGS as Record<string, FeatureDefinition>)[KEY]
  FEATURE_KEYS.splice(FEATURE_KEYS.indexOf(KEY), 1)
})

describe("a unit's deployment features", () => {
  it('turn an environment-gated flag on for a cookie session and an API key', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const session = (await json(await request('/auth/session', { headers: cookie }))) as {
      features: string[]
    }
    expect(session.features).toContain(KEY)

    const { key } = await createTestApiKey(db, tenant.id, user.id, { scopes: ['*'] })
    const res = await request('/api/features', { headers: bearerHeader(key) })
    expect(res.status).toBe(200)
    expect(JSON.stringify(await json(res))).toContain(KEY)
  })

  it('show the flag as available in the admin list', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const staff = await createTestGlobalAdmin(db)
    await linkUserToTenant(db, staff.id, tenant.id, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, staff.id, tenant.id))
    const res = await request('/api/admin/feature-flags', { headers: cookie })
    expect(res.status).toBe(200)
    const { items } = (await json(res)) as {
      items: { key: string; availableInEnvironment: boolean }[]
    }
    expect(items.find(f => f.key === KEY)?.availableInEnvironment).toBe(true)
  })

  it('answers 401 without a credential', async () => {
    const res = await request('/api/features')
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ statusCode: 401 })
  })
})
