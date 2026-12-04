/**
 * The AI-config rules, tested at the SERVICE layer (`services/ai/configs.ts`), independently of
 * `routes/ai-config.ts`, which an app may rewrite:
 *
 * - every entry point asserts its own CASL action: `read AiConfig` for the list, catalog and
 *   readiness (every member), `manage AiConfig` for the test, a save and a delete (admin+) — a
 *   powerless ability is refused with the route's 403 before anything is read;
 * - a credential never comes back out (`hasCredential`, never `apiKeyEnc` or the key);
 * - a stored key survives a re-save only for the same provider and endpoint;
 * - the scope's default swaps, and the first row in a scope is the default;
 * - the tenant predicate, for a person who is an admin of TWO tenants: the list and a delete by id
 *   stay inside the auth context's tenant;
 * - each write records its activity row through the caller's `defer`, never inline.
 */

import {
  type AiConfigScope,
  aiProviderCatalog,
  aiReadinessFor,
  deleteAiConfig,
  listAiConfigs,
  saveAiConfig,
  testAiConfigAs,
} from '@rocketflare/kit-ai/models/configs'
import {
  type UpsertAiConfigRequest,
  upsertAiConfigRequestSchema,
} from '@rocketflare/kit-contracts/ai/config'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { activityEvents, aiConfigs } from '@/db/schema'
import { kit } from '@/kit'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
const noDefer = () => {}
const quietLogger = { warn: () => {} }

type Actor = AiConfigScope['auth']

function actor(userId: string, role: MembershipRole): Actor {
  return {
    user: { id: userId },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}

const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })

function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    pending: () => work.length,
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}

const anthropic = (label: string, extra: Partial<UpsertAiConfigRequest> = {}) =>
  upsertAiConfigRequestSchema.parse({
    label,
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    apiKey: `sk-ant-${label.toLowerCase()}-0123456789abcdef`,
    ...extra,
  })

let tenantA: string
let tenantB: string
let adminA: Actor
let adminB: Actor
let memberA: Actor

const deps = (
  tenantId: string,
  auth: Actor,
  defer: (fn: () => Promise<unknown>) => void = noDefer
) => ({
  db,
  cfg,
  platform: testPlatform(env),
  tenantId,
  auth,
  defer,
  units: kit.units,
  logger: quietLogger,
  jobs: testPlatform(env).jobs,
  rateLimiter: null,
  clientIp: '203.0.113.1',
})

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  // One person, an admin of both organisations.
  const both = await createTestUser(db)
  await linkUserToTenant(db, both.id, tenantA, 'admin')
  await linkUserToTenant(db, both.id, tenantB, 'admin')
  adminA = actor(both.id, 'admin')
  adminB = actor(both.id, 'admin')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantA, 'member')
  memberA = actor(member.id, 'member')
})

describe('the CASL action, per entry point', () => {
  const calls: Array<[string, (auth: Actor) => Promise<unknown>]> = [
    ['listAiConfigs', auth => listAiConfigs({ db, tenantId: tenantA, auth })],
    ['aiProviderCatalog', async auth => aiProviderCatalog(auth, cfg)],
    ['aiReadinessFor', auth => aiReadinessFor(deps(tenantA, auth))],
    [
      'testAiConfigAs',
      auth => testAiConfigAs(deps(tenantA, auth), { configId: crypto.randomUUID() }),
    ],
    ['saveAiConfig', auth => saveAiConfig(deps(tenantA, auth), anthropic('Refused'))],
    ['deleteAiConfig', auth => deleteAiConfig(deps(tenantA, auth), 'not-a-uuid')],
  ]
  for (const [name, call] of calls) {
    it(`${name}: 403 for an ability that grants nothing, before anything else`, async () => {
      await expect(call(powerless(adminA))).rejects.toMatchObject({
        statusCode: 403,
        code: 'forbidden',
      })
    })
  }

  it('a member may read but never test, save or delete', async () => {
    await expect(listAiConfigs({ db, tenantId: tenantA, auth: memberA })).resolves.toBeDefined()
    expect(aiProviderCatalog(memberA, cfg).items.length).toBeGreaterThan(0)
    await expect(aiReadinessFor(deps(tenantA, memberA))).resolves.toBeDefined()
    for (const call of [
      () => testAiConfigAs(deps(tenantA, memberA), { configId: crypto.randomUUID() }),
      () => saveAiConfig(deps(tenantA, memberA), anthropic('Member')),
      () => deleteAiConfig(deps(tenantA, memberA), crypto.randomUUID()),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 403 })
    }
    expect(
      await db
        .select()
        .from(aiConfigs)
        .where(and(eq(aiConfigs.tenantId, tenantA), eq(aiConfigs.label, 'Member')))
    ).toEqual([])
  })
})

describe('a credential never comes back out', () => {
  it('save and list answer hasCredential, never the key or its ciphertext', async () => {
    const saved = await saveAiConfig(deps(tenantA, adminA), anthropic('Keyed'))
    expect(saved.created).toBe(true)
    expect(saved.config.hasCredential).toBe(true)
    const listed = await listAiConfigs({ db, tenantId: tenantA, auth: memberA })
    const all = JSON.stringify({ saved, listed })
    expect(all).not.toContain('sk-ant-keyed')
    expect(all).not.toContain('apiKeyEnc')
    const [row] = await db.select().from(aiConfigs).where(eq(aiConfigs.id, saved.config.id))
    expect(row?.apiKeyEnc).toBeTruthy()
    expect(all).not.toContain(row?.apiKeyEnc ?? '<none>')
  })

  it('a re-save without a key keeps it only for the same provider and endpoint', async () => {
    await saveAiConfig(deps(tenantA, adminA), anthropic('Kept'))
    const { apiKey: _drop, ...withoutKey } = anthropic('Kept')
    const resaved = await saveAiConfig(deps(tenantA, adminA), withoutKey)
    expect(resaved).toMatchObject({ created: false, config: { hasCredential: true } })
    // A new endpoint without the key again: refused, and the stored key is untouched.
    await expect(
      saveAiConfig(deps(tenantA, adminA), { ...withoutKey, baseUrl: 'https://elsewhere.example' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'api_key_required' })
    const [row] = await db
      .select()
      .from(aiConfigs)
      .where(and(eq(aiConfigs.tenantId, tenantA), eq(aiConfigs.label, 'Kept')))
    expect(row).toMatchObject({ baseUrl: null })
    expect(row?.apiKeyEnc).toBeTruthy()
  })
})

describe('the default and the tenant predicate', () => {
  it('the first row in a scope is the default; isDefault moves it', async () => {
    const tenant = (await createTestTenant(db)).id
    const first = await saveAiConfig(deps(tenant, adminA), anthropic('First'))
    expect(first.config.isDefault).toBe(true)
    const second = await saveAiConfig(
      deps(tenant, adminA),
      anthropic('Second', { isDefault: true })
    )
    expect(second.config.isDefault).toBe(true)
    const { items } = await listAiConfigs({ db, tenantId: tenant, auth: adminA })
    expect(items.map(i => [i.label, i.isDefault])).toEqual([
      ['First', false],
      ['Second', true],
    ])
  })

  it("an admin of two tenants: A's list never carries B's row, and A cannot delete it", async () => {
    const inB = await saveAiConfig(deps(tenantB, adminB), anthropic('Only in B'))
    const listA = await listAiConfigs({ db, tenantId: tenantA, auth: adminA })
    expect(listA.items.map(i => i.id)).not.toContain(inB.config.id)
    expect(listA.items.every(i => i.tenantId === tenantA)).toBe(true)
    expect(listA.total).toBe(listA.items.length)
    await expect(deleteAiConfig(deps(tenantA, adminA), inB.config.id)).rejects.toMatchObject({
      statusCode: 404,
      message: 'AI config not found',
    })
    expect(await db.select().from(aiConfigs).where(eq(aiConfigs.id, inB.config.id))).toHaveLength(1)
  })
})

describe('activity rows go through the caller defer', () => {
  it('create, update and delete each record one row, after the work', async () => {
    const tenant = (await createTestTenant(db)).id
    const work = collectingDefer()
    const created = await saveAiConfig(deps(tenant, adminA, work.defer), anthropic('Audited'))
    await saveAiConfig(
      deps(tenant, adminA, work.defer),
      anthropic('Audited', { model: 'claude-opus-4-1' })
    )
    await deleteAiConfig(deps(tenant, adminA, work.defer), created.config.id)
    expect(work.pending()).toBe(3)
    const rows = () =>
      db
        .select({
          type: activityEvents.type,
          subjectId: activityEvents.subjectId,
          userId: activityEvents.userId,
        })
        .from(activityEvents)
        .where(eq(activityEvents.tenantId, tenant))
    expect(await rows()).toEqual([])
    await work.flush()
    expect((await rows()).map(r => r.type).sort()).toEqual([
      'ai_config.created',
      'ai_config.deleted',
      'ai_config.updated',
    ])
    expect(
      (await rows()).every(r => r.subjectId === created.config.id && r.userId === adminA.user.id)
    ).toBe(true)
  })
})
