/**
 * `/api/files` end to end over the in-memory R2 bucket, its files arriving through the `avatars`
 * and `uploads` targets of `/api/uploads` (`tests/api/uploads.test.ts` covers the flow itself):
 * avatar upload sets `users.avatarUrl`
 * and stores the object; MIME allowlist (415) and size cap (413); download streams the bytes with
 * Content-Type / Cache-Control / ETag; tenant isolation (404); delete = owner or admin+. Plus the
 * header matrix the document viewer depends on: a PDF is `inline` AND framable (`SAMEORIGIN` +
 * `frame-ancestors 'self'`, on the 304 as well), an avatar is inline but never framable, and
 * nothing else on this origin is either.
 */

import { activityEvents, files, pendingUploads, tenantUsers, users } from '@kit-app/db/schema'
import { uploadResponseSchema } from '@rocketflare/kit-contracts/files'
import {
  createTestEnv,
  stubs,
  type TestEnv,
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
import { directUpload, type TestUploadFile } from '@rocketflare/kit-testkit/internal/uploads'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

/** A real 1×1 PNG so the declared type and the bytes agree. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

async function tenantWithOwner() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  return {
    owner: user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

async function memberOf(tenantId: string, role: 'member' | 'admin' = 'member') {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return { user, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)) }
}

/** The direct upload (presign → PUT → confirm), answering the confirm — or the refusal. */
function upload(
  env: TestEnv,
  cookie: Record<string, string>,
  file: TestUploadFile,
  target = 'avatars'
) {
  return directUpload(env, cookie, target, file)
}

const png = (name = 'me.png') => ({ bytes: PNG_BYTES, name, type: 'image/png' })

describe('the avatars and uploads targets', () => {
  it('201 → row, object in R2, users.avatarUrl = /api/files/<id>, activity recorded', async () => {
    const { owner, tenant, cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const res = await upload(env, cookie, png('My Photo.png'))
    expect(res.status).toBe(201)
    const body = uploadResponseSchema.parse(await json(res))
    expect(body).toMatchObject({
      tenantId: tenant.id,
      ownerUserId: owner.id,
      scope: 'avatars',
      filename: 'My_Photo.png',
      contentType: 'image/png',
      sizeBytes: PNG_BYTES.byteLength,
      url: `/api/files/${body.id}`,
    })

    const row = await db.query.files.findFirst({ where: eq(files.id, body.id) })
    expect(row?.key).toMatch(
      new RegExp(`^tenants/${tenant.id}/avatars/[0-9a-f-]{36}-My_Photo.png$`)
    )
    const stored = stubs(env).files.objects.get(row?.key ?? '')
    expect(stored).toBeDefined()
    expect(Buffer.from(stored?.body ?? new Uint8Array()).equals(PNG_BYTES)).toBe(true)
    expect(stored?.httpMetadata?.contentType).toBe('image/png')

    const [user] = await db.select().from(users).where(eq(users.id, owner.id))
    expect(user?.avatarUrl).toBe(`/api/files/${body.id}`)

    const activity = await db
      .select()
      .from(activityEvents)
      .where(and(eq(activityEvents.tenantId, tenant.id), eq(activityEvents.subjectId, body.id)))
    expect(activity.map(a => a.type)).toEqual(['file.uploaded'])
  })

  it('members may upload (create File) — 401 without a session', async () => {
    const { tenant } = await tenantWithOwner()
    const env = createTestEnv()
    const { cookie } = await memberOf(tenant.id)
    expect((await upload(env, cookie, png())).status).toBe(201)
    const anon = await upload(env, {}, png())
    expect(anon.status).toBe(401)
    expect(await json(anon)).toMatchObject({ error: expect.any(String), statusCode: 401 })
  })

  it('415 unsupported_media_type for a non-image avatar, before any URL is handed out', async () => {
    const { cookie, tenant } = await tenantWithOwner()
    const env = createTestEnv()
    const bad = await upload(env, cookie, { bytes: 'hello', name: 'notes.txt', type: 'text/plain' })
    expect(bad.status).toBe(415)
    expect(await json(bad)).toMatchObject({
      error: expect.any(String),
      statusCode: 415,
      code: 'unsupported_media_type',
    })
    expect(stubs(env).files.objects.size).toBe(0)

    expect(
      await db.select().from(pendingUploads).where(eq(pendingUploads.tenantId, tenant.id))
    ).toEqual([])
  })

  it('413 payload_too_large above MAX_UPLOAD_BYTES (any scope)', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const big = new Uint8Array(6 * 1024 * 1024)
    const res = await upload(
      env,
      cookie,
      { bytes: big, name: 'big.bin', type: 'application/octet-stream' },
      'uploads'
    )
    expect(res.status).toBe(413)
    expect(await json(res)).toMatchObject({ statusCode: 413, code: 'payload_too_large' })
    expect(stubs(env).files.objects.size).toBe(0)
  })

  it('400 unknown_upload_target for a target nobody declared; 400 file_empty for nothing', async () => {
    const { cookie } = await tenantWithOwner()
    const res = await upload(createTestEnv(), cookie, png(), 'secrets')
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ statusCode: 400, code: 'unknown_upload_target' })
    const empty = await upload(createTestEnv(), cookie, {
      bytes: '',
      name: 'a.png',
      type: 'image/png',
    })
    expect(empty.status).toBe(400)
    expect(await json(empty)).toMatchObject({ statusCode: 400, code: 'file_empty' })
  })

  it('503 storage_not_configured without the FILES binding', async () => {
    const { cookie } = await tenantWithOwner()
    const res = await upload(createTestEnv({ FILES: undefined }), cookie, png())
    expect(res.status).toBe(503)
    expect(await json(res)).toMatchObject({ code: 'storage_not_configured' })
  })
})

describe('GET /api/files/:id', () => {
  it('streams the bytes with Content-Type, Cache-Control: private and an ETag (304 on match)', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const { id } = uploadResponseSchema.parse(await json(await upload(env, cookie, png())))

    const res = await request(`/api/files/${id}`, { headers: cookie }, { env })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(res.headers.get('content-length')).toBe(String(PNG_BYTES.byteLength))
    expect(res.headers.get('content-disposition')).toBe('inline')
    const etag = res.headers.get('etag')
    expect(etag).toMatch(/^".+"$/)
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG_BYTES)).toBe(true)

    const cached = await request(
      `/api/files/${id}`,
      { headers: { ...cookie, 'If-None-Match': etag ?? '' } },
      { env }
    )
    expect(cached.status).toBe(304)
    expect(cached.headers.get('etag')).toBe(etag)
  })

  it('never answers 304 to somebody whose access ended, though their browser holds the file', async () => {
    const { tenant, cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const file = { bytes: 'the plan', name: 'plan.txt', type: 'text/plain' }
    const { id } = uploadResponseSchema.parse(
      await json(await upload(env, cookie, file, 'uploads'))
    )
    const leaver = await memberOf(tenant.id)
    const first = await request(`/api/files/${id}`, { headers: leaver.cookie }, { env })
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('private, no-cache')
    const headers = { ...leaver.cookie, 'If-None-Match': first.headers.get('etag') ?? '' }
    await first.body?.cancel()
    expect((await request(`/api/files/${id}`, { headers }, { env })).status).toBe(304)

    await db
      .delete(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, leaver.user.id)))
    const after = await request(`/api/files/${id}`, { headers }, { env })
    expect([401, 403, 404]).toContain(after.status)
  })

  it('non-image uploads are served as attachments (no same-origin HTML execution)', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const up = await upload(
      env,
      cookie,
      { bytes: '<script>alert(1)</script>', name: 'evil.html', type: 'text/html' },
      'uploads'
    )
    expect(up.status).toBe(201)
    const { id } = uploadResponseSchema.parse(await json(up))
    const res = await request(`/api/files/${id}`, { headers: cookie }, { env })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="evil.html"')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('framing: a PDF is inline AND framable (304 too); an image is inline but never framable', async () => {
    // Two separate properties. `Content-Disposition: inline` decides whether the browser renders
    // the bytes instead of saving them; `X-Frame-Options`/`frame-ancestors` decide whether a page
    // may put them in an `<object>`. The viewer needs BOTH for a PDF, and `DENY` forbids framing
    // by our own origin too — so fixing the disposition alone leaves an empty embed.
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const up = await upload(
      env,
      cookie,
      { bytes: '%PDF-1.4 fake', name: 'report.pdf', type: 'application/pdf' },
      'uploads'
    )
    const { id } = uploadResponseSchema.parse(await json(up))

    const res = await request(`/api/files/${id}`, { headers: cookie }, { env })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toBe('inline')
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')

    // The revalidation the `<object>` sends on a second view: relax framing there as well, or the
    // embed works once and then goes blank.
    const etag = res.headers.get('etag') as string
    const revalidated = await request(
      `/api/files/${id}`,
      { headers: { ...cookie, 'If-None-Match': etag } },
      { env }
    )
    expect(revalidated.status).toBe(304)
    expect(revalidated.headers.get('x-frame-options')).toBe('SAMEORIGIN')

    // An avatar renders in place but is NOT framable: inline and embeddable are separate lists so
    // that an app adding an inline type does not silently widen the framing hole.
    const avatar = uploadResponseSchema.parse(await json(await upload(env, cookie, png())))
    const img = await request(`/api/files/${avatar.id}`, { headers: cookie }, { env })
    expect(img.headers.get('content-disposition')).toBe('inline')
    expect(img.headers.get('x-frame-options')).toBe('DENY')
    expect(img.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })

  it('the embeddable flag never leaks: an uploaded HTML file and a JSON route stay DENY', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const { id } = uploadResponseSchema.parse(
      await json(
        await upload(
          env,
          cookie,
          { bytes: '<b>hi</b>', name: 'page.html', type: 'text/html' },
          'uploads'
        )
      )
    )
    const html = await request(`/api/files/${id}`, { headers: cookie }, { env })
    expect(html.headers.get('content-disposition')).toBe('attachment; filename="page.html"')
    expect(html.headers.get('x-frame-options')).toBe('DENY')

    // The flag is per request (a context variable), so the next response is unaffected.
    const shell = await request('/api/me', { headers: cookie }, { env })
    expect(shell.headers.get('x-frame-options')).toBe('DENY')
    expect(shell.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  })

  it('is tenant-scoped: another tenant gets 404; a bad id is 404; no session is 401', async () => {
    const a = await tenantWithOwner()
    const b = await tenantWithOwner()
    // Row-level security off, a mode an app may run: only the query's own tenant filter is left.
    const env = createTestEnv({ TENANT_SCOPE_MODE: 'off' })
    const { id } = uploadResponseSchema.parse(await json(await upload(env, a.cookie, png())))

    const cross = await request(`/api/files/${id}`, { headers: b.cookie }, { env })
    expect(cross.status).toBe(404)
    expect(await json(cross)).toMatchObject({ statusCode: 404, code: 'not_found' })
    expect((await request('/api/files/not-a-uuid', { headers: a.cookie }, { env })).status).toBe(
      404
    )
    expect((await request(`/api/files/${id}`, {}, { env })).status).toBe(401)
  })
})

describe('DELETE /api/files/:id', () => {
  it('uploader deletes own file (204, object gone, avatarUrl cleared); other member 403; admin 204', async () => {
    const { tenant, cookie: ownerCookie } = await tenantWithOwner()
    const env = createTestEnv()
    const uploader = await memberOf(tenant.id)
    const other = await memberOf(tenant.id)
    const admin = await memberOf(tenant.id, 'admin')

    // Own avatar → delete clears avatarUrl
    const mine = uploadResponseSchema.parse(await json(await upload(env, uploader.cookie, png())))
    const denied = await request(
      `/api/files/${mine.id}`,
      { method: 'DELETE', headers: other.cookie },
      { env }
    )
    expect(denied.status).toBe(403)
    expect(await json(denied)).toMatchObject({ statusCode: 403, code: 'forbidden' })

    const ok = await request(
      `/api/files/${mine.id}`,
      { method: 'DELETE', headers: uploader.cookie },
      { env }
    )
    expect(ok.status).toBe(204)
    expect(await db.query.files.findFirst({ where: eq(files.id, mine.id) })).toBeUndefined()
    expect(stubs(env).files.objects.size).toBe(0)
    const [me] = await db.select().from(users).where(eq(users.id, uploader.user.id))
    expect(me?.avatarUrl).toBeNull()
    expect(
      (await request(`/api/files/${mine.id}`, { headers: uploader.cookie }, { env })).status
    ).toBe(404)

    // Someone else's upload → admin and owner may delete (manage File)
    const theirs = uploadResponseSchema.parse(
      await json(await upload(env, uploader.cookie, png('doc.png'), 'uploads'))
    )
    expect(
      (
        await request(
          `/api/files/${theirs.id}`,
          { method: 'DELETE', headers: admin.cookie },
          { env }
        )
      ).status
    ).toBe(204)
    const again = uploadResponseSchema.parse(
      await json(await upload(env, uploader.cookie, png('doc2.png'), 'uploads'))
    )
    expect(
      (await request(`/api/files/${again.id}`, { method: 'DELETE', headers: ownerCookie }, { env }))
        .status
    ).toBe(204)
    const activity = await db
      .select()
      .from(activityEvents)
      .where(and(eq(activityEvents.tenantId, tenant.id), eq(activityEvents.type, 'file.deleted')))
    expect(activity.length).toBe(3)
  })

  it('cannot delete across tenants (404)', async () => {
    const a = await tenantWithOwner()
    const b = await tenantWithOwner()
    // Row-level security off, a mode an app may run: only the query's own tenant filter is left.
    const env = createTestEnv({ TENANT_SCOPE_MODE: 'off' })
    const { id } = uploadResponseSchema.parse(await json(await upload(env, a.cookie, png())))
    expect(
      (await request(`/api/files/${id}`, { method: 'DELETE', headers: b.cookie }, { env })).status
    ).toBe(404)
    expect(stubs(env).files.objects.size).toBe(1)
  })
})
