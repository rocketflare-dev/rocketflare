/**
 * Row-level security as the app runs it (`TENANT_SCOPE_MODE=enforce`, docs/RLS.md): a handle scoped
 * to one organisation answers with that organisation's rows whatever the query forgot, and the work
 * that is about a person or the whole deployment still sees what it must.
 */

import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestSession, createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testApp } from '@rocketflare/kit-testkit/fixtures/test-app'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { unseenActors } from '../../src/activity/internal/activity-writer'
import {
  asDatabaseOwner,
  type DatabaseHandle,
  openDatabase,
  ownerDatabase,
  pgErrorCode,
  rows,
  scopedTenantOf,
  TenantScopeConflictError,
  tenantDatabase,
  tenantScopeMode,
} from '../../src/db/client'
import { evaluateSsoPolicy } from '../../src/identity/sign-in/sso-policy'
import type { RecordedSpan } from '../../src/observability/internal/recorder'
import { tracerFor } from '../../src/observability/internal/tracing'
import {
  assertMayOwnAnother,
  getSingleTenant,
  resolveOwnerTenant,
} from '../../src/org/internal/tenant-creation'
import { removeMember } from '../../src/org/members'
import { listMyTenants } from '../../src/org/tenant-admin'
import { updateTenant } from '../../src/org/tenants'
import { activityEvents, tenants, tenantUsers, userSessions, users } from '../../src/schema'

const fixtures = setupTestDatabase()
let handle: DatabaseHandle
let a: Awaited<ReturnType<typeof createTestTenantWithUser>>
let b: Awaited<ReturnType<typeof createTestTenantWithUser>>

beforeAll(async () => {
  handle = openDatabase(
    { ...process.env, TENANT_SCOPE_MODE: 'enforce' },
    testApp().schema
  ) as DatabaseHandle
  a = await createTestTenantWithUser(fixtures, 'owner')
  b = await createTestTenantWithUser(fixtures, 'owner')
  for (const o of [a, b]) {
    await fixtures
      .insert(activityEvents)
      .values({ tenantId: o.tenant.id, userId: o.user.id, type: 'member.joined' })
  }
})
afterAll(() => handle.close())

/** The owner of `o`, as far as a member service asks. */
const memberAuth = (o: typeof a) => ({
  user: o.user,
  tenantId: o.tenant.id,
  tenantUser: { role: 'owner' },
  isGlobalAdmin: false,
  ability: { can: () => true },
  groups: [],
})

const scoped = (o = a) => tenantDatabase(handle.db, o.tenant.id)

describe('a handle scoped to one organisation', () => {
  it('answers a query with no tenant predicate with its own rows only', async () => {
    const seen = await scoped().select({ t: activityEvents.tenantId }).from(activityEvents)
    expect(seen.length).toBeGreaterThan(0)
    expect(new Set(seen.map(r => r.t))).toEqual(new Set([a.tenant.id]))
    expect(await scoped().select({ id: tenants.id }).from(tenants)).toEqual([{ id: a.tenant.id }])
    // The relational query API and a raw statement go the same way.
    const related = await scoped().query.activityEvents.findMany({ columns: { tenantId: true } })
    expect(new Set(related.map(r => r.tenantId))).toEqual(new Set([a.tenant.id]))
    const raw = await scoped().execute(
      sql`select distinct tenant_id::text as t from activity_events`
    )
    expect(rows(raw)).toEqual([{ t: a.tenant.id }])
  })

  it('changes nothing of another organisation, and cannot write a row into it', async () => {
    const theirs = eq(activityEvents.tenantId, b.tenant.id)
    expect(await scoped().delete(activityEvents).where(theirs).returning()).toEqual([])
    expect(
      await scoped().update(activityEvents).set({ type: 'member.left' }).where(theirs).returning()
    ).toEqual([])
    const write = scoped()
      .insert(activityEvents)
      .values({ tenantId: b.tenant.id, type: 'member.joined' })
    expect(await write.then(() => 'written', pgErrorCode)).toBe('42501')
  })

  it('holds in a transaction and its savepoints, and leaves nothing on the connection', async () => {
    const seen = await scoped().transaction(async tx => {
      expect(scopedTenantOf(tx)).toBe(a.tenant.id)
      return tx.transaction(inner => inner.select({ id: tenants.id }).from(tenants))
    })
    expect(seen).toEqual([{ id: a.tenant.id }])
    const [after] = rows<{ me: string; t: string | null }>(
      await handle.db.execute(
        sql`select current_setting('role') as me, nullif(current_setting('app.tenant_id', true), '') as t`
      )
    )
    expect(after).toEqual({ me: 'none', t: null })
  })

  it('keeps interleaved statements of two organisations apart', async () => {
    const answers = await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        const o = i % 2 ? a : b
        const seen = await scoped(o).select({ id: tenants.id }).from(tenants)
        return seen.length === 1 && seen[0]?.id === o.tenant.id
      })
    )
    expect(answers.every(Boolean)).toBe(true)
  })

  it('surfaces a statement’s own error, and the connection serves the next one', async () => {
    const twice = scoped().insert(tenantUsers).values({ tenantId: a.tenant.id, userId: a.user.id })
    expect(await twice.then(() => 'written', pgErrorCode)).toBe('23505')
    expect(await scoped().select({ id: tenants.id }).from(tenants)).toHaveLength(1)
  })

  it('refuses another organisation’s work, and an id that is not one', () => {
    expect(tenantDatabase(scoped(), a.tenant.id)).toBe(scoped())
    expect(() => tenantDatabase(scoped(), b.tenant.id)).toThrow(TenantScopeConflictError)
    expect(() => tenantDatabase(handle.db, "x' or 1=1")).toThrow('not a UUID')
  })
})

describe('stepping past it', () => {
  it('gives the owner’s handle outside a transaction', async () => {
    expect(ownerDatabase(scoped())).toBe(handle.db)
    expect(await asDatabaseOwner(scoped(), async db => db)).toBe(handle.db)
  })

  it('steps back for one piece of a transaction, then is the organisation’s again', async () => {
    await scoped().transaction(async tx => {
      const count = (db: typeof tx) => db.select({ id: tenants.id }).from(tenants)
      expect(await count(tx)).toHaveLength(1)
      expect((await asDatabaseOwner(tx, count)).length).toBeGreaterThan(1)
      expect(await count(tx)).toHaveLength(1)
      // A failure caught at a savepoint leaves the scope as it was.
      await tx
        .transaction(inner => asDatabaseOwner(inner, () => Promise.reject(new Error('stop'))))
        .catch(() => {})
      expect(await count(tx)).toHaveLength(1)
      expect(() => ownerDatabase(tx)).toThrow('inside a transaction')
    })
  })
})

describe('what spans organisations still does', () => {
  it('lists every organisation a person belongs to', async () => {
    await fixtures
      .insert(tenantUsers)
      .values({ tenantId: b.tenant.id, userId: a.user.id, role: 'owner' })
    const { items } = await listMyTenants({
      db: scoped(),
      auth: { user: a.user, session: { id: 'browser' }, tenantId: a.tenant.id, actor: undefined },
    } as never)
    expect(items.map(t => t.id).sort()).toEqual([a.tenant.id, b.tenant.id].sort())
  })

  it('counts the organisations a person owns everywhere against their ceiling', async () => {
    const refused = scoped().transaction(tx => assertMayOwnAnother(tx, a.user.id, 2))
    await expect(refused).rejects.toMatchObject({ code: 'tenant_limit_reached' })
  })

  it('answers a slug another organisation holds with the conflict', async () => {
    const taken = updateTenant(scoped(), a.tenant.id, { slug: b.tenant.slug })
    await expect(taken).rejects.toMatchObject({ code: 'slug_taken' })
  })

  it('removes a member with their session, and keeps their name on what they did', async () => {
    const left = await createTestTenantWithUser(fixtures, 'member')
    await fixtures.insert(tenantUsers).values({ tenantId: a.tenant.id, userId: left.user.id })
    const token = await createTestSession(fixtures, left.user.id, a.tenant.id)
    expect(token).toBeTruthy()
    await removeMember(scoped(), {
      tenantId: a.tenant.id,
      targetUserId: left.user.id,
      actor: memberAuth(a),
      units: [],
    } as never)
    const sessions = await fixtures
      .select({ t: userSessions.selectedTenantId })
      .from(userSessions)
      .where(eq(userSessions.userId, left.user.id))
    expect(sessions.every(s => s.t !== a.tenant.id)).toBe(true)
    const seen = (o: typeof a) =>
      scoped(o).select({ id: users.id }).from(users).where(eq(users.id, left.user.id))
    expect(await seen(a)).toEqual([{ id: left.user.id }])
    expect(await seen(b)).toEqual([])
    const renamed = await scoped()
      .update(users)
      .set({ name: 'x' })
      .where(eq(users.id, left.user.id))
      .returning()
    expect(renamed).toEqual([])
  })
})

describe('when it is on', () => {
  it('by default for many organisations, off for one, and as the variable says', () => {
    expect(tenantScopeMode({})).toBe('enforce')
    expect(tenantScopeMode({ TENANCY_MODE: 'multi' })).toBe('enforce')
    expect(tenantScopeMode({ TENANCY_MODE: 'single' })).toBe('off')
    expect(tenantScopeMode({ TENANCY_MODE: 'single', TENANT_SCOPE_MODE: 'enforce' })).toBe(
      'enforce'
    )
    expect(tenantScopeMode({ TENANT_SCOPE_MODE: 'off' })).toBe('off')
    expect(() => tenantScopeMode({ TENANT_SCOPE_MODE: 'on' })).toThrow('must be off or enforce')
  })
})

describe('misuse stays closed', () => {
  const whoami = async (tx: Pick<DatabaseHandle['db'], 'execute'>) =>
    rows<{ r: string }>(await tx.execute(sql`select current_user::text as r`))[0]?.r

  it('a throw caught inside a transaction leaves it the organisation’s', async () => {
    await scoped().transaction(async tx => {
      await asDatabaseOwner(tx, async () => {
        throw new Error('not found')
      }).catch(() => {})
      expect(await whoami(tx)).toBe('rocketflare_app')
      expect(await tx.select({ id: tenants.id }).from(tenants)).toEqual([{ id: a.tenant.id }])
    })
  })

  it('overlapping and nested steps past it end with the last one', async () => {
    await scoped().transaction(async tx => {
      const slow = asDatabaseOwner(tx, async o => {
        await o.execute(sql`select pg_sleep(0.05)`)
        return whoami(o)
      })
      const quick = asDatabaseOwner(tx, o => asDatabaseOwner(o, whoami))
      const seen = await Promise.all([slow, quick])
      expect(seen).not.toContain('rocketflare_app')
      expect(await whoami(tx)).toBe('rocketflare_app')
    })
  })

  it('refuses to scope a transaction already begun as the owner, and an unknown handle', async () => {
    await handle.db.transaction(async tx => {
      expect(() => tenantDatabase(tx, a.tenant.id)).toThrow('scope the handle it began on')
    })
    // A handle of the app's own making: refused, not used as it is.
    const own = drizzle.mock()
    expect(() => tenantDatabase(own, a.tenant.id)).toThrow('not a handle an opener returned')
    // What stands for an opener's handle is scoped as that handle is.
    const standIn = new Proxy(handle.db, {})
    expect(
      await tenantDatabase(standIn, a.tenant.id).select({ id: tenants.id }).from(tenants)
    ).toEqual([{ id: a.tenant.id }])
  })

  it('another organisation never looks like the single one, or the owner of the public site', async () => {
    const first = await getSingleTenant(handle.db)
    const later = [a, b].find(o => o.tenant.id !== first?.id) as typeof a
    expect((await getSingleTenant(scoped(later)))?.id).toBe(first?.id)
    const config = { TENANCY_MODE: 'multi' as const }
    expect((await resolveOwnerTenant(scoped(b), config, a.tenant.slug))?.id).toBe(a.tenant.id)
  })

  it('single sign-on another organisation requires is still required', async () => {
    const ssoPolicy = async (db: { select: DatabaseHandle['db']['select'] }) => {
      const seen = await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, a.tenant.id))
      return seen.length ? { required: true as const, methodId: 'sso' } : null
    }
    const asked = [{ shared: { id: 'probe' }, ssoPolicy }] as unknown as Parameters<
      typeof evaluateSsoPolicy
    >[0]
    const config = testHost.config(createTestEnv())
    const decision = await evaluateSsoPolicy(asked, scoped(b), config, 'someone@example.test')
    expect(decision.required).toBe(true)
  })

  it('takes an isolation level', async () => {
    const level = await scoped().transaction(
      async tx =>
        rows<{ l: string }>(
          await tx.execute(sql`select current_setting('transaction_isolation') as l`)
        ),
      { isolationLevel: 'serializable' }
    )
    expect(level).toEqual([{ l: 'serializable' }])
  })

  it('still names a platform admin who acted without being a member', async () => {
    const [admin] = await fixtures
      .insert(users)
      .values({
        email: `${crypto.randomUUID()}@example.test`,
        name: 'Pat Platform',
        isGlobalAdmin: true,
      })
      .returning()
    const seen = await unseenActors(scoped(), [admin?.id ?? null, null])
    expect([...seen.values()]).toEqual([
      { name: 'Pat Platform', email: admin?.email, isGlobalAdmin: true },
    ])
  })
})

describe('what a trace says of it', () => {
  it('statements sharing the connection each keep their own scope, and one failing leaves the rest', async () => {
    const db = scoped()
    const read = () => db.select({ id: tenants.id }).from(tenants)
    const bad = db.execute(sql`select 1/0`).then(() => 'ran', pgErrorCode)
    const [x, code, y, owner] = await Promise.all([read(), bad, read(), handle.db.$count(tenants)])
    expect([x, code, y]).toEqual([[{ id: a.tenant.id }], '22012', [{ id: a.tenant.id }]])
    expect(owner).toBeGreaterThan(1)
    // More than share one hold, with other work waiting for the connection.
    const many = await Promise.all(Array.from({ length: 250 }, read))
    expect(many.every(r => r.length === 1)).toBe(true)
  })

  it('every span carries the setting and whether its own handle was held to one organisation', async () => {
    const flagsOf = async (mode: 'off' | 'enforce', db: () => object) => {
      const spans: RecordedSpan[] = []
      const cfg = testHost.config(createTestEnv({ TENANT_SCOPE_MODE: mode }))
      const tracer = tracerFor(cfg, { store: async batch => void spans.push(...batch), db })
      const trace = tracer.startTrace({ name: 'rls' })
      trace.span({ name: 'child' }).end()
      trace.end()
      await tracer.flush()
      expect(spans).toHaveLength(2)
      return spans.map(s => [
        s.attributes['rocketflare.rls.enabled'],
        s.attributes['rocketflare.rls.scoped'],
      ])
    }
    expect(await flagsOf('enforce', () => scoped())).toEqual([
      [true, true],
      [true, true],
    ])
    expect(await flagsOf('enforce', () => handle.db)).toEqual([
      [true, false],
      [true, false],
    ])
    expect(await flagsOf('off', () => handle.db)).toEqual([
      [false, false],
      [false, false],
    ])
  })
})
