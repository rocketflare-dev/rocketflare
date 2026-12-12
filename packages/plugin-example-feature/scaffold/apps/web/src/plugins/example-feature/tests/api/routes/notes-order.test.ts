/**
 * The notes routes' answers byte for byte, and the ORDER of their checks where the CRUD file does
 * not pin it: the body is validated before anything else, the role is checked before the id's
 * shape, the id's shape before the row, the row before the own-row rule. Written against the
 * routes as they were before their checks moved into the plugin's services, and kept so a later
 * route rewrite cannot reorder them: a 404 that becomes a 403 tells a caller the row exists.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { EXAMPLE_FEATURE_FLAG } from '@rocketflare/plugin-example-feature/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/example-feature'
const MISSING = '00000000-0000-4000-8000-000000000000'

let tenantId: string
let ownerCookie: Record<string, string>
let memberCookie: Record<string, string>

async function setFlagFor(tenant: string, enabled: boolean) {
  const { featureFlags, tenantFeatureOverrides } = allTables(db)
  await db
    .insert(featureFlags)
    .values({ key: EXAMPLE_FEATURE_FLAG, state: 'off' })
    .onConflictDoNothing()
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId: tenant, flagKey: EXAMPLE_FEATURE_FLAG, enabled })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { enabled },
    })
}

async function createNote(headers: Record<string, string>, title: string) {
  const res = await request(`${BASE}/notes`, { method: 'POST', headers }, { json: { title } })
  expect(res.status).toBe(201)
  return json<{ id: string }>(res)
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenantId))
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenantId))
  await setFlagFor(tenantId, true)
})

afterAll(async () => {
  const { tenantFeatureOverrides } = allTables(db)
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, EXAMPLE_FEATURE_FLAG),
        inArray(tenantFeatureOverrides.tenantId, [tenantId])
      )
    )
})

const notFoundId = { error: 'Not found: id', statusCode: 404, code: 'not_found' }
const noteNotFound = { error: 'Note not found', statusCode: 404, code: 'not_found' }

describe('an id that is not a UUID', () => {
  it('is the same 404 on read, patch and delete — never a database error', async () => {
    const id = 'not-a-uuid'
    const read = await request(`${BASE}/notes/${id}`, { headers: memberCookie })
    const patch = await request(
      `${BASE}/notes/${id}`,
      { method: 'PATCH', headers: memberCookie },
      { json: { title: 'x' } }
    )
    const del = await request(`${BASE}/notes/${id}`, { method: 'DELETE', headers: memberCookie })
    for (const res of [read, patch, del]) {
      expect(res.status).toBe(404)
      expect(await json(res)).toEqual(notFoundId)
    }
  })
})

describe('a note that does not exist', () => {
  it('is a 404 before the own-row rule could answer 403, on patch and delete', async () => {
    // A member may not edit a note that is not theirs, so a 403 here would mean the rule ran
    // first — and would confirm to them that the id exists.
    const patch = await request(
      `${BASE}/notes/${MISSING}`,
      { method: 'PATCH', headers: memberCookie },
      { json: { title: 'x' } }
    )
    const del = await request(`${BASE}/notes/${MISSING}`, {
      method: 'DELETE',
      headers: memberCookie,
    })
    const read = await request(`${BASE}/notes/${MISSING}`, { headers: memberCookie })
    for (const res of [patch, del, read]) {
      expect(res.status).toBe(404)
      expect(await json(res)).toEqual(noteNotFound)
    }
  })

  it('is a 400 when the patch body is refused, before the id is looked at', async () => {
    for (const id of [MISSING, 'not-a-uuid']) {
      const res = await request(
        `${BASE}/notes/${id}`,
        { method: 'PATCH', headers: memberCookie },
        { json: {} }
      )
      expect(res.status).toBe(400)
      expect(await json(res)).toMatchObject({
        error: expect.stringMatching(/^\d+ fields? (is|are) not valid — /),
        statusCode: 400,
        code: 'validation_failed',
      })
    }
  })
})

describe('the own-row rule', () => {
  it('answers a member editing another’s note with the action in the message', async () => {
    const note = await createNote(ownerCookie, 'Owner’s')
    const patch = await request(
      `${BASE}/notes/${note.id}`,
      { method: 'PATCH', headers: memberCookie },
      { json: { title: 'x' } }
    )
    expect(patch.status).toBe(403)
    expect(await json(patch)).toEqual({
      error: 'You do not have permission to update this note',
      statusCode: 403,
      code: 'forbidden',
    })
    const del = await request(`${BASE}/notes/${note.id}`, {
      method: 'DELETE',
      headers: memberCookie,
    })
    expect(del.status).toBe(403)
    expect(await json(del)).toEqual({
      error: 'You do not have permission to delete this note',
      statusCode: 403,
      code: 'forbidden',
    })
  })

  it('treats an unowned note as nobody’s: a member may not edit it, an admin may', async () => {
    const { exampleNotes } = allTables(db)
    const [row] = await db
      .insert(exampleNotes)
      .values({ tenantId, ownerUserId: null, title: 'Unowned' })
      .returning()
    const id = row?.id ?? ''
    const refused = await request(
      `${BASE}/notes/${id}`,
      { method: 'PATCH', headers: memberCookie },
      { json: { title: 'x' } }
    )
    expect(refused.status).toBe(403)
    const allowed = await request(
      `${BASE}/notes/${id}`,
      { method: 'PATCH', headers: ownerCookie },
      { json: { title: 'Edited by the owner' } }
    )
    expect(allowed.status).toBe(200)
    expect(await json(allowed)).toMatchObject({
      id,
      title: 'Edited by the owner',
      ownerUserId: null,
    })
  })
})

describe('the answers', () => {
  it('lists in the one paginated shape, newest first, and refuses a page size of 0', async () => {
    const first = await createNote(memberCookie, 'First')
    const second = await createNote(memberCookie, 'Second')
    const res = await request(`${BASE}/notes?page=1&pageSize=1`, { headers: memberCookie })
    expect(res.status).toBe(200)
    const body = await json<{ items: { id: string }[]; pagination: Record<string, number> }>(res)
    expect(Object.keys(body)).toEqual(['items', 'pagination'])
    expect(body.items.map(n => n.id)).toEqual([second.id])
    expect(body.pagination).toMatchObject({ page: 1, pageSize: 1 })
    expect(body.pagination.total).toBeGreaterThanOrEqual(2)
    expect(first.id).not.toBe(second.id)

    const refused = await request(`${BASE}/notes?pageSize=0`, { headers: memberCookie })
    expect(refused.status).toBe(400)
  })

  it('creates with 201 and the row, reads it back equal, and deletes with an empty 204', async () => {
    const res = await request(
      `${BASE}/notes`,
      { method: 'POST', headers: memberCookie },
      { json: { title: 'Shape', body: 'b' } }
    )
    expect(res.status).toBe(201)
    const created = await json<Record<string, unknown>>(res)
    expect(Object.keys(created).sort()).toEqual(
      ['body', 'createdAt', 'id', 'ownerUserId', 'tenantId', 'title', 'updatedAt'].sort()
    )
    const read = await request(`${BASE}/notes/${created.id}`, { headers: memberCookie })
    expect(await json(read)).toEqual(created)
    const del = await request(`${BASE}/notes/${created.id}`, {
      method: 'DELETE',
      headers: memberCookie,
    })
    expect(del.status).toBe(204)
    expect(await del.text()).toBe('')
  })

  it('answers the ping with 202 and the job, and the link with its url and lifetime', async () => {
    const env = createTestEnv()
    const ping = await request(`${BASE}/ping`, { method: 'POST', headers: memberCookie }, { env })
    expect(ping.status).toBe(202)
    expect(Object.keys(await json<Record<string, unknown>>(ping))).toEqual([
      'jobId',
      'type',
      'enqueuedAt',
    ])
    const link = await request(`${BASE}/ping-link`, { method: 'POST', headers: memberCookie })
    expect(link.status).toBe(200)
    const body = await json<{ url: string; expiresInSeconds: number }>(link)
    expect(Object.keys(body)).toEqual(['url', 'expiresInSeconds'])
    expect(body.expiresInSeconds).toBe(600)
  })
})
