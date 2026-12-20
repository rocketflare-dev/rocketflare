/**
 * `hooks.onTenantStatusChanged`: suspending or reactivating a tenant runs every plugin's hook
 * after the status has changed, with the new status and the bindings; a hook that throws is
 * logged and costs neither the next plugin its turn nor the admin the action. The admin route hands
 * it `after`: the deployment's config and a platform to queue on.
 */

import { tenants } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import {
  createTestEnv,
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
import type { Logger } from '../../src/observability/logger'
import { runTenantStatusChangedHooks } from '../../src/org/internal/tenant-creation'
import type { CoreUnit } from '../../src/units/units'

const heard: {
  tenantId: string
  status: string
  stored: string | undefined
  hasKv: boolean
  after: boolean
}[] = []

const broken = {
  shared: { id: 'status-broken' },
  hooks: {
    onTenantStatusChanged: async () => {
      throw new Error('hook exploded')
    },
  },
}
const recorder = {
  shared: { id: 'status-recorder' },
  hooks: {
    onTenantStatusChanged: async (
      db: import('@rocketflare/kit-core/db/client').Database,
      tenantId: string,
      status: string,
      env: TestEnv,
      after?: import('../../src/units/units').AfterCommitContext
    ) => {
      const [row] = await db
        .select({ status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
      heard.push({
        tenantId,
        status,
        stored: row?.status,
        hasKv: Boolean(env.RATE_LIMIT_KV),
        after: Boolean(after?.config.APP_ENV && after.platform.jobs),
      })
    },
  },
}
withServerPlugins([broken, recorder] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

beforeEach(() => {
  heard.length = 0
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

describe('onTenantStatusChanged', () => {
  it('runs after suspend and after reactivate, with the stored status; a throwing hook does not stop the action', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const admin = await createTestGlobalAdmin(db)
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id))
    const suspend = (suspended: boolean) =>
      request(
        `/api/admin/tenants/${tenant.id}/suspend`,
        { method: 'POST', headers: cookie },
        { json: { suspended } }
      )

    const res = await suspend(true)
    expect(res.status).toBe(200)
    const [row] = await db.select().from(tenants).where(eq(tenants.id, tenant.id))
    expect(row?.status).toBe('suspended')
    expect((await suspend(false)).status).toBe(200)

    expect(heard).toEqual([
      { tenantId: tenant.id, status: 'suspended', stored: 'suspended', hasKv: true, after: true },
      { tenantId: tenant.id, status: 'active', stored: 'active', hasKv: true, after: true },
    ])
  })

  it('logs each failing hook as a warning and runs the next', async () => {
    const calls: string[] = []
    const logger = fakeLogger()
    const unit = (id: string, hook: () => Promise<void>) =>
      ({
        id,
        kind: 'plugin',
        shared: { id },
        hooks: { onTenantStatusChanged: hook },
      }) as unknown as CoreUnit
    await expect(
      runTenantStatusChangedHooks(
        db,
        '99999999-9999-4999-8999-999999999999',
        'suspended',
        [
          unit('broken', async () => {
            calls.push('broken')
            throw new Error('hook exploded')
          }),
          unit('last', async () => {
            calls.push('last')
          }),
        ],
        createTestEnv(),
        logger
      )
    ).resolves.toBeUndefined()
    expect(calls).toEqual(['broken', 'last'])
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ plugin: 'broken', status: 'suspended' }),
      'tenant status: plugin onTenantStatusChanged hook failed'
    )
  })
})
