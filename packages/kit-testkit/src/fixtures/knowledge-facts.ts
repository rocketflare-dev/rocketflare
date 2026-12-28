/**
 * Seeding knowledge facts straight into the tables, for the review, card and tool tests:
 * a document (optionally restricted to groups), a staging entity, a fact on it. No extraction and
 * no model — the state each test needs is written as it is, so the test reads as the situation it
 * covers.
 */

import { overrideKnowledgeEntityTypesForTests } from '@rocketflare/kit-ai/knowledge/facts/internal/registry'
import type { EntityTypeRegistration } from '@rocketflare/kit-ai/knowledge/facts/types'
import type { AiKnowledgeDatabase } from '@rocketflare/kit-ai/knowledge/internal/database'
import { searchChunks } from '@rocketflare/kit-ai/knowledge/internal/retrieval'
import {
  documentGroups,
  documents,
  knowledgeEntities,
  knowledgeFacts,
} from '@rocketflare/kit-ai/schema'
import type {
  FactState,
  PossibleMatchCandidate,
  SourceKind,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { fullAccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { and, eq } from 'drizzle-orm'
import { testHost } from './entry-points'
import { testPlatform } from './platform'

export async function seedDocument(
  db: AiKnowledgeDatabase,
  input: {
    tenantId: string
    title: string
    ownerUserId?: string | null
    groupIds?: string[]
    /** When it was added, and written. */
    createdAt?: Date
  }
) {
  const [doc] = await db
    .insert(documents)
    .values({
      tenantId: input.tenantId,
      title: input.title,
      contentType: 'text/plain',
      content: input.title,
      status: 'indexed',
      ownerUserId: input.ownerUserId ?? null,
      visibility: input.groupIds ? 'groups' : 'tenant',
      ...(input.createdAt ? { createdAt: input.createdAt, writtenAt: input.createdAt } : {}),
    })
    .returning()
  if (!doc) throw new Error('no document')
  for (const groupId of input.groupIds ?? []) {
    await db
      .insert(documentGroups)
      .values({ tenantId: input.tenantId, documentId: doc.id, groupId })
  }
  return doc
}

export async function seedEntity(
  db: AiKnowledgeDatabase,
  input: {
    tenantId: string
    name: string
    type?: string
    aliases?: string[]
    possibleMatches?: PossibleMatchCandidate[]
    reviewerUserId?: string | null
  }
) {
  const [entity] = await db
    .insert(knowledgeEntities)
    .values({
      tenantId: input.tenantId,
      type: input.type ?? 'crm.customer',
      name: input.name,
      aliases: input.aliases ?? [],
      possibleMatches: input.possibleMatches ?? null,
      reviewerUserId: input.reviewerUserId ?? null,
    })
    .returning()
  if (!entity) throw new Error('no entity')
  return entity
}

export async function seedFact(
  db: AiKnowledgeDatabase,
  input: {
    tenantId: string
    entityId: string
    documentId: string
    key?: string
    value: unknown
    /** The entity the value names, as `<kind>:<type>:<id>` (`valueRefOf`). */
    valueRef?: string | null
    state?: FactState
    confidence?: number
    sourceKind?: SourceKind
    observedAt?: Date
    reviewerUserId?: string | null
    entityKind?: 'staging' | 'domain'
    entityType?: string
    validFrom?: Date | null
    validTo?: Date | null
    quote?: string
  }
) {
  const [fact] = await db
    .insert(knowledgeFacts)
    .values({
      tenantId: input.tenantId,
      entityKind: input.entityKind ?? 'staging',
      entityType: input.entityType ?? 'crm.customer',
      entityId: input.entityId,
      key: input.key ?? 'monthly_fee_gbp',
      value: input.value,
      valueText: String(input.value),
      valueRef: input.valueRef ?? null,
      documentId: input.documentId,
      quote: input.quote ?? `The fee is ${String(input.value)}.`,
      sourceKind: input.sourceKind ?? 'upload',
      confidence: input.confidence ?? 0.9,
      state: input.state ?? 'accepted',
      observedAt: input.observedAt ?? new Date(),
      reviewerUserId: input.reviewerUserId ?? null,
      validFrom: input.validFrom ?? null,
      validTo: input.validTo ?? null,
    })
    .returning()
  if (!fact) throw new Error('no fact')
  return fact
}

/** Link two seeded facts as a conflict, both `conflicting` (what extraction writes). */
export async function linkConflict(
  db: AiKnowledgeDatabase,
  tenantId: string,
  ...ids: string[]
): Promise<void> {
  for (const id of ids) {
    await db
      .update(knowledgeFacts)
      .set({ state: 'conflicting', conflictsWith: ids.filter(other => other !== id) })
      .where(and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.id, id)))
  }
}

/**
 * What a search of one organisation's knowledge finds with nothing withheld (every group's
 * documents, as a global admin's search sees them): the hits in rank order. For a test proving
 * that something it stored is searchable, and searchable only in its own organisation.
 */
export function searchOrganisation(
  db: AiKnowledgeDatabase,
  env: TestEnv,
  tenantId: string,
  query: string,
  limit = 5
) {
  return searchChunks(db, testHost.config(env), testPlatform(env), fullAccessScope(tenantId), {
    query,
    limit,
  })
}

/**
 * The knowledge entity types the code under test reads are `types` (a test's own, in place of the
 * units' declarations), until `null` puts the units' back. The test kit's api setup puts them back
 * after every file.
 */
export function useKnowledgeEntityTypes(types: readonly EntityTypeRegistration[] | null): void {
  overrideKnowledgeEntityTypesForTests(types ? () => types : null)
}
