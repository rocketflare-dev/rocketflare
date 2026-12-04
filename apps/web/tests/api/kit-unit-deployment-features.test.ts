/**
 * A KIT unit's `deploymentFeatures` reach every path that resolves a person's features, because
 * each path is handed the app's whole unit list rather than the installed plugins and domains: a
 * cookie session, an API key, an MCP caller, an agent run's requester, and a new organisation's
 * created hooks. The fixture kit unit is put in front of the kit's own (`[fixture, ...kit.units]`)
 * and the app is built over that list (`createApp(units)`), so the real one is untouched.
 *
 * Registers a fixture flag (and restores the registry after), like `feature-flags.test.ts`, so
 * this file shares the `api` registry.
 */

import { onNoTenant } from '@rocketflare/kit-core/identity/admission'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import { runRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { updateMcpSettings } from '@rocketflare/kit-mcp/internal/settings'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { contracts } from '@rocketflare/shared/contracts'
import { FEATURE_FLAGS, FEATURE_KEYS, type FeatureDefinition } from '@rocketflare/shared/features'
import type { FeatureName } from '@rocketflare/shared/permissions'
import { featureSubject } from '@rocketflare/shared/permissions'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/api/index'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { resolveMcpMember } from '../../../../packages/kit-mcp/src/caller'

vi.stubEnv('TENANCY_MODE', 'multi')

const KEY = 'kit-unit-deployment-fixture' as unknown as FeatureName
const FIXTURE: FeatureDefinition = {
  label: 'Kit unit deployment fixture',
  description: 'Registered by tests/api/kit-unit-deployment-features.test.ts',
  defaultState: 'on',
  defaultRolloutUnit: 'tenant',
  environmentGated: true,
}

/** A kit unit of the test's own: never governed, but its deployment switches the flag on. */
const seen = new Map<string, readonly string[]>()
const fixtureKitUnit: CoreUnit = {
  id: 'kit:deployment-fixture',
  kind: 'kit',
  deploymentFeatures: () => [KEY],
  hooks: {
    onTenantCreated: async (_db, tenant, _userId, features) => {
      seen.set(tenant.id, [...features])
    },
  },
}
const units: readonly CoreUnit[] = [fixtureKitUnit, ...kit.units]
const app = createApp(units as never)

const db = setupTestDatabase()
const logger = createLogger({ level: 'silent' })
// `mcp` ships dark unless the deployment names it; the fixture flag is named by no one but the unit.
const cfg = () =>
  loadConfig(
    createTestEnv({ FEATURES_ENABLED: 'mcp', SIGNUP_MODE: 'open', TENANCY_MODE: 'multi' } as never)
  )

beforeAll(() => {
  ;(FEATURE_FLAGS as Record<string, FeatureDefinition>)[KEY] = FIXTURE
  FEATURE_KEYS.push(KEY)
})

afterAll(() => {
  delete (FEATURE_FLAGS as Record<string, FeatureDefinition>)[KEY]
  FEATURE_KEYS.splice(FEATURE_KEYS.indexOf(KEY), 1)
})

describe("a kit unit's deployment features", () => {
  it('is a kit unit: never governed, and the real list never carried it', () => {
    expect(isGovernedUnit(fixtureKitUnit)).toBe(false)
    expect(kit.units.map(u => u.id)).not.toContain(fixtureKitUnit.id)
  })

  it('reach a cookie session and an API key', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/auth/session', { headers: cookie }, { app })
    expect(res.status).toBe(200)
    expect(((await json(res)) as { features: string[] }).features).toContain(KEY)

    // The real app, over the real list, has no unit switching the flag on.
    const real = (await json(await request('/auth/session', { headers: cookie }))) as {
      features: string[]
    }
    expect(real.features).not.toContain(KEY)

    const { key } = await createTestApiKey(db, tenant.id, user.id, { scopes: ['*'] })
    const viaKey = await request('/api/features', { headers: bearerHeader(key) }, { app })
    expect(viaKey.status).toBe(200)
    expect(JSON.stringify(await json(viaKey))).toContain(KEY)
  })

  it('reach an MCP caller', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    await updateMcpSettings(db, tenant.id, user.id, { enabled: true })
    const member = await resolveMcpMember(db, cfg(), {
      units,
      contracts,
      userId: user.id,
      tenantId: tenant.id,
      sessionId: 'mcp:fixture',
    })
    expect(member?.auth.features).toContain(KEY)
  })

  it("reach an agent run's requester", async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const run = await runRequester(db, cfg(), { units, contracts }, tenant.id, user.id)
    expect(run.can('access', featureSubject(KEY) as never)).toBe(true)
    const without = await runRequester(db, cfg(), kit, tenant.id, user.id)
    expect(without.can('access', featureSubject(KEY) as never)).toBe(false)
  })

  it("reach a new organisation's created hooks", async () => {
    const user = await createTestUser(db)
    const tenantId = await onNoTenant(db, cfg(), user, logger, { units, contracts })
    expect(tenantId).toBeTruthy()
    expect(seen.get(tenantId as string)).toContain(KEY)
  })

  it('answers 401 without a credential', async () => {
    const res = await request('/api/features', {}, { app })
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ statusCode: 401 })
  })
})
