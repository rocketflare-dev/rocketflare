/**
 * `storeUploadedFile` / `recordStoredFile` (`@rocketflare/kit-sdk/uploads`): a unit stores a
 * document and writes the kit's `files` row for it, the row `/api/files/:id` serves and a unit's
 * own table points at. The key sits under the tenant's prefix (so `tenant.purge` removes it), the
 * filename is sanitised, and a row that cannot be written leaves no object behind.
 */

import { files } from '@kit-app/db/schema'
import { recordStoredFile, storeUploadedFile } from '@rocketflare/kit-sdk/uploads'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { MemoryStorage } from '@rocketflare/kit-testkit/unit'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

describe('storing a file from a unit', () => {
  it('puts the bytes under the tenant’s prefix and writes the files row', async () => {
    const { tenant, user } = await createTestTenantWithUser(db)
    const storage = new MemoryStorage()
    const row = await storeUploadedFile(db, storage, {
      tenantId: tenant.id,
      ownerUserId: user.id,
      scope: 'uploads',
      file: new Blob(['%PDF-1.7 invoice'], { type: 'application/pdf' }),
      filename: '../Invoice 42 (final).pdf',
      contentType: 'application/pdf',
    })
    expect(row.key.startsWith(`tenants/${tenant.id}/uploads/`)).toBe(true)
    expect(row.filename).toBe('Invoice_42_final_.pdf')
    expect(storage.objects.has(row.key)).toBe(true)
    const [stored] = await db.select().from(files).where(eq(files.id, row.id))
    expect(stored).toMatchObject({
      tenantId: tenant.id,
      ownerUserId: user.id,
      scope: 'uploads',
      contentType: 'application/pdf',
      sizeBytes: 16,
    })
  })

  it('records an object already stored, and refuses a key outside the tenant’s prefix', async () => {
    const { tenant, user } = await createTestTenantWithUser(db)
    const other = await createTestTenantWithUser(db)
    const storage = new MemoryStorage()
    const key = `tenants/${tenant.id}/uploads/${crypto.randomUUID()}-a.pdf`
    await storage.put(key, new Blob(['x']), { contentType: 'application/pdf' })
    const input = {
      tenantId: tenant.id,
      ownerUserId: user.id,
      scope: 'uploads' as const,
      filename: 'a.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1,
    }
    const row = await recordStoredFile(db, storage, { ...input, key })
    expect(row.key).toBe(key)
    const foreign = `tenants/${other.tenant.id}/uploads/${crypto.randomUUID()}-a.pdf`
    await expect(recordStoredFile(db, storage, { ...input, key: foreign })).rejects.toThrow(
      /outside the tenant's prefix/
    )
  })

  it('deletes the object when the row cannot be written', async () => {
    const { tenant } = await createTestTenantWithUser(db)
    const storage = new MemoryStorage()
    await expect(
      storeUploadedFile(db, storage, {
        tenantId: tenant.id,
        // No such user: the owner FK refuses the row.
        ownerUserId: crypto.randomUUID(),
        scope: 'uploads',
        file: new Blob(['x']),
        filename: 'a.pdf',
        contentType: 'application/pdf',
      })
    ).rejects.toThrow()
    expect(storage.objects.size).toBe(0)
  })
})
