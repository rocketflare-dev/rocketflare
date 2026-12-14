/**
 * `markNotificationsReadByData` / `rewordNotificationsByData` (`@rocketflare/kit-sdk/events`):
 * a unit settles its own notifications once what they asked for is done, by a key in their `data`
 * (an approval request answered). Each touches only the type and the values named, in the one
 * tenant, and answers the count.
 */

import { notifications } from '@kit-app/db/schema'
import {
  markNotificationsReadByData,
  notify,
  rewordNotificationsByData,
} from '@rocketflare/kit-sdk/events'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const TYPE = 'fixture.approval_requested'
let a: { tenantId: string; userId: string }
let b: { tenantId: string; userId: string }

async function ask(who: { tenantId: string; userId: string }, recordId: string, type = TYPE) {
  await notify(db, { ...who, type, title: 'Approve this', body: 'Waiting', data: { recordId } })
}

async function rowsOf(userId: string) {
  return db.select().from(notifications).where(eq(notifications.userId, userId))
}

beforeAll(async () => {
  const one = await createTestTenantWithUser(db)
  const two = await createTestTenantWithUser(db)
  a = { tenantId: one.tenant.id, userId: one.user.id }
  b = { tenantId: two.tenant.id, userId: two.user.id }
})

describe('settling notifications by a key in their data', () => {
  it('marks read only the type and values named, in the one tenant', async () => {
    await ask(a, 'r1')
    await ask(a, 'r2')
    await ask(a, 'r1', 'fixture.other')
    await ask(b, 'r1')

    expect(await markNotificationsReadByData(db, a.tenantId, TYPE, 'recordId', ['r1'])).toBe(1)

    const mine = await rowsOf(a.userId)
    const read = (type: string, recordId: string) =>
      mine.find(r => r.type === type && (r.data as { recordId?: string }).recordId === recordId)
        ?.readAt
    expect(read(TYPE, 'r1')).not.toBeNull()
    expect(read(TYPE, 'r2')).toBeNull()
    expect(read('fixture.other', 'r1')).toBeNull()
    expect((await rowsOf(b.userId))[0]?.readAt).toBeNull()
    expect(await markNotificationsReadByData(db, a.tenantId, TYPE, 'recordId', [])).toBe(0)
  })

  it('rewords only the type and values named, in the one tenant', async () => {
    await ask(a, 'r3')
    await ask(b, 'r3')

    const words = { body: 'Answered', data: { recordId: 'r3', answered: true } }
    expect(await rewordNotificationsByData(db, a.tenantId, TYPE, 'recordId', ['r3'], words)).toBe(1)

    const reworded = (await rowsOf(a.userId)).find(
      r => (r.data as { recordId?: string }).recordId === 'r3'
    )
    expect(reworded).toMatchObject({ body: 'Answered', data: { recordId: 'r3', answered: true } })
    expect((await rowsOf(b.userId)).find(r => r.body === 'Answered')).toBeUndefined()
  })
})
