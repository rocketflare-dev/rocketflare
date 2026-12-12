/**
 * `listKnowledgeDocuments` and `readKnowledgeDocumentText`, a unit's reads over the documents it
 * (or a sync) wrote: what the SDK adds over kit-ai's reads — a required source prefix and a limit
 * held to 1–500. Visibility and tenancy are kit-ai's
 * (`packages/kit-ai/tests/api/knowledge-source-reads.test.ts`).
 */
import { documents } from '@rocketflare/kit-ai/schema'
import { accessScopeForUser } from '@rocketflare/kit-core/permissions/internal/access'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { listKnowledgeDocuments, readKnowledgeDocumentText } from '../../src/knowledge'

const db = setupTestDatabase()

async function reader() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  return {
    tenantId: tenant.id,
    userId: user.id,
    ctx: { db, scope: await accessScopeForUser(db, tenant.id, user.id) },
  }
}

/** `count` tenant-wide documents under `source`, in one insert. */
async function seed(tenantId: string, userId: string, source: string, count: number) {
  return db
    .insert(documents)
    .values(
      Array.from({ length: count }, (_, i) => ({
        tenantId,
        ownerUserId: userId,
        title: `Page ${String(i).padStart(3, '0')}`,
        source,
        contentType: 'text/plain',
        sizeBytes: 4,
        content: 'text',
        chunkCount: 0,
        status: 'indexed' as const,
      }))
    )
    .returning({ id: documents.id })
}

describe('listKnowledgeDocuments', () => {
  it('refuses an empty source prefix: a unit lists its own documents', async () => {
    const r = await reader()
    await expect(listKnowledgeDocuments(r.ctx, { sourcePrefix: '' })).rejects.toMatchObject({
      statusCode: 400,
      code: 'invalid_source',
    })
  })

  it('holds the limit to 1–500', async () => {
    const r = await reader()
    await seed(r.tenantId, r.userId, 'sync:many', 501)
    const count = async (limit?: number) =>
      (await listKnowledgeDocuments(r.ctx, { sourcePrefix: 'sync:', limit })).length
    expect(await count()).toBe(500)
    expect(await count(10_000)).toBe(500)
    expect(await count(3)).toBe(3)
    expect(await count(2.9)).toBe(2)
    expect(await count(0)).toBe(1)
    expect(await count(-5)).toBe(1)
  })
})

describe('readKnowledgeDocumentText', () => {
  it("reads a document's text, and null for one the reader cannot see", async () => {
    const r = await reader()
    const [doc] = await seed(r.tenantId, r.userId, 'sync:one', 1)
    expect(await readKnowledgeDocumentText(r.ctx, doc?.id ?? '')).toBe('text')
    const stranger = await reader()
    expect(await readKnowledgeDocumentText(stranger.ctx, doc?.id ?? '')).toBeNull()
  })
})
