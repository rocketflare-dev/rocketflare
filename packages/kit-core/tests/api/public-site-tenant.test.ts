/**
 * The organisation a public host's binding names (`resolvePublicSiteTenant`), read on a handle scoped
 * to another one with row-level security enforced; and the cached pages a suspension or a deletion
 * must drop, whatever else goes wrong in it.
 */
import { loadConfig } from '@kit-app/config'
import { tenants } from '@kit-app/db/schema'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestGlobalAdmin, createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { testApp } from '@rocketflare/kit-testkit/fixtures/test-app'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setTenantSuspended } from '../../src/admin/internal/admin'
import { type DatabaseHandle, openDatabase, tenantDatabase } from '../../src/db/client'
import { beginRequestMemo } from '../../src/db/internal/request-memo'
import type { PublicSiteBinding } from '../../src/http/internal/public-site-hosts'
import { resolvePublicSiteTenant } from '../../src/org/internal/public-site-tenant'
import { handleTenantPurge } from '../../src/org/tenant-purge'
import type { CoreUnit } from '../../src/units/units'

const db = setupTestDatabase()
const multi = loadConfig(createTestEnv({ TENANCY_MODE: 'multi' }))
const single = loadConfig(createTestEnv({ TENANCY_MODE: 'single' }))
const byId = (tenantId: string): PublicSiteBinding => ({
  host: 'a.x.test',
  tenant: { by: 'id', tenantId },
})

let enforced: DatabaseHandle
beforeAll(() => {
  enforced = openDatabase(
    { ...process.env, TENANT_SCOPE_MODE: 'enforce' },
    testApp().schema
  ) as DatabaseHandle
})
afterAll(() => enforced.close())

describe('resolvePublicSiteTenant', () => {
  it('reads the host’s tenant on a handle scoped to another, and in a transaction of it', async () => {
    const [host, other] = [await createTestTenant(db), await createTestTenant(db)]
    const scoped = tenantDatabase(enforced.db, other.id)
    expect((await resolvePublicSiteTenant(scoped, multi, byId(host.id)))?.id).toBe(host.id)
    const inside = await scoped.transaction(tx =>
      resolvePublicSiteTenant(tx as never, multi, byId(host.id))
    )
    expect(inside?.id).toBe(host.id)
  })

  it('is null for a suspended tenant, a deleted one and a binding that names none', async () => {
    const suspended = await createTestTenant(db, { status: 'suspended' })
    expect(await resolvePublicSiteTenant(db, multi, byId(suspended.id))).toBeNull()
    expect(await resolvePublicSiteTenant(db, multi, byId(crypto.randomUUID()))).toBeNull()
    const unit = { host: 'a.x.test', tenant: { by: 'unit' } } as const
    expect(await resolvePublicSiteTenant(db, multi, unit)).toBeNull()
  })

  it('never reads the oldest tenant as the one tenant under multi', async () => {
    const one = { host: 'a.x.test', tenant: { by: 'single' } } as const
    // In a transaction rolled back: a committed row would become other files' one tenant.
    const rollback = new Error('rollback')
    await db
      .transaction(async tx => {
        const handle = tx as unknown as typeof db
        const oldest = await createTestTenant(handle, { createdAt: new Date(0) })
        expect(await resolvePublicSiteTenant(handle, multi, one)).toBeNull()
        expect((await resolvePublicSiteTenant(handle, single, one))?.id).toBe(oldest.id)
        throw rollback
      })
      .catch(err => {
        if (err !== rollback) throw err
      })
  })

  it('forgets what the request read once the same request suspends the tenant', async () => {
    const tenant = await createTestTenant(db)
    const handle = openDatabase(process.env as never, testApp().schema) as DatabaseHandle
    beginRequestMemo(handle.db)
    try {
      expect(await resolvePublicSiteTenant(handle.db, multi, byId(tenant.id))).not.toBeNull()
      await suspend(handle.db, tenant.id, [])
      expect(await resolvePublicSiteTenant(handle.db, multi, byId(tenant.id))).toBeNull()
    } finally {
      await handle.close()
    }
  })
})

const site = (id: string, cached = true) =>
  ({
    id,
    kind: 'plugin',
    shared: { id },
    publicSites: { ...(cached && { cache: { generation: async () => 'g', ttlSeconds: 60 } }) },
  }) as unknown as CoreUnit

const logger = () =>
  ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) as unknown as Parameters<
    typeof setTenantSuspended
  >[1]['logger'] & { warn: ReturnType<typeof vi.fn> }

async function suspend(
  handle: Parameters<typeof setTenantSuspended>[0],
  tenantId: string,
  units: readonly CoreUnit[],
  switches: { write: (unitId: string) => Promise<void> } = { write: async () => {} },
  log = logger()
) {
  const env = createTestEnv()
  await setTenantSuspended(handle, {
    tenantId,
    suspended: true,
    admin: await createTestGlobalAdmin(db),
    actor: undefined,
    env,
    platform: {
      ...testPlatform(env),
      publicSiteSwitches: { read: async () => null, ...switches },
    },
    units,
    logger: log,
  })
}

describe('the cached pages of a tenant that stops', () => {
  it('a suspension drops them for every unit that caches, before a hook that throws', async () => {
    const tenant = await createTestTenant(db)
    const bumped: string[] = []
    const failing = {
      ...site('failing', false),
      hooks: {
        onTenantSuspended: async () => {
          throw new Error('hook exploded')
        },
      },
    } as unknown as CoreUnit
    await expect(
      suspend(db, tenant.id, [failing, site('one'), site('two'), site('plain', false)], {
        write: async id => void bumped.push(id),
      })
    ).rejects.toThrow('hook exploded')
    expect(bumped).toEqual(['one', 'two'])
  })

  it('a store that is down is logged, and the suspension stands', async () => {
    const tenant = await createTestTenant(db)
    const log = logger()
    const down = { write: async () => Promise.reject(new Error('kv down')) }
    await suspend(db, tenant.id, [site('one')], down, log)
    expect(log.warn).toHaveBeenCalledOnce()
    const [row] = await db.select().from(tenants).where(eq(tenants.id, tenant.id))
    expect(row?.status).toBe('suspended')
  })

  it('the purge of a deleted tenant drops them, and is retried while the store is down', async () => {
    const env = createTestEnv()
    const bumped: string[] = []
    const tenantId = crypto.randomUUID()
    const key = `tenants/${tenantId}/upload`
    const purge = (write: (id: string) => Promise<void>) =>
      handleTenantPurge(
        {
          type: 'tenant.purge',
          payload: { tenantId, tenantSlug: 'gone' },
        } as never,
        {
          db,
          env,
          logger: logger(),
          units: [site('one')],
          platform: {
            ...testPlatform(env),
            publicSiteSwitches: { read: async () => null, write },
          },
        } as never
      )
    await purge(async id => void bumped.push(id))
    expect(bumped).toEqual(['one'])
    // Its files go all the same: a store that stays down must not keep them.
    await stubs(env).files.put(key, 'bytes')
    await expect(purge(() => Promise.reject(new Error('kv down')))).rejects.toThrow('kv down')
    expect(await stubs(env).files.get(key)).toBeNull()
  })
})
