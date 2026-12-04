/**
 * The restrictable resources the app's unit list composes: the kit's documents come first, with
 * the same key, noun and usage key, so the group-delete refusal counts and words them first, and
 * a resource's grants are written and read back through the registry by its key.
 */

import { documentGroups, documents } from '@rocketflare/kit-ai/schema'
import {
  countGroupGrants,
  grantsForResources,
  setResourceGroups,
  visibilityResourceFor,
  visibilityResources,
} from '@rocketflare/kit-core/permissions/internal/access'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { groups, groupTypes } from '@/db/schema'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'

const db = setupTestDatabase()

describe("the app's visibility resources", () => {
  it('starts with the kit’s documents', () => {
    const [first] = visibilityResources(testHost.units)
    expect(first).toMatchObject({ key: 'document', noun: 'document', usageKey: 'documents' })
    expect(visibilityResourceFor(testHost.units, 'document')).toBe(first)
  })

  it('counts documents first, zero included, and only the tenant’s own grants', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const empty = await countGroupGrants(db, testHost.units, tenant.id, [])
    expect(Object.keys(empty)[0]).toBe('documents')
    expect(empty.documents).toBe(0)

    const [type] = await db
      .insert(groupTypes)
      .values({ tenantId: tenant.id, name: 'T' })
      .returning()
    const [group] = await db
      .insert(groups)
      .values({ tenantId: tenant.id, groupTypeId: type?.id ?? '', name: 'Finance' })
      .returning()
    const [doc] = await db
      .insert(documents)
      .values({ tenantId: tenant.id, title: 'Pinned' })
      .returning()
    const groupId = group?.id ?? ''
    const docId = doc?.id ?? ''

    expect(
      await setResourceGroups(db, testHost.units, { tenantId: tenant.id }, 'document', docId, {
        visibility: 'groups',
        groupIds: [groupId],
      })
    ).toEqual([groupId])
    const [row] = await db.select().from(documents).where(eq(documents.id, docId))
    expect(row?.visibility).toBe('groups')
    expect(
      (await grantsForResources(db, testHost.units, tenant.id, 'document', [docId])).get(docId)
    ).toEqual([{ id: groupId, name: 'Finance', typeName: 'T' }])
    expect((await countGroupGrants(db, testHost.units, tenant.id, [groupId])).documents).toBe(1)

    await setResourceGroups(db, testHost.units, { tenantId: tenant.id }, 'document', docId, {
      visibility: 'tenant',
      groupIds: [],
    })
    const left = await db
      .select()
      .from(documentGroups)
      .where(and(eq(documentGroups.tenantId, tenant.id), eq(documentGroups.documentId, docId)))
    expect(left).toEqual([])
  })

  it('reads back only the tenant’s own grant rows, even on a row naming its document', async () => {
    const a = await createTestTenantWithUser(db, 'owner')
    const b = await createTestTenantWithUser(db, 'owner')
    const [doc] = await db
      .insert(documents)
      .values({ tenantId: a.tenant.id, title: 'Theirs to name' })
      .returning()
    const [type] = await db
      .insert(groupTypes)
      .values({ tenantId: b.tenant.id, name: 'B type' })
      .returning()
    const [group] = await db
      .insert(groups)
      .values({ tenantId: b.tenant.id, groupTypeId: type?.id ?? '', name: 'B group' })
      .returning()
    const docId = doc?.id ?? ''
    // A row only a bug could write: tenant B's grant on tenant A's document.
    await db
      .insert(documentGroups)
      .values({ tenantId: b.tenant.id, documentId: docId, groupId: group?.id ?? '' })
    const grants = await grantsForResources(db, testHost.units, a.tenant.id, 'document', [docId])
    expect(grants.get(docId)).toBeUndefined()
  })
})
