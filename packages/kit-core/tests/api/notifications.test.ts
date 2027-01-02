/**
 * `/api/notifications`: list / unread-count / read, scoped to (tenant, user).
 */

import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { notify, rewordNotificationsByData } from '../../src/notifications/notifications'
import { notifications } from '../../src/notifications/tables/notifications'

const db = setupTestDatabase()

describe('/api/notifications', () => {
  it('lists mine newest-first, counts unread, marks by ids and all', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    for (const i of [1, 2, 3]) {
      await notify(db, {
        tenantId: tenant.id,
        userId: user.id,
        type: 'system',
        title: `n${i}`,
        data: { i },
      })
    }
    const other = await createTestUser(db)
    await linkUserToTenant(db, other.id, tenant.id, 'member')
    await notify(db, { tenantId: tenant.id, userId: other.id, type: 'system', title: 'not mine' })
    const theirs = await db.query.notifications.findFirst({
      where: eq(notifications.userId, other.id),
    })
    const readAt = async (id: string | undefined) =>
      (await db.query.notifications.findFirst({ where: eq(notifications.id, id ?? '') }))?.readAt

    const list = await json<{
      items: Array<{ id: string; title: string }>
      pagination: { total: number }
    }>(await request('/api/notifications', { headers: cookie }))
    expect(list.pagination.total).toBe(3)
    expect(list.items.map(i => i.title)).toEqual(['n3', 'n2', 'n1'])
    expect(
      (
        await json<{ count: number }>(
          await request('/api/notifications/unread-count', { headers: cookie })
        )
      ).count
    ).toBe(3)

    // A colleague's id beside one of mine marks only mine, and a second time changes nothing.
    const mine = list.items[0]?.id
    const markOne = async () =>
      json(
        await request(
          '/api/notifications/read',
          { method: 'POST', headers: cookie },
          { json: { ids: [mine, theirs?.id] } }
        )
      )
    expect(await markOne()).toEqual({ updated: 1 })
    const first = await readAt(mine)
    expect(first).toBeInstanceOf(Date)
    expect(await markOne()).toEqual({ updated: 0 })
    expect(await readAt(mine)).toEqual(first)
    expect(
      (
        await json<{ count: number }>(
          await request('/api/notifications/unread-count', { headers: cookie })
        )
      ).count
    ).toBe(2)
    const unread = await json<{ items: unknown[]; pagination: { total: number } }>(
      await request('/api/notifications?unreadOnly=true', { headers: cookie })
    )
    expect(unread.items).toHaveLength(2)
    expect(unread.pagination.total).toBe(2)
    const all = await request(
      '/api/notifications/read',
      { method: 'POST', headers: cookie },
      { json: { all: true } }
    )
    expect(await json(all)).toEqual({ updated: 2 })
    expect(await readAt(theirs?.id)).toBeNull()
    expect(
      (
        await json<{ count: number }>(
          await request('/api/notifications/unread-count', { headers: cookie })
        )
      ).count
    ).toBe(0)
  })

  it('tenant isolation: the same user in another tenant sees a separate inbox', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { tenant: other } = await createTestTenantWithUser(db, 'owner')
    await linkUserToTenant(db, user.id, other.id, 'member')
    await notify(db, { tenantId: tenant.id, userId: user.id, type: 'system', title: 'A' })
    const headers = sessionCookieHeader(await createTestSession(db, user.id, other.id))
    // Row-level security off, a mode an app may run: only the query's own tenant filter is left.
    const env = createTestEnv({ TENANT_SCOPE_MODE: 'off' })
    const ask = async (path: string, init: RequestInit = {}, body?: unknown) =>
      json(await request(path, { ...init, headers }, { env, ...(body ? { json: body } : {}) }))
    expect(await ask('/api/notifications/unread-count')).toEqual({ count: 0 })
    expect(await ask('/api/notifications')).toMatchObject({ items: [], pagination: { total: 0 } })
    expect(await ask('/api/notifications/read', { method: 'POST' }, { all: true })).toEqual({
      updated: 0,
    })
  })

  it('marking read tells that person’s other windows, and nobody when nothing changed', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    await notify(db, { tenantId: tenant.id, userId: user.id, type: 'system', title: 'one' })
    const env = createTestEnv()
    const read = () =>
      request(
        '/api/notifications/read',
        { method: 'POST', headers: cookie },
        { json: { all: true }, env }
      )
    expect(await json(await read())).toEqual({ updated: 1 })
    const told = {
      tenantId: tenant.id,
      args: [
        'broadcastToUsers',
        [user.id],
        expect.objectContaining({ type: 'notification.read', tenantId: tenant.id }),
      ],
    }
    expect(stubs(env).hub.broadcasts).toEqual([told])
    expect(await json(await read())).toEqual({ updated: 0 })
    expect(stubs(env).hub.broadcasts).toEqual([told])
  })

  it('401 unauthenticated; 400 for a bad read body', async () => {
    expect((await request('/api/notifications')).status).toBe(401)
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request(
      '/api/notifications/read',
      { method: 'POST', headers: cookie },
      { json: { ids: [] } }
    )
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ code: 'validation_failed' })
  })
})

describe('rewordNotificationsByData', () => {
  it('rewords the unread ones about the value, and nothing read, about another value or in another tenant', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { user: elsewhere, tenant: other } = await createTestTenantWithUser(db, 'member')
    const type = `reword_${tenant.id.slice(0, 8)}`
    const ask = (tenantId: string, userId: string, thingId: string, as = type) =>
      notify(db, {
        tenantId,
        userId,
        type: as,
        title: 'Approve',
        body: 'Approve all of it',
        data: { thingId },
      })
    await ask(tenant.id, user.id, 'a')
    await ask(tenant.id, user.id, 'a')
    await ask(tenant.id, user.id, 'b')
    await ask(other.id, elsewhere.id, 'a')
    await ask(tenant.id, user.id, 'a', `${type}_other`)
    // One of the two about `a` here is already read: it keeps its words.
    const [read] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.tenantId, tenant.id),
          eq(notifications.type, type),
          sql`${notifications.data} ->> 'thingId' = 'a'`
        )
      )
      .limit(1)
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(eq(notifications.id, read?.id as string))

    const n = await rewordNotificationsByData(db, tenant.id, type, 'thingId', ['a'], {
      body: 'Approve the terms',
      data: { thingId: 'a', tab: 'terms' },
    })
    expect(n).toBe(1)

    const rows = await db
      .select({
        tenantId: notifications.tenantId,
        body: notifications.body,
        data: notifications.data,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .where(eq(notifications.type, type))
    const reworded = rows.filter(r => r.body === 'Approve the terms')
    expect(reworded).toHaveLength(1)
    expect(reworded[0]).toMatchObject({
      tenantId: tenant.id,
      readAt: null,
      data: { thingId: 'a', tab: 'terms' },
    })
    // The read one, the one about `b` and the other tenant's keep their words.
    expect(rows.filter(r => r.body === 'Approve all of it')).toHaveLength(3)
    expect(
      await rewordNotificationsByData(db, tenant.id, type, 'thingId', [], { body: 'x', data: {} })
    ).toBe(0)
  })
})
