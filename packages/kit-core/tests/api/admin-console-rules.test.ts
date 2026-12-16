/**
 * The admin console's rules (`services/admin-console.ts`), tested at the SERVICE layer —
 * independently of `routes/admin.ts` and of `globalAdminMiddleware`, so an app that remounts or
 * rewrites the admin routes without the middleware still exposes nothing:
 *
 * - every entry point asserts the global-admin flag itself, FIRST — before the tenancy mode, the
 *   feature key or a raw id's shape;
 * - `requireMultiTenant` where one organisation makes the question meaningless, and not where it
 *   does not (the tenant detail);
 * - the registry check on a feature key, the self-block refusal, the single-mode rollout refusal;
 * - deleting an organisation: the slug typed back, the lock (held, and released on the error
 *   path), the log line;
 * - `features.changed` nudged to exactly the tenant whose override moved.
 */

import { loadConfig } from '@kit-app/config'
import { featureFlags, tenantFeatureOverrides, tenants, type User, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { contracts } from '@kit-app/shared/contracts'
import { FEATURE_FLAGS, FEATURE_KEYS, type FeatureDefinition } from '@kit-app/shared/features'
import type { RealtimeEvent } from '@kit-app/shared/realtime'
import {
  createTestEnv,
  MemoryKV,
  stubs,
  testHub,
  testLocks,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestTenant,
  createTestUser,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearTenantOverrideAs,
  decideAccessRequestAs,
  deleteTenantAsAdmin,
  enterSupportAs,
  getAdminTenantAs,
  getAdminUserAs,
  leaveSupportAs,
  listAccessRequestsAs,
  listAdminTenantsAs,
  listAdminUsersAs,
  listFeatureFlagsAs,
  listFlagOverridesAs,
  setGlobalAdminAs,
  setTenantExternalOrgAs,
  setTenantOverrideAs,
  setTenantSuspendedAs,
  setUserBlockedAs,
  updateFeatureFlagAs,
} from '../../src/admin/admin-console'
import type { AuthContext } from '../../src/http/types'
import { EMPTY_PLATFORM } from '../../src/platform/types'
import type { Realtime } from '../../src/realtime/internal/realtime'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
const single = { ...cfg, TENANCY_MODE: 'single' as const }
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

// A fixture flag of this file's own, so no test borrows a plugin's key (testing rules).
const FLAG = 'admin-console-rules-flag'
const registry = FEATURE_FLAGS as Record<string, FeatureDefinition>
const keys = FEATURE_KEYS as string[]
beforeAll(() => {
  registry[FLAG] = {
    label: 'Admin console rules fixture',
    description: 'Registered by tests/api/admin-console-rules.test.ts',
    defaultState: 'off',
    defaultRolloutUnit: 'tenant',
    environmentGated: false,
  }
  keys.push(FLAG)
})
/** `feature_flags` is platform state shared with every file: leave it as we found it. */
afterAll(async () => {
  await db.delete(tenantFeatureOverrides).where(eq(tenantFeatureOverrides.flagKey, FLAG))
  await db.delete(featureFlags).where(eq(featureFlags.key, FLAG))
  delete registry[FLAG]
  keys.splice(keys.indexOf(FLAG), 1)
})

function authFor(user: User, isGlobalAdmin: boolean): AuthContext {
  return {
    user,
    isGlobalAdmin,
    session: { id: crypto.randomUUID() },
    tenantId: null,
    tenantUser: null,
  } as unknown as AuthContext
}

function collectingRealtime() {
  const e = createTestEnv()
  const work: Array<() => Promise<unknown>> = []
  const realtime: Realtime = { defer: fn => void work.push(fn), hub: testHub(e) }
  return {
    realtime,
    async events() {
      for (const fn of work.splice(0)) await fn()
      return stubs(e).hub.broadcasts.map(b => ({
        tenantId: b.tenantId,
        event: b.args.at(-1) as RealtimeEvent,
      }))
    },
  }
}

let admin: AuthContext
let notAdmin: AuthContext
let tenant: typeof tenants.$inferSelect

beforeAll(async () => {
  admin = authFor(await createTestGlobalAdmin(db), true)
  notAdmin = authFor(await createTestUser(db), false)
  tenant = await createTestTenant(db)
})

const page = { page: 1, pageSize: 20 }
const refresh = async () => null

describe('the global-admin flag is asserted by every entry point, first', () => {
  const denied = { statusCode: 403, message: 'Global admin access required' }
  const rt = () => collectingRealtime().realtime
  // Every case is built so that, were the flag check gone, a LATER check would answer instead:
  // single mode (404), a bad id (404), an unknown flag key (404).
  const cases: Array<[string, (auth: AuthContext) => Promise<unknown>]> = [
    ['listAccessRequestsAs', auth => listAccessRequestsAs({ db, auth }, page)],
    [
      'decideAccessRequestAs',
      auth =>
        decideAccessRequestAs(
          {
            db,
            cfg,
            logger,
            jobs: new RecordingJobsQueue(),
            auth,
            units: kit.units,
            contracts: kit.contracts,
          },
          'x',
          {
            decision: 'reject',
          } as never
        ),
    ],
    ['listAdminTenantsAs', auth => listAdminTenantsAs({ db, cfg: single, auth }, page)],
    ['getAdminTenantAs', auth => getAdminTenantAs({ db, cfg, auth }, 'x')],
    ['setTenantExternalOrgAs', auth => setTenantExternalOrgAs({ db, cfg, auth }, 'x', null)],
    [
      'deleteTenantAsAdmin',
      auth =>
        deleteTenantAsAdmin(
          {
            db,
            cfg,
            logger,
            auth,
            jobs: new RecordingJobsQueue(),
            locks: testLocks(new MemoryKV()),
            realtime: rt(),
          },
          'x',
          'x'
        ),
    ],
    [
      'setTenantSuspendedAs',
      auth =>
        setTenantSuspendedAs(
          { db, auth, env, platform: EMPTY_PLATFORM, units: kit.units, logger, realtime: rt() },
          'x',
          true
        ),
    ],
    ['enterSupportAs', auth => enterSupportAs({ db, cfg, auth }, 'x', refresh)],
    ['leaveSupportAs', auth => leaveSupportAs({ db, cfg, auth, realtime: rt() }, 'x', refresh)],
    ['listAdminUsersAs', auth => listAdminUsersAs({ db, auth }, page)],
    ['getAdminUserAs', auth => getAdminUserAs({ db, auth }, 'x')],
    ['setGlobalAdminAs', auth => setGlobalAdminAs({ db, auth, realtime: rt() }, 'x', true)],
    [
      'setUserBlockedAs',
      auth => setUserBlockedAs({ db, auth, realtime: rt(), units: kit.units }, 'x', true),
    ],
    [
      'listFeatureFlagsAs',
      auth => listFeatureFlagsAs({ db, cfg, auth, units: kit.units, contracts: kit.contracts }),
    ],
    [
      'updateFeatureFlagAs',
      auth =>
        updateFeatureFlagAs(
          { db, cfg, auth, units: kit.units, contracts: kit.contracts },
          'nope',
          {} as never
        ),
    ],
    [
      'listFlagOverridesAs',
      auth => listFlagOverridesAs({ db, cfg: single, auth, contracts }, 'nope'),
    ],
    [
      'setTenantOverrideAs',
      auth => setTenantOverrideAs({ db, cfg, auth, realtime: rt(), contracts }, 'nope', 'x', true),
    ],
    [
      'clearTenantOverrideAs',
      auth => clearTenantOverrideAs({ db, cfg, auth, realtime: rt(), contracts }, 'nope', 'x'),
    ],
  ]

  it.each(cases)('%s refuses a caller without the flag', async (_name, call) => {
    await expect(call(notAdmin)).rejects.toMatchObject(denied)
  })

  it('reads answer a global admin', async () => {
    await expect(listAdminUsersAs({ db, auth: admin }, page)).resolves.toHaveProperty('items')
    await expect(listAccessRequestsAs({ db, auth: admin }, page)).resolves.toHaveProperty('items')
    await expect(
      listFeatureFlagsAs({ db, cfg, auth: admin, units: kit.units, contracts: kit.contracts })
    ).resolves.toHaveProperty('items')
  })
})

describe('the tenancy mode', () => {
  const tenancySingle = { statusCode: 404, code: 'tenancy_mode_single' }
  it('refuses what only makes sense with several organisations', async () => {
    const rt = collectingRealtime().realtime
    await expect(
      setTenantExternalOrgAs({ db, cfg: single, auth: admin }, tenant.id, null)
    ).rejects.toMatchObject(tenancySingle)
    await expect(
      deleteTenantAsAdmin(
        {
          db,
          cfg: single,
          logger,
          auth: admin,
          jobs: null,
          locks: testLocks(new MemoryKV()),
          realtime: rt,
        },
        tenant.id,
        tenant.slug
      )
    ).rejects.toMatchObject(tenancySingle)
    await expect(
      decideAccessRequestAs(
        {
          db,
          cfg: single,
          logger,
          jobs: new RecordingJobsQueue(),
          auth: admin,
          units: kit.units,
          contracts: kit.contracts,
        },
        crypto.randomUUID(),
        { decision: 'approve', approve: { mode: 'new_org', name: 'x' } } as never
      )
    ).rejects.toMatchObject(tenancySingle)
    await expect(
      listFlagOverridesAs({ db, cfg: single, auth: admin, contracts }, FLAG)
    ).rejects.toMatchObject(tenancySingle)
    await expect(
      setTenantOverrideAs(
        { db, cfg: single, auth: admin, realtime: rt, contracts },
        FLAG,
        tenant.id,
        true
      )
    ).rejects.toMatchObject(tenancySingle)
    await expect(
      clearTenantOverrideAs(
        { db, cfg: single, auth: admin, realtime: rt, contracts },
        FLAG,
        tenant.id
      )
    ).rejects.toMatchObject(tenancySingle)
    expect(await db.select().from(tenants).where(eq(tenants.id, tenant.id))).toHaveLength(1)
  })

  it('still answers the tenant list, the tenant detail and a rejection in single mode', async () => {
    // The list holds the one organisation; the admin console's Organisation page opens it from there.
    const list = await listAdminTenantsAs(
      { db, cfg: single, auth: admin },
      { ...page, q: tenant.slug }
    )
    expect(list.items.map(t => t.id)).toEqual([tenant.id])
    await expect(
      getAdminTenantAs({ db, cfg: single, auth: admin }, tenant.id)
    ).resolves.toMatchObject({ id: tenant.id })
    // A rejection never needs a new organisation: past the tenancy check, to the 404.
    await expect(
      decideAccessRequestAs(
        {
          db,
          cfg: single,
          logger,
          jobs: new RecordingJobsQueue(),
          auth: admin,
          units: kit.units,
          contracts: kit.contracts,
        },
        crypto.randomUUID(),
        { decision: 'reject' } as never
      )
    ).rejects.toMatchObject({ statusCode: 404, message: 'Access request not found' })
  })
})

describe('ids and keys', () => {
  it('a raw id is a 404 by name, never a database error', async () => {
    await expect(getAdminTenantAs({ db, cfg, auth: admin }, 'x')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Not found: id',
    })
    await expect(getAdminUserAs({ db, auth: admin }, 'x')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Not found: id',
    })
    await expect(
      setTenantOverrideAs(
        { db, cfg, auth: admin, realtime: collectingRealtime().realtime, contracts },
        FLAG,
        'x',
        true
      )
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: tenantId' })
  })

  it('an unknown feature key is not found, and never created', async () => {
    await expect(
      updateFeatureFlagAs(
        { db, cfg, auth: admin, units: kit.units, contracts: kit.contracts },
        'no-such-flag',
        {
          state: 'on',
        } as never
      )
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: no-such-flag' })
    await expect(
      setTenantOverrideAs(
        { db, cfg, auth: admin, realtime: collectingRealtime().realtime, contracts },
        'no-such-flag',
        tenant.id,
        true
      )
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: no-such-flag' })
  })
})

describe('refusals', () => {
  it('a global admin cannot block themselves', async () => {
    await expect(
      setUserBlockedAs(
        { db, auth: admin, realtime: collectingRealtime().realtime, units: kit.units },
        admin.user.id,
        true
      )
    ).rejects.toMatchObject({ statusCode: 403, message: 'You cannot block yourself' })
    const [row] = await db.select().from(users).where(eq(users.id, admin.user.id))
    expect(row?.blockedAt).toBeNull()
  })

  it('blocks someone else', async () => {
    const target = await createTestUser(db)
    const out = await setUserBlockedAs(
      { db, auth: admin, realtime: collectingRealtime().realtime, units: kit.units },
      target.id,
      true
    )
    expect(out.id).toBe(target.id)
    expect(out.blockedAt).toBeInstanceOf(Date)
  })

  it('a rollout counted in organisations is refused in single mode', async () => {
    await expect(
      updateFeatureFlagAs(
        { db, cfg: single, auth: admin, units: kit.units, contracts: kit.contracts },
        FLAG,
        {
          state: 'rollout',
          rolloutPercent: 50,
          rolloutUnit: 'tenant',
        } as never
      )
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('deleting an organisation', () => {
  const deps = (over: { kv?: MemoryKV; jobs?: RecordingJobsQueue | null } = {}) => ({
    db,
    cfg,
    logger,
    auth: admin,
    realtime: collectingRealtime().realtime,
    jobs: over.jobs === undefined ? new RecordingJobsQueue() : over.jobs,
    locks: testLocks(over.kv ?? new MemoryKV()),
  })
  const exists = async (id: string) =>
    (await db.select().from(tenants).where(eq(tenants.id, id))).length === 1

  it('needs the slug typed back', async () => {
    const t = await createTestTenant(db)
    await expect(deleteTenantAsAdmin(deps(), t.id, 'wrong')).rejects.toMatchObject({
      statusCode: 400,
      code: 'confirmation_mismatch',
    })
    expect(await exists(t.id)).toBe(true)
  })

  it('refuses while the lock is held', async () => {
    const t = await createTestTenant(db)
    const kv = new MemoryKV()
    await kv.put(`op_lock:tenant:delete:${t.id}`, '{}')
    await expect(deleteTenantAsAdmin(deps({ kv }), t.id, t.slug)).rejects.toMatchObject({
      statusCode: 409,
      code: 'operation_in_progress',
    })
    expect(await exists(t.id)).toBe(true)
  })

  it('releases the lock when the delete fails', async () => {
    const t = await createTestTenant(db)
    const kv = new MemoryKV()
    await expect(deleteTenantAsAdmin(deps({ kv, jobs: null }), t.id, t.slug)).rejects.toThrow(
      /JOBS_QUEUE/
    )
    expect(kv.store.size).toBe(0)
    expect(await exists(t.id)).toBe(true)
  })

  it('deletes, releases the lock and logs who did it', async () => {
    const t = await createTestTenant(db)
    const kv = new MemoryKV()
    logger.info.mockClear()
    await deleteTenantAsAdmin(deps({ kv }), t.id, t.slug)
    expect(await exists(t.id)).toBe(false)
    expect(kv.store.size).toBe(0)
    expect(logger.info).toHaveBeenCalledWith(
      {
        tenantId: t.id,
        tenantSlug: t.slug,
        adminUserId: admin.user.id,
        forced: false,
        skippedUnits: [],
      },
      'organisation deleted by a global admin'
    )
  })
})

describe('flag overrides', () => {
  it('a set and a clear each nudge features.changed to that tenant only', async () => {
    const set = collectingRealtime()
    await setTenantOverrideAs(
      { db, cfg, auth: admin, realtime: set.realtime, contracts },
      FLAG,
      tenant.id,
      true
    )
    const rows = await db
      .select()
      .from(tenantFeatureOverrides)
      .where(eq(tenantFeatureOverrides.tenantId, tenant.id))
    expect(rows.map(r => r.flagKey)).toContain(FLAG)
    expect(await set.events()).toEqual([
      { tenantId: tenant.id, event: expect.objectContaining({ type: 'features.changed' }) },
    ])

    const clear = collectingRealtime()
    await clearTenantOverrideAs(
      { db, cfg, auth: admin, realtime: clear.realtime, contracts },
      FLAG,
      tenant.id
    )
    expect(await clear.events()).toEqual([
      { tenantId: tenant.id, event: expect.objectContaining({ type: 'features.changed' }) },
    ])
  })
})
