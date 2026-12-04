/**
 * The knowledge unit's relation parts (`@rocketflare/kit-ai/knowledge/relations`), spread into the
 * shell's `users` and `tenants` relations (`db/schema/relations.ts`), and a document reaching its
 * kit-core file: typed (never `never`) and read back. Part of the knowledge feature: it leaves with
 * it (`schema-relations.test.ts` says why each case checks both).
 */
import { type DocumentRow, documents } from '@rocketflare/kit-ai/schema'
import { eq } from 'drizzle-orm'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { type FileRow, files, tenants, users } from '@/db/schema'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'

const db = setupTestDatabase()

describe("the knowledge unit's relations", () => {
  it('a document reads its kit-core file, and its owner and tenant read it back', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'admin')
    const [file] = await db
      .insert(files)
      .values({
        tenantId: tenant.id,
        ownerUserId: user.id,
        scope: 'documents',
        key: `tenants/${tenant.id}/documents/${crypto.randomUUID()}-probe.txt`,
        filename: 'probe.txt',
        contentType: 'text/plain',
        sizeBytes: 5,
      })
      .returning()
    if (!file) throw new Error('no file')
    const [doc] = await db
      .insert(documents)
      .values({
        tenantId: tenant.id,
        ownerUserId: user.id,
        title: 'probe',
        contentType: 'text/plain',
        sizeBytes: 5,
        fileId: file.id,
      })
      .returning()
    if (!doc) throw new Error('no document')

    // kit-ai's `documents` reaching kit-core's `files` through its own `one()`.
    const row = await db.query.documents.findFirst({
      where: eq(documents.id, doc.id),
      columns: { id: true },
      with: { file: true, owner: { columns: { id: true } } },
    })
    expectTypeOf(row?.file).toEqualTypeOf<FileRow | null | undefined>()
    expectTypeOf(row?.owner).toEqualTypeOf<{ id: string } | null | undefined>()
    expect(row?.file?.id).toBe(file.id)
    expect(row?.owner?.id).toBe(user.id)

    // The knowledge part on `users` and `tenants`, beside kit-core's `files`.
    const owner = await db.query.users.findFirst({
      where: eq(users.id, user.id),
      columns: { id: true },
      with: { files: { columns: { id: true } }, documents: { columns: { id: true } } },
    })
    expectTypeOf(owner?.documents).toEqualTypeOf<Pick<DocumentRow, 'id'>[] | undefined>()
    expect(owner?.files).toEqual([{ id: file.id }])
    expect(owner?.documents).toEqual([{ id: doc.id }])

    const org = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenant.id),
      columns: { id: true },
      with: { documents: { columns: { id: true } } },
    })
    expect(org?.documents).toEqual([{ id: doc.id }])
  })
})
