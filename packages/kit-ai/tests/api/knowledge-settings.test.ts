// @vitest-isolate
/**
 * Settings → Knowledge (`/api/ai/knowledge`): an organisation's admin turns facts on and off for
 * that organisation only, and never against whoever runs the app.
 */
import { loadConfig } from '@kit-app/config'
import { tenantFeatureOverrides } from '@kit-app/db/schema'
import {
  type KnowledgeSettings,
  knowledgeSettingsSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-settings'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { knowledgeSettingsAs } from '../../src/knowledge/settings'
import { recordUsage } from '../../src/spend/usage'

vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const KEY = 'knowledge-facts'
type Headers = Record<string, string>

async function org() {
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const cookie = async (userId: string) =>
    sessionCookieHeader(await createTestSession(db, userId, tenant.id))
  return { tenantId: tenant.id, admin: await cookie(user.id), member: await cookie(member.id) }
}

const get = (headers: Headers) => request('/api/ai/knowledge', { headers })
const put = (headers: Headers, enabled: boolean) =>
  request('/api/ai/knowledge/facts', { method: 'PUT', headers }, { json: { enabled } })
const settings = async (res: Response): Promise<KnowledgeSettings> => {
  expect(res.status).toBe(200)
  return knowledgeSettingsSchema.parse(await json(res))
}
const features = async (headers: Headers) =>
  (await json<{ features: string[] }>(await request('/auth/session', { headers }))).features

/**
 * Admin → Feature flags, for everyone. Said here and not in the table, whose row every test file
 * running beside this one reads.
 */
const admin = vi.hoisted(() => ({ state: 'on' as 'on' | 'off' }))
vi.mock('@rocketflare/kit-core/features/internal/resolve', async original => {
  const real = await original<typeof import('@rocketflare/kit-core/features/internal/resolve')>()
  type Rows = Parameters<typeof real.resolveFeatures>[2]
  const stated = (rows: Rows): Rows => {
    const own = rows.find(row => row.key === 'knowledge-facts')
    return [
      ...rows.filter(row => row !== own),
      {
        key: 'knowledge-facts',
        rolloutPercent: 0,
        rolloutUnit: 'tenant',
        override: null,
        ...own,
        state: admin.state,
      },
    ]
  }
  return {
    ...real,
    resolveFeatures: (...[cfg, host, rows, subject]: Parameters<typeof real.resolveFeatures>) =>
      real.resolveFeatures(cfg, host, stated(rows), subject),
    optedOutFeatures: (...[cfg, host, rows, subject]: Parameters<typeof real.optedOutFeatures>) =>
      real.optedOutFeatures(cfg, host, stated(rows), subject),
  }
})
beforeEach(() => {
  admin.state = 'on'
})

async function platformOverride(tenantId: string, enabled: boolean) {
  const staff = await createTestGlobalAdmin(db)
  const { tenant } = await createTestTenantWithUser(db, 'owner')
  await linkUserToTenant(db, staff.id, tenant.id, 'owner')
  const headers = sessionCookieHeader(await createTestSession(db, staff.id, tenant.id))
  const res = await request(
    `/api/admin/feature-flags/${KEY}/overrides/${tenantId}`,
    { method: 'PUT', headers },
    { json: { enabled } }
  )
  expect(res.status).toBe(204)
}

describe('the organisation’s switch for facts', () => {
  it('an admin turns facts off for their organisation, its members included, and on again', async () => {
    const mine = await org()
    const other = await org()
    expect((await settings(await get(mine.admin))).facts).toMatchObject({
      enabled: true,
      decidedBy: 'organisation',
    })
    expect((await settings(await put(mine.admin, false))).facts).toMatchObject({
      enabled: false,
      decidedBy: 'organisation',
    })
    expect(await features(mine.member)).not.toContain(KEY)
    expect(await features(other.admin)).toContain(KEY)
    // Off by their own choice, the page still answers: it is where they turn it on again.
    expect((await get(mine.admin)).status).toBe(200)
    expect((await settings(await put(mine.admin, true))).facts.enabled).toBe(true)
    expect(await features(mine.member)).toContain(KEY)
  })

  it.each(['everyone', 'this organisation'])('off in Admin for %s: no settings, 404', async who => {
    const mine = await org()
    if (who === 'everyone') admin.state = 'off'
    else await platformOverride(mine.tenantId, false)
    for (const res of [await get(mine.admin), await put(mine.admin, true)]) {
      expect(res.status).toBe(404)
      expect(await json(res)).toMatchObject({ code: 'feature_disabled' })
    }
    expect(await features(mine.admin)).not.toContain(KEY)
  })

  it('a member reads and changes nothing: 403', async () => {
    const mine = await org()
    expect((await get(mine.member)).status).toBe(403)
    expect((await put(mine.member, false)).status).toBe(403)
    expect(await features(mine.member)).toContain(KEY)
  })

  it('a global admin’s on stands: 409, and nothing written', async () => {
    const mine = await org()
    await settings(await put(mine.admin, false))
    await platformOverride(mine.tenantId, true)
    expect((await settings(await get(mine.admin))).facts).toMatchObject({
      enabled: true,
      decidedBy: 'platform',
    })
    const refused = await put(mine.admin, false)
    expect(refused.status).toBe(409)
    expect(await json(refused)).toMatchObject({ code: 'feature_not_yours_to_set' })
    const row = await db.query.tenantFeatureOverrides.findFirst({
      where: and(
        eq(tenantFeatureOverrides.tenantId, mine.tenantId),
        eq(tenantFeatureOverrides.flagKey, KEY)
      ),
    })
    expect(row).toMatchObject({ enabled: true, source: 'platform' })
  })

  it('a deployment without facts has no settings for them', async () => {
    const mine = await org()
    const env = createTestEnv({ FEATURES_DISABLED: KEY })
    const read = await request('/api/ai/knowledge', { headers: mine.admin }, { env })
    expect(read.status).toBe(404)
  })
})

describe('an app without the knowledge base', () => {
  it('answers 404', async () => {
    const mine = await org()
    const { user } = await createTestTenantWithUser(db, 'owner')
    const scope = {
      db,
      cfg: loadConfig(createTestEnv()),
      platform: testPlatform(createTestEnv()),
      host: { ...testHost, units: testHost.units.filter(u => u.id !== 'kit:knowledge') },
      tenantId: mine.tenantId,
      auth: { ability: { can: () => true }, user } as never,
    }
    await expect(knowledgeSettingsAs(scope)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('what facts cost', () => {
  it('counts this organisation’s reading only, and names the calls with no known price', async () => {
    const mine = await org()
    const other = await org()
    const spend = (tenantId: string, feature: string, costMicrocents: number | null) =>
      recordUsage(db, {
        tenantId,
        feature,
        provider: 'openai',
        model: 'no-known-price',
        usage: { inputTokens: 10, outputTokens: 5 },
        ...(costMicrocents === null ? {} : { costMicrocents }),
      })
    await spend(mine.tenantId, 'knowledge.extraction', null)
    await spend(other.tenantId, 'knowledge.extraction', null)
    await spend(mine.tenantId, 'chat', null)
    expect((await settings(await get(mine.admin))).spend).toMatchObject({
      factsLast30DaysMicrocents: null,
      factsUnpricedCalls: 1,
      knowledgeTodayMicrocents: 0,
    })
  })
})
