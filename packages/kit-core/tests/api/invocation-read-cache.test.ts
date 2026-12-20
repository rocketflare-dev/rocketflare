/**
 * The invocation read cache (`src/db/internal/request-memo.ts`), begun by the platform's opener
 * (`cloudflareDatabase`) on every invocation's own client, over the facts every invocation reads:
 *
 * - a signed-in request reads the session's one query and nothing else for the tenant's status,
 *   flags and unit settings, and sends no touch inside the hour (counted, not timed);
 * - a job message reads the tenant's status, flags and unit settings once for the tenant check,
 *   the unit check and the enqueuer's grant together, and each message of a batch reads its own;
 * - within an invocation a write the invocation makes is seen by its later reads (each writer
 *   forgets), a write somebody else makes is not, and the next invocation reads afresh;
 * - two organisations never share an answer; a membership is always read live.
 *
 * The kill switch alone is `unit-switch-request-memo.test.ts`; the AI resolution is kit-ai's
 * `ai-resolution-invocation-cache.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { tenants, tenantUsers, userSessions } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { CoreJobType, JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  setTestFeature,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  testContractsMiddleware,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { statementRecorder, statementsOn } from '@rocketflare/kit-testkit/fixtures/statements'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { setTenantSuspended } from '../../src/admin/internal/admin'
import {
  clearTenantOverride,
  listFeatureFlagRows,
  setTenantOverride,
  updateFeatureFlag,
} from '../../src/features/internal/features'
import { authMiddleware } from '../../src/http/middleware/auth'
import { configMiddleware } from '../../src/http/middleware/config'
import { databaseMiddleware } from '../../src/http/middleware/database'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { createRouter } from '../../src/http/router'
import { applyIdentityEvent, reconcileIdpClaims } from '../../src/identity/idp/internal/idp-tenancy'
import type { JobContext } from '../../src/jobs/internal/consumer'
import { processJobsBatch } from '../../src/jobs/internal/consumer'
import { buildJobEnvelope } from '../../src/jobs/internal/producer'
import type { Logger } from '../../src/observability/logger'
import { isUnitOff, listDomainSettings } from '../../src/org/internal/domain-settings'
import { tenantStatusOf } from '../../src/org/internal/tenant-status'
import { deleteTenant, updateTenant } from '../../src/org/tenants'
import { memberAbility } from '../../src/permissions/internal/member-ability'
import type { CoreUnit } from '../../src/units/units'

const db = setupTestDatabase()
const env = createTestEnv()
const config = loadConfig(env)

/** The platform's own opener, its client's statements recorded. */
function recordedOpener() {
  const { instrument, statements } = statementRecorder()
  return {
    statements,
    open: () => cloudflareDatabase(env, config, registeredSchema, { instrument }),
  }
}

/** One invocation's handle (the platform's opener), closed after `fn`. */
async function inInvocation<T>(fn: (invocationDb: typeof db) => Promise<T>): Promise<T> {
  const handle = cloudflareDatabase(env, config, registeredSchema)
  try {
    return await fn(handle.db as typeof db)
  } finally {
    await handle.close()
  }
}

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const HOUR_AGO = () => new Date(Date.now() - 2 * 60 * 60 * 1000)

describe('a signed-in request', () => {
  let opener = recordedOpener()
  const app = createRouter()
  app.onError(errorHandler)
  app.use(
    '*',
    configMiddleware(loadConfig),
    databaseMiddleware(() => opener.open()),
    testUnitsMiddleware,
    testContractsMiddleware
  )
  app.use('/probe', authMiddleware)
  // What routes, doors and services read of the organisation on every request.
  app.get('/probe', async c => {
    const requestDb = c.get('db')
    const tenantId = c.get('auth')?.tenantId as string
    const [status, offA, offB, settings, flags] = await Promise.all([
      tenantStatusOf(requestDb, tenantId),
      isUnitOff(requestDb, tenantId, 'cache-probe-a'),
      isUnitOff(requestDb, tenantId, 'cache-probe-b'),
      listDomainSettings(requestDb, tenantId),
      listFeatureFlagRows(requestDb, tenantId),
    ])
    return c.json({ status: status?.status, offA, offB, settings: settings.length, flags })
  })

  async function signedIn() {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const token = await createTestSession(db, user.id, tenant.id)
    return { tenantId: tenant.id, userId: user.id, cookie: sessionCookieHeader(token) }
  }

  async function probe(cookie: Record<string, string>) {
    opener = recordedOpener()
    const res = await request('/probe', { headers: cookie }, { app, env })
    expect(res.status).toBe(200)
    return { body: await json<{ status: string }>(res), statements: opener.statements }
  }

  it('reads the session once and the organisation from it: one statement in all', async () => {
    const { tenantId, cookie } = await signedIn()
    // Used within the hour: nothing to record.
    await db.update(tenants).set({ lastAccessedAt: new Date() }).where(eq(tenants.id, tenantId))
    const { body, statements } = await probe(cookie)
    expect(body.status).toBe('active')
    expect(statements).toHaveLength(1)
    expect(statements[0]).toContain('user_sessions')
  })

  it('records a use past the hour once each, and reads nothing more', async () => {
    const { tenantId, userId, cookie } = await signedIn()
    await db
      .update(userSessions)
      .set({ lastSeenAt: HOUR_AGO() })
      .where(eq(userSessions.userId, userId))
    await db.update(tenants).set({ lastAccessedAt: HOUR_AGO() }).where(eq(tenants.id, tenantId))
    const { statements } = await probe(cookie)
    expect(statements).toHaveLength(3)
    expect(statements.filter(s => /^update "user_sessions"/.test(s))).toHaveLength(1)
    expect(statements.filter(s => /^update "tenants"/.test(s))).toHaveLength(1)
    // The next request inside the hour touches nothing.
    expect((await probe(cookie)).statements).toHaveLength(1)
  })
})

describe('a job message', () => {
  /** `chat.compact` for `tenantId`, stamped as `userId` acting in it. */
  function stampedJob(tenantId: string, userId: string): JobEnvelope {
    const job = buildJobEnvelope({
      type: 'chat.compact',
      payload: { tenantId, conversationId: crypto.randomUUID() },
    } as never)
    return { ...job, actor: { kind: 'person', userId, via: 'session', tenantId } } as JobEnvelope
  }

  async function consume(envelopes: JobEnvelope[], onRun?: (ctx: JobContext) => Promise<void>) {
    const opener = recordedOpener()
    const ran: JobContext[] = []
    const spy = {
      id: 'cache-spy',
      kind: 'kit',
      jobHandlers: {
        ['chat.compact' as CoreJobType]: async (_job: JobEnvelope, ctx: JobContext) => {
          ran.push(ctx)
          await onRun?.(ctx)
        },
      },
    } as unknown as CoreUnit
    const messages = envelopes.map(body => ({
      id: crypto.randomUUID(),
      timestamp: new Date(),
      body,
      attempts: 1,
      ack: vi.fn(),
      retry: vi.fn(),
    }))
    await processJobsBatch(
      { queue: 'rocketflare-jobs', messages, ackAll: vi.fn(), retryAll: vi.fn() } as never,
      {
        env,
        config,
        logger: fakeLogger(),
        platform: testPlatform(env),
        units: [...kit.units, spy],
        contracts: kit.contracts,
        createDb: opener.open,
      }
    )
    return { ran, messages, statements: opener.statements }
  }

  it('reads the tenant status, its flags and its unit settings once for the whole prelude', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'admin')
    const { ran, statements } = await consume([stampedJob(tenant.id, user.id)], async ctx => {
      // The handler's own reads of the same facts cost nothing more.
      await tenantStatusOf(ctx.db, tenant.id)
      await listFeatureFlagRows(ctx.db, tenant.id)
    })
    expect(ran).toHaveLength(1)
    expect(ran[0]?.actor).toMatchObject({ kind: 'person', userId: user.id })
    expect(statementsOn(statements, 'tenants', 'from')).toBe(1)
    expect(statementsOn(statements, 'domain_settings', 'from')).toBe(1)
    expect(statementsOn(statements, 'feature_flags', 'from')).toBe(1)
  })

  it('gives each message of a batch its own cache: nothing read for one serves another', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'admin')
    const { ran, statements } = await consume([
      stampedJob(tenant.id, user.id),
      stampedJob(tenant.id, user.id),
    ])
    expect(ran).toHaveLength(2)
    expect(statementsOn(statements, 'tenants', 'from')).toBe(2)
    expect(statementsOn(statements, 'feature_flags', 'from')).toBe(2)
  })

  it('a message after a suspension reads it: the earlier message’s answer is not kept', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'admin')
    expect((await consume([stampedJob(tenant.id, user.id)])).ran).toHaveLength(1)
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id))
    const second = await consume([stampedJob(tenant.id, user.id)])
    expect(second.ran).toHaveLength(0)
    expect(second.messages[0]?.ack).toHaveBeenCalledTimes(1)
  })
})

describe('within one invocation', () => {
  it('the tenant status: its own suspension is seen, somebody else’s is not until the next', async () => {
    const tenant = await createTestTenant(db)
    const admin = await createTestUser(db)
    const seen = await inInvocation(async invocationDb => {
      const before = (await tenantStatusOf(invocationDb, tenant.id))?.status
      await setTenantSuspended(invocationDb, {
        tenantId: tenant.id,
        suspended: true,
        admin,
        actor: null,
        env,
        platform: testPlatform(env),
        units: kit.units,
        logger: fakeLogger(),
      })
      const own = (await tenantStatusOf(invocationDb, tenant.id))?.status
      // Reactivated by somebody else: this invocation keeps what it read.
      await db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, tenant.id))
      const other = (await tenantStatusOf(invocationDb, tenant.id))?.status
      return { before, own, other }
    })
    expect(seen).toEqual({ before: 'active', own: 'suspended', other: 'suspended' })
    expect(await inInvocation(d => tenantStatusOf(d, tenant.id))).toMatchObject({
      status: 'active',
    })
  })

  it('the tenant name: a rename the invocation makes is seen', async () => {
    const tenant = await createTestTenant(db)
    const names = await inInvocation(async invocationDb => {
      const before = (await tenantStatusOf(invocationDb, tenant.id))?.name
      await updateTenant(invocationDb, tenant.id, { name: 'Renamed in the invocation' })
      return { before, after: (await tenantStatusOf(invocationDb, tenant.id))?.name }
    })
    expect(names).toEqual({ before: tenant.name, after: 'Renamed in the invocation' })
  })

  it('the tenant status: its own deletion is seen', async () => {
    const tenant = await createTestTenant(db)
    const seen = await inInvocation(async invocationDb => {
      const before = (await tenantStatusOf(invocationDb, tenant.id))?.status
      await deleteTenant(invocationDb, tenant.id, { jobs: testPlatform(env).jobs })
      return { before, after: await tenantStatusOf(invocationDb, tenant.id) }
    })
    expect(seen).toEqual({ before: 'active', after: null })
  })

  it('the tenant name: an IdP rename the invocation applies is seen', async () => {
    const orgId = `org_${crypto.randomUUID()}`
    const tenant = await createTestTenant(db, { externalOrgId: orgId })
    const names = await inInvocation(async invocationDb => {
      const before = (await tenantStatusOf(invocationDb, tenant.id))?.name
      const outcome = await applyIdentityEvent(invocationDb, config, { units: kit.units }, {
        id: `evt_${crypto.randomUUID()}`,
        type: 'org.renamed',
        occurredAt: new Date().toISOString(),
        data: { orgId, name: 'Renamed by the IdP' },
      } as never)
      return { outcome, before, after: (await tenantStatusOf(invocationDb, tenant.id))?.name }
    })
    expect(names).toEqual({ outcome: 'applied', before: tenant.name, after: 'Renamed by the IdP' })
  })

  it('the tenant name: a sign-in whose claims rename the org is seen (the IdP sync)', async () => {
    const orgId = `org_${crypto.randomUUID()}`
    const tenant = await createTestTenant(db, { externalOrgId: orgId })
    const user = await createTestUser(db)
    const names = await inInvocation(async invocationDb => {
      const before = (await tenantStatusOf(invocationDb, tenant.id))?.name
      const { tenantIds } = await reconcileIdpClaims(
        invocationDb,
        user,
        {
          orgs: [{ id: orgId, name: 'Renamed by the claims', role: 'member', appRole: 'member' }],
          admit: true,
          globalAdmin: false,
          issuedAt: new Date(),
        },
        fakeLogger(),
        kit,
        config
      )
      return { tenantIds, before, after: (await tenantStatusOf(invocationDb, tenant.id))?.name }
    })
    expect(names).toEqual({
      tenantIds: [tenant.id],
      before: tenant.name,
      after: 'Renamed by the claims',
    })
  })

  it('the flags: an override the invocation sets is seen, and a platform flag save forgets all', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const key = kit.contracts.features.FEATURE_KEYS[0]
    if (!key) return
    const overrideOf = (rows: Awaited<ReturnType<typeof listFeatureFlagRows>>) =>
      rows.find(r => r.key === key)?.override ?? null
    const seen = await inInvocation(async invocationDb => {
      const before = overrideOf(await listFeatureFlagRows(invocationDb, tenant.id))
      await setTenantOverride(invocationDb, kit.contracts, key, tenant.id, true, user.id)
      const own = overrideOf(await listFeatureFlagRows(invocationDb, tenant.id))
      // Somebody else's override: not seen until this invocation saves a platform flag.
      await setTestFeature(db, key, tenant.id, false, user.id)
      const other = overrideOf(await listFeatureFlagRows(invocationDb, tenant.id))
      // The same state saved again: it changes nothing but still forgets every organisation's.
      await updateFeatureFlag(invocationDb, config, kit, key, {}, user.id)
      const afterSave = overrideOf(await listFeatureFlagRows(invocationDb, tenant.id))
      await clearTenantOverride(invocationDb, key, tenant.id)
      const cleared = overrideOf(await listFeatureFlagRows(invocationDb, tenant.id))
      return { before, own, other, afterSave, cleared }
    })
    expect(seen).toEqual({ before: null, own: true, other: true, afterSave: false, cleared: null })
  })

  it('two organisations never share an answer', async () => {
    const a = await createTestTenant(db)
    const b = await createTestTenant(db)
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, b.id))
    const seen = await inInvocation(async invocationDb => ({
      a: (await tenantStatusOf(invocationDb, a.id))?.status,
      b: (await tenantStatusOf(invocationDb, b.id))?.status,
    }))
    expect(seen).toEqual({ a: 'active', b: 'suspended' })
  })

  it('a membership is read live: a role changed meanwhile is the next grant’s', async () => {
    const tenant = await createTestTenant(db)
    const person = await createTestUser(db)
    await linkUserToTenant(db, person.id, tenant.id, 'admin')
    const seen = await inInvocation(async invocationDb => {
      const before = await memberAbility(invocationDb, config, kit, tenant.id, person.id)
      await db
        .update(tenantUsers)
        .set({ role: 'member' })
        .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, person.id)))
      const after = await memberAbility(invocationDb, config, kit, tenant.id, person.id)
      return {
        before: before?.can('manage', 'TenantMember'),
        after: after?.can('manage', 'TenantMember'),
      }
    })
    expect(seen).toEqual({ before: true, after: false })
  })
})
