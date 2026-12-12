/**
 * A unit's upload target that OWNS its files (`PluginUploadTarget.owner`, F63), as kit-core's
 * `documents` target owns knowledge-base originals: `confirm` records each row with the target's
 * id as its scope, and the kit's file service asks the owner about it. `GET /api/files/:id` is the
 * same 404 as no file unless `canRead` says yes; `DELETE /api/files/:id` is that 404 for a reader
 * the owner hides the record from, else the owner's 409, so the row and the bytes stay; the unit's
 * own delete still removes both. A target with no owner is an ordinary upload, as before.
 */
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { files } from '@rocketflare/kit-sdk/schema-symbols'
import { type PluginUploadTarget, recordStoredFile } from '@rocketflare/kit-sdk/uploads'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { directUpload } from '@rocketflare/kit-testkit/internal/uploads'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

/** The files whose record this reader may open; anything else is hidden. */
const readable = new Set<string>()

function recordingTarget(id: `${string}.${string}`, owned: boolean): PluginUploadTarget {
  return {
    id,
    permission: { action: 'create', subject: 'File' },
    maxBytes: 64,
    ...(owned && {
      owner: {
        canRead: async (_db, _scope, fileId) => readable.has(fileId),
        deleteRefusal: { message: 'Delete the record instead', code: 'owned_by_record' },
      },
    }),
    async confirm(ctx, upload) {
      const row = await recordStoredFile(ctx.db, upload.storage, {
        tenantId: ctx.tenantId,
        ownerUserId: ctx.userId,
        scope: id,
        key: upload.key,
        filename: upload.filename,
        contentType: upload.contentType,
        sizeBytes: upload.size,
      })
      return { body: { fileId: row.id } }
    },
  }
}

const owned = recordingTarget('upowner.records', true)
const plain = recordingTarget('upowner.plain', false)

withServerPlugins([
  { shared: { id: 'upowner' }, uploadTargets: [owned, plain] },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

const FILE = { bytes: 'a signed record', name: 'record.txt', type: 'text/plain' }

async function uploaded(target: PluginUploadTarget) {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const env = createTestEnv()
  const res = await directUpload(env, cookie, target.id, FILE)
  expect(res.status).toBe(201)
  const { fileId } = await json<{ fileId: string }>(res)
  const row = await db.query.files.findFirst({ where: eq(files.id, fileId) })
  if (!row) throw new Error('confirm wrote no row')
  const call = (method: string) =>
    request(`/api/files/${fileId}`, { method, headers: cookie }, { env })
  return { env, fileId, row, tenantId: tenant.id, call }
}

describe('an upload target that owns its files', () => {
  it('records the row under the target’s id', async () => {
    const { row } = await uploaded(owned)
    expect(row.scope).toBe(owned.id)
  })

  it('refuses GET and DELETE through /api/files to a reader the owner hides it from, and keeps it', async () => {
    const { env, row, call } = await uploaded(owned)
    expect((await call('GET')).status).toBe(404)
    const del = await call('DELETE')
    expect(del.status).toBe(404)
    expect(await json(del)).toMatchObject({ statusCode: 404 })
    expect(await db.query.files.findFirst({ where: eq(files.id, row.id) })).toBeDefined()
    expect(stubs(env).files.objects.has(row.key)).toBe(true)
  })

  it('serves a reader the owner admits, and still refuses the direct delete with the owner’s 409', async () => {
    const { env, fileId, row, call } = await uploaded(owned)
    readable.add(fileId)
    expect((await call('GET')).status).toBe(200)
    const del = await call('DELETE')
    expect(del.status).toBe(409)
    expect(await json(del)).toMatchObject({ code: 'owned_by_record', statusCode: 409 })
    expect(stubs(env).files.objects.has(row.key)).toBe(true)
  })

  it('goes, row and bytes, through the unit’s own delete', async () => {
    const { env, fileId, row, tenantId, call } = await uploaded(owned)
    // The unit's own path: the bytes through its store, then the row, tenant-scoped.
    const storage = testPlatform(env).storage
    if (!storage) throw new Error('the test env has a FILES bucket')
    await storage.delete(row.key)
    await db.delete(files).where(and(eq(files.id, fileId), eq(files.tenantId, tenantId)))
    expect(await db.query.files.findFirst({ where: eq(files.id, fileId) })).toBeUndefined()
    expect(stubs(env).files.objects.has(row.key)).toBe(false)
    expect((await call('GET')).status).toBe(404)
  })
})

describe('an upload target with no owner', () => {
  it('is an ordinary upload: served, and deleted by its uploader', async () => {
    const { env, row, call } = await uploaded(plain)
    expect((await call('GET')).status).toBe(200)
    expect((await call('DELETE')).status).toBe(204)
    expect(await db.query.files.findFirst({ where: eq(files.id, row.id) })).toBeUndefined()
    expect(stubs(env).files.objects.has(row.key)).toBe(false)
  })
})
