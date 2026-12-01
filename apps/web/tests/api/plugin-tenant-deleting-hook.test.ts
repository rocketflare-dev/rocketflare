import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '@/api/utils/core/logger'
import { runTenantDeletingHooks } from '@/api/utils/db/tenant-helpers'
import type { Database } from '@/db/client'
import { type Tenant, tenants, tenantUsers } from '@/db/schema'
import type { AnyServerPlugin } from '@/plugins/server'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'
import { request } from '../helpers/request'
import { withServerPlugins } from '../helpers/server-plugins'
import { createTestEnv, stubs, type TestEnv } from '../mocks/bindings'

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
    ({ shared: { id }, hooks: { onTenantDeleting: hook } }) as unknown as AnyServerPlugin
  const never = () => new Promise<void>(() => {})
  const fakeLogger = () =>
    ({ warn: vi.fn() }) as unknown as Logger & { warn: ReturnType<typeof vi.fn> }

  it('treats a hook that outlives the timeout as a failure', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')

    await expect(
      runTenantDeletingHooks(db, tenant, createTestEnv(), {
        units: [unit('slow', never)],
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

    const result = await runTenantDeletingHooks(db, tenant, createTestEnv(), {
      units: [unit('slow', never), unit('fine', async () => {}), unit('broken', boom)],
      timeoutMs: 20,
      force: true,
      logger,
    })

    expect(result).toEqual({ skippedUnits: ['slow', 'broken'] })
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: tenant.id, unit: 'broken', forced: true }),
      expect.any(String)
    )
  })

  it('forced, still stops at a refusal', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')

    await expect(
      runTenantDeletingHooks(db, tenant, createTestEnv(), {
        units: [unit('keeper', async () => ({ refuse: 'Closed, never deleted.' }))],
        force: true,
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'tenant_deletion_refused',
      message: 'Closed, never deleted.',
    })
  })
})
