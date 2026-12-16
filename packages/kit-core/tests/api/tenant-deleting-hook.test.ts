/**
 * `hooks.onTenantDeleting`: both delete routes await every unit's hook before the cascade, with
 * the organisation's rows still there. A returned refusal is 409 `tenant_deletion_refused` with the
 * unit's reason, from both routes, forced or not; a throw or a timeout is 409
 * `tenant_deletion_hook_failed` without its error text, which only a global admin's `force: true`
 * skips. Whenever a hook stops the delete, nothing is deleted and nothing is queued.
 */

import { tenants, tenantUsers } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { Database } from '@rocketflare/kit-core/db/client'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tenant } from '../../src/org/tables/tenants'
import { runTenantDeletingHooks } from '../../src/units/unit-hooks'
import type { CoreUnit } from '../../src/units/units'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

type Behaviour = 'allow' | 'refuse' | 'throw'
let behaviour: Behaviour = 'allow'
const heard: { tenantId: string; slug: string; members: number; hasKv: boolean }[] = []
const after: string[] = []

const guard = {
  shared: { id: 'deleting-guard' },
  hooks: {
    onTenantDeleting: async (db: Database, tenant: Tenant, env: TestEnv) => {
      const members = await db.$count(tenantUsers, eq(tenantUsers.tenantId, tenant.id))
      heard.push({
        tenantId: tenant.id,
        slug: tenant.slug,
        members,
        hasKv: Boolean(env.RATE_LIMIT_KV),
      })
      if (behaviour === 'throw') throw new Error('export bucket unreachable')
      if (behaviour === 'refuse') return { refuse: 'This organisation holds signed records.' }
    },
  },
}
const later = {
  shared: { id: 'deleting-later' },
  hooks: {
    onTenantDeleting: async () => {
      after.push('ran')
    },
  },
}
withServerPlugins([guard, later] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

beforeEach(() => {
  behaviour = 'allow'
  heard.length = 0
  after.length = 0
})

async function ownerDelete(body: Record<string, unknown> = {}) {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const env = createTestEnv()
  const res = await request(
    '/api/tenant',
    { method: 'DELETE', headers: cookie },
    { env, json: { confirm: tenant.slug, ...body } }
  )
  return { res, tenant, env }
}

async function adminDelete(body: Record<string, unknown> = {}) {
  const { tenant } = await createTestTenantWithUser(db, 'owner')
  const admin = await createTestGlobalAdmin(db)
  const cookie = sessionCookieHeader(await createTestSession(db, admin.id))
  const env = createTestEnv()
  const res = await request(
    `/api/admin/tenants/${tenant.id}`,
    { method: 'DELETE', headers: cookie },
    { env, json: { confirm: tenant.slug, ...body } }
  )
  return { res, tenant, env }
}

async function exists(tenantId: string) {
  return (await db.select().from(tenants).where(eq(tenants.id, tenantId))).length === 1
}

function purges(env: TestEnv) {
  return stubs(env).queue.messages.filter(m => (m.body as { type: string }).type === 'tenant.purge')
}

describe('onTenantDeleting', () => {
  it('runs before the cascade, with the organisation’s rows still there', async () => {
    const { res, tenant, env } = await ownerDelete()

    expect(res.status).toBe(204)
    expect(heard).toEqual([{ tenantId: tenant.id, slug: tenant.slug, members: 1, hasKv: true }])
    expect(after).toEqual(['ran'])
    expect(await exists(tenant.id)).toBe(false)
    expect(purges(env)).toHaveLength(1)
  })

  it.each([
    ['the owner’s delete', () => ownerDelete()],
    ['a global admin’s delete', () => adminDelete()],
    ['a global admin’s forced delete', () => adminDelete({ force: true })],
  ])(
    'a refusal from %s answers 409 with the unit’s reason; nothing is deleted or queued',
    async (_name, run) => {
      behaviour = 'refuse'

      const { res, tenant, env } = await run()

      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({
        error: 'This organisation holds signed records.',
        statusCode: 409,
        code: 'tenant_deletion_refused',
        details: { unit: 'deleting-guard' },
      })
      expect(await exists(tenant.id)).toBe(true)
      expect(purges(env)).toHaveLength(0)
      expect(after).toEqual([])
    }
  )

  it.each([
    ['the owner’s delete', () => ownerDelete()],
    ['the owner’s delete asking for force', () => ownerDelete({ force: true })],
    ['a global admin’s delete', () => adminDelete()],
  ])('a hook that throws blocks %s with 409, without its error text', async (_name, run) => {
    behaviour = 'throw'

    const { res, tenant, env } = await run()

    expect(res.status).toBe(409)
    const body = (await res.json()) as { error: string }
    expect(body).toMatchObject({
      statusCode: 409,
      code: 'tenant_deletion_hook_failed',
      details: { unit: 'deleting-guard' },
    })
    expect(body.error).not.toContain('export bucket unreachable')
    expect(await exists(tenant.id)).toBe(true)
    expect(purges(env)).toHaveLength(0)
    expect(after).toEqual([])
  })

  it('a global admin’s forced delete skips a hook that throws and runs the rest', async () => {
    behaviour = 'throw'

    const { res, tenant, env } = await adminDelete({ force: true })

    expect(res.status).toBe(204)
    expect(after).toEqual(['ran'])
    expect(await exists(tenant.id)).toBe(false)
    expect(purges(env)).toHaveLength(1)
  })
})

describe('runTenantDeletingHooks', () => {
  const unit = (id: string, hook: () => Promise<unknown>) =>
    ({ id, kind: 'plugin', hooks: { onTenantDeleting: hook } }) as unknown as CoreUnit
  const never = () => new Promise<void>(() => {})
  const fakeLogger = () => ({ warn: vi.fn() })

  it('treats a hook that outlives the timeout as a failure', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')

    await expect(
      runTenantDeletingHooks(db, tenant, [unit('slow', never)], createTestEnv(), {
        timeoutMs: 20,
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'tenant_deletion_hook_failed',
      details: { unit: 'slow' },
    })
  })

  it('forced, names each failed or timed-out unit and logs it as a warning', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const logger = fakeLogger()
    const boom = async () => {
      throw new Error('boom')
    }

    const result = await runTenantDeletingHooks(
      db,
      tenant,
      [unit('slow', never), unit('fine', async () => {}), unit('broken', boom)],
      createTestEnv(),
      { timeoutMs: 20, force: true, logger }
    )

    expect(result).toEqual({ skippedUnits: ['slow', 'broken'] })
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: tenant.id, plugin: 'broken', forced: true }),
      'tenant delete: unit onTenantDeleting hook failed'
    )
  })

  it('forced, still stops at a refusal, and no later unit runs', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ran: string[] = []

    await expect(
      runTenantDeletingHooks(
        db,
        tenant,
        [
          unit('keeper', async () => ({ refuse: 'Closed, never deleted.' })),
          unit('next', async () => {
            ran.push('next')
          }),
        ],
        createTestEnv(),
        { force: true }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'tenant_deletion_refused',
      message: 'Closed, never deleted.',
      details: { unit: 'keeper' },
    })
    expect(ran).toEqual([])
  })
})
