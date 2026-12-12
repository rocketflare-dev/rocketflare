/**
 * The reads a unit has over the documents it (or a sync) wrote: `listSourceDocuments` (by source
 * prefix) and `readDocumentText` (one document's whole text). Both read under the caller's
 * `AccessScope`: tenant AND `visibleDocuments`, so a hidden document is absent from the list and
 * reads as `null`, the same answer as one that does not exist. kit-sdk's
 * `listKnowledgeDocuments` / `readKnowledgeDocumentText` are their entries
 * (`packages/kit-sdk/tests/api/knowledge-reads.test.ts`).
 */

import { DOCUMENT_WINDOW_CHARS } from '@rocketflare/kit-contracts/ai/embeddings'
import { accessScopeForUser } from '@rocketflare/kit-core/permissions/internal/access'
import {
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { listSourceDocuments, readDocumentText } from '../../src/knowledge/documents/documents'
import { documents } from '../../src/schema'

const db = setupTestDatabase()

/** A `documents` row written directly: this file tests reading, not ingesting. */
async function seedDocument(
  tenantId: string,
  ownerUserId: string,
  values: Partial<typeof documents.$inferInsert> = {}
) {
  const [row] = await db
    .insert(documents)
    .values({
      tenantId,
      ownerUserId,
      title: 'Page',
      source: 'upload',
      contentType: 'text/markdown',
      sizeBytes: 0,
      content: null,
      chunkCount: 0,
      status: 'indexed',
      ...values,
    })
    .returning()
  return row as typeof documents.$inferSelect
}

/** A tenant with its owner, and a member who owns nothing. */
async function tenantWithReaders() {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'member')
  const other = await createTestUser(db)
  await linkUserToTenant(db, other.id, tenant.id, 'member')
  return {
    tenantId: tenant.id,
    ownerId: owner.id,
    ownerScope: await accessScopeForUser(db, tenant.id, owner.id),
    otherScope: await accessScopeForUser(db, tenant.id, other.id),
  }
}

describe('listSourceDocuments', () => {
  it("lists the reader's tenant documents under the prefix, by title, without the hidden ones", async () => {
    const t = await tenantWithReaders()
    const b = await seedDocument(t.tenantId, t.ownerId, {
      title: 'Beta',
      source: 'wiki:space-1',
      externalId: 'page-b',
      content: 'beta',
    })
    const a = await seedDocument(t.tenantId, t.ownerId, {
      title: 'Alpha',
      source: 'wiki:space-2',
      externalId: 'page-a',
    })
    // The owner's alone: groups visibility with no grant.
    const hidden = await seedDocument(t.tenantId, t.ownerId, {
      title: 'Gamma',
      source: 'wiki:space-1',
      visibility: 'groups',
    })
    // Not under the prefix: another source, and a LIKE pattern's lookalike.
    await seedDocument(t.tenantId, t.ownerId, { title: 'Upload', source: 'upload' })
    await seedDocument(t.tenantId, t.ownerId, { title: 'Lookalike', source: 'wikiX:space' })
    // Another tenant's, under the same prefix.
    const elsewhere = await createTestTenantWithUser(db, 'owner')
    await seedDocument(elsewhere.tenant.id, elsewhere.user.id, { source: 'wiki:space-1' })

    const other = await listSourceDocuments(db, t.otherScope, {
      sourcePrefix: 'wiki:',
      limit: 500,
    })
    expect(other).toEqual([
      {
        id: a.id,
        title: 'Alpha',
        source: 'wiki:space-2',
        externalId: 'page-a',
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      },
      {
        id: b.id,
        title: 'Beta',
        source: 'wiki:space-1',
        externalId: 'page-b',
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
      },
    ])
    // No text in a list row.
    expect(Object.keys(other[0] ?? {})).not.toContain('content')

    const owner = await listSourceDocuments(db, t.ownerScope, {
      sourcePrefix: 'wiki:',
      limit: 500,
    })
    expect(owner.map(d => d.title)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(owner.map(d => d.id)).toContain(hidden.id)

    // The prefix is literal: `_` is no wildcard.
    const literal = await listSourceDocuments(db, t.ownerScope, {
      sourcePrefix: 'wiki_',
      limit: 500,
    })
    expect(literal).toEqual([])
  })

  it('answers at most the limit', async () => {
    const t = await tenantWithReaders()
    for (const title of ['One', 'Two', 'Three']) {
      await seedDocument(t.tenantId, t.ownerId, { title, source: 'sync:a' })
    }
    const rows = await listSourceDocuments(db, t.ownerScope, { sourcePrefix: 'sync:', limit: 2 })
    expect(rows.map(d => d.title)).toEqual(['One', 'Three'])
  })
})

describe('readDocumentText', () => {
  it('reads the whole text across windows', async () => {
    const t = await tenantWithReaders()
    const text = 'x'.repeat(DOCUMENT_WINDOW_CHARS * 2 + 17)
    const doc = await seedDocument(t.tenantId, t.ownerId, { content: text, sizeBytes: text.length })
    expect(await readDocumentText(db, t.otherScope, doc.id, 2_000_000)).toBe(text)
  })

  it('stops at maxChars, a window at a time', async () => {
    const t = await tenantWithReaders()
    const text = 'y'.repeat(DOCUMENT_WINDOW_CHARS * 3)
    const doc = await seedDocument(t.tenantId, t.ownerId, { content: text, sizeBytes: text.length })
    const read = await readDocumentText(db, t.ownerScope, doc.id, 10)
    expect(read).toBe('y'.repeat(DOCUMENT_WINDOW_CHARS))
  })

  it('answers null for a hidden, absent, textless or other-tenant document alike', async () => {
    const t = await tenantWithReaders()
    const hidden = await seedDocument(t.tenantId, t.ownerId, {
      content: 'private',
      visibility: 'groups',
    })
    const textless = await seedDocument(t.tenantId, t.ownerId, { status: 'pending' })
    const elsewhere = await createTestTenantWithUser(db, 'owner')
    const foreign = await seedDocument(elsewhere.tenant.id, elsewhere.user.id, {
      content: 'theirs',
    })

    expect(await readDocumentText(db, t.ownerScope, hidden.id, 2_000_000)).toBe('private')
    expect(await readDocumentText(db, t.otherScope, hidden.id, 2_000_000)).toBeNull()
    expect(await readDocumentText(db, t.ownerScope, crypto.randomUUID(), 2_000_000)).toBeNull()
    expect(await readDocumentText(db, t.ownerScope, textless.id, 2_000_000)).toBeNull()
    expect(await readDocumentText(db, t.ownerScope, foreign.id, 2_000_000)).toBeNull()
  })
})
