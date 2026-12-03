/**
 * Who may read a knowledge document, as SQL, and the documents' entry in the registry of
 * restrictable resources (`@rocketflare/kit-core/permissions/internal/access`). kit-ai owns the
 * `documents` and `document_groups` tables, so it contributes the resource on its unit
 * (`kit-unit.ts`, `visibilityResources`) rather than kit-core knowing them; the kit's units come
 * first in the app's list, so documents stay the first resource counted, worded and found.
 *
 * The predicate is ANDed with the tenant predicate and never replaces it; `bypass` (admin-level)
 * drops the visibility half but never the unit-collection half.
 */

import type { VisibilityResource } from '@rocketflare/kit-core/permissions/internal/access'
import {
  type AccessScope,
  sharedWithMyGroups,
} from '@rocketflare/kit-core/permissions/internal/access-sql'
import { groups, groupTypes } from '@rocketflare/kit-core/schema'
import { and, count, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { AiKnowledgeDatabase } from '../internal/database'
import { documentGroups } from '../tables/document-groups'
import { documents } from '../tables/documents'

/**
 * The unit-collection half of document visibility: a `core` document, or one of a unit this
 * reader may open (`scope.domains`). `undefined` only for a maintenance scope (bypass, no list).
 */
export function visibleDocumentDomains(scope: AccessScope): SQL | undefined {
  if (!scope.domains) return scope.bypass ? undefined : sql`${documents.domain} = 'core'`
  if (scope.domains.length === 0) return sql`${documents.domain} = 'core'`
  const ids = sql.join(
    scope.domains.map(id => sql`${id}`),
    sql`, `
  )
  return sql`(${documents.domain} = 'core' or ${documents.domain} in (${ids}))`
}

/**
 * Who may read a document: its unit's collection first (`visibleDocumentDomains`, applied to
 * admins too), then `visibility` and its group grants (dropped for an admin-level `bypass`).
 */
export function visibleDocuments(scope: AccessScope): SQL | undefined {
  const domain = visibleDocumentDomains(scope)
  if (scope.bypass) return domain
  const owned = scope.userId ? sql`${documents.ownerUserId} = ${scope.userId}` : sql`false`
  const shared = sharedWithMyGroups(scope, 'document_groups', 'document_id', sql`${documents.id}`)
  const visible = sql`(${documents.visibility} = 'tenant' or ${owned} or ${shared})`
  return domain ? sql`(${visible} and ${domain})` : visible
}

/** The documents' entry in the registry of restrictable resources. */
export const documentVisibility: VisibilityResource = {
  key: 'document',
  noun: 'document',
  usageKey: 'documents',
  predicate: visibleDocuments,
  setGroups: async (tx, tenantId, resourceId, input, groupIds) => {
    await tx
      .update(documents)
      .set({ visibility: input.visibility })
      .where(and(eq(documents.id, resourceId), eq(documents.tenantId, tenantId)))
    await tx
      .delete(documentGroups)
      .where(and(eq(documentGroups.tenantId, tenantId), eq(documentGroups.documentId, resourceId)))
    if (groupIds.length > 0) {
      await tx
        .insert(documentGroups)
        .values(groupIds.map(groupId => ({ tenantId, documentId: resourceId, groupId })))
        .onConflictDoNothing()
    }
  },
  grantRows: (db, tenantId, resourceIds) =>
    db
      .select({
        resourceId: documentGroups.documentId,
        id: groups.id,
        name: groups.name,
        typeName: groupTypes.name,
      })
      .from(documentGroups)
      .innerJoin(groups, eq(groups.id, documentGroups.groupId))
      .innerJoin(groupTypes, eq(groupTypes.id, groups.groupTypeId))
      .where(
        and(eq(documentGroups.tenantId, tenantId), inArray(documentGroups.documentId, resourceIds))
      ),
  countGrants: async (db: AiKnowledgeDatabase, tenantId, groupIds) => {
    const [row] = await db
      .select({ n: count() })
      .from(documentGroups)
      .where(and(eq(documentGroups.tenantId, tenantId), inArray(documentGroups.groupId, groupIds)))
    return row?.n ?? 0
  },
}
