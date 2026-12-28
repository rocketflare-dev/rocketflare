/**
 * When a document was written (`documents.written_at`): what an ingest and an upsert set it to, who
 * may correct it, and that its facts move with it.
 */
import { loadConfig } from '@kit-app/config'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { seedEntity, seedFact } from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { isRead, markFactsReading } from '../../src/knowledge/facts/unread'
import { documents, knowledgeFacts } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()
const WRITTEN = new Date('2022-03-04T00:00:00Z')

let tenantId: string
let owner: { id: string; cookie: Record<string, string> }
let colleague: { id: string; cookie: Record<string, string> }
let stranger: { id: string; cookie: Record<string, string> }

async function member(tenant: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant))
  return { id: user.id, cookie }
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  owner = await member(tenantId)
  colleague = await member(tenantId)
  stranger = await member((await createTestTenant(db)).id)
})

const rowOf = async (id: string) => {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.tenantId, tenantId)))
  if (!row) throw new Error('no document')
  return row
}

const paste = async (body: object) => {
  const res = await request(
    '/api/ai/documents/ingest',
    { method: 'POST', headers: owner.cookie },
    { env, json: body }
  )
  return { status: res.status, body: await json<{ id: string }>(res) }
}

const sync = async (text: string, writtenAt?: Date) =>
  (
    await ingestText(
      db,
      loadConfig(env),
      testPlatform(env),
      {
        tenantId,
        userId: owner.id,
        title: 'Terms',
        text,
        source: 'example:terms',
        externalId: 'terms-1',
        writtenAt,
      },
      { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
    )
  ).document.id

const redate = (id: string, writtenOn: string, who = owner) =>
  request(
    `/api/ai/documents/${id}/written`,
    { method: 'PUT', headers: who.cookie },
    { env, json: { writtenOn } }
  )

describe('the date an ingest gives', () => {
  it('is the day it was told, else now; a day to come is a 400', async () => {
    const told = await paste({ title: 'Old', text: 'An old contract.', writtenOn: '2022-03-04' })
    expect((await rowOf(told.body.id)).writtenAt).toEqual(WRITTEN)
    const before = Date.now()
    const untold = await paste({ title: 'New', text: 'A new note.' })
    expect((await rowOf(untold.body.id)).writtenAt.getTime()).toBeGreaterThanOrEqual(before)
    expect((await paste({ title: 'x', text: 'x', writtenOn: '2999-01-01' })).status).toBe(400)
  })

  it('a synced item keeps its date while its text stands, and gets a new one with a new text', async () => {
    const id = await sync('The fee is 285.', WRITTEN)
    expect(await sync('The fee is 285.')).toBe(id)
    expect((await rowOf(id)).writtenAt).toEqual(WRITTEN)

    const before = Date.now()
    await sync('The fee is 310.')
    expect((await rowOf(id)).writtenAt.getTime()).toBeGreaterThanOrEqual(before)

    // The same text, and the source now says when it was written.
    await sync('The fee is 310.', WRITTEN)
    expect((await rowOf(id)).writtenAt).toEqual(WRITTEN)
  })
})

describe('PUT /api/ai/documents/:id/written', () => {
  it('moves the document’s facts, and only its own, and asks for it to be read again', async () => {
    const { body: doc } = await paste({ title: 'Dated', text: 'The fee is due next month.' })
    const { body: other } = await paste({ title: 'Other', text: 'Another note entirely.' })
    const entity = await seedEntity(db, { tenantId, name: 'Dated Co' })
    const fact = { tenantId, entityId: entity.id, value: 1 }
    const mine = await seedFact(db, { ...fact, documentId: doc.id })
    const theirs = await seedFact(db, { ...fact, documentId: other.id })
    const row = await rowOf(doc.id)
    await markFactsReading(db, { ...row, tenantId }, { readWith: 'a model' })
    expect(isRead(await rowOf(doc.id), 'a model')).toBe(true)

    expect((await redate(doc.id, '2022-03-04')).status).toBe(200)

    const observed = async (id: string) =>
      (await db.query.knowledgeFacts.findFirst({ where: eq(knowledgeFacts.id, id) }))?.observedAt
    expect(await observed(mine.id)).toEqual(WRITTEN)
    expect(await observed(theirs.id)).toEqual(theirs.observedAt)
    expect(isRead(await rowOf(doc.id), 'a model')).toBe(false)

    // A reading that began under the old date does not count as one under the new.
    await markFactsReading(db, { ...row, tenantId }, { readWith: 'a model' })
    expect(isRead(await rowOf(doc.id), 'a model')).toBe(false)
    await markFactsReading(db, { ...(await rowOf(doc.id)), tenantId }, { readWith: 'a model' })
    expect(isRead(await rowOf(doc.id), 'a model')).toBe(true)
  })

  it('is the owner’s to change: a colleague 403, another organisation 404, a day to come 400', async () => {
    const { body: doc } = await paste({ title: 'Mine', text: 'Only mine to date.' })
    const { writtenAt } = await rowOf(doc.id)
    expect((await redate(doc.id, '2022-03-04', colleague)).status).toBe(403)
    expect((await redate(doc.id, '2022-03-04', stranger)).status).toBe(404)
    expect((await redate(doc.id, '2999-01-01')).status).toBe(400)
    expect((await rowOf(doc.id)).writtenAt).toEqual(writtenAt)
  })
})
