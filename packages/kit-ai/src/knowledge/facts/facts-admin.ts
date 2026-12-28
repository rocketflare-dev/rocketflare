/**
 * Knowledge facts as a person reads and reviews them — everything `routes/knowledge.ts` answers.
 * Each entry point checks, in this order, before any query:
 *
 * 1. the tenant's `knowledge-facts` flag (`auth.features`, never the ability — a global admin's
 *    `manage all` must not open a dark surface): off → 404 `feature_disabled`, for every role, as
 *    the mount gate answers;
 * 2. its CASL action from `auth.ability`: `read KnowledgeFact` to read, `update KnowledgeFact` to
 *    act (403);
 * 3. a raw path id (`requireUuid`, 404 `Not found: id`), after the 403.
 *
 * Then the rules of `facts-read.ts` / `review.ts`: the reader is built from `auth` here
 * (`reviewReaderOf`: the access scope, the person, and whether they may `manage KnowledgeFact`),
 * a fact is read through its document's visibility (hidden = the absent 404), and acting on an
 * item is its reviewer's or a manager's (403). Every action records its activity row through the
 * caller's `defer` and nudges through the caller's `realtime`, after it commits.
 */

import type {
  DocumentFactsResponse,
  EntityActionResponse,
  EntityCard,
  EntityConnections,
  EntityTarget,
  FactHitGroup,
  FactReviewAction,
  FactReviewRequest,
  FactReviewResponse,
  KnowledgeEntityListQuery,
  KnowledgeMap,
  KnowledgeMapQuery,
  KnowledgeReviewItem,
  KnowledgeReviewQuery,
  PromoteCandidatesResponse,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { hasFeature } from '@rocketflare/kit-core/features/internal/flags'
import { ConflictError, ForbiddenError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { pageWindow } from '@rocketflare/kit-core/http/pagination'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import {
  enqueueJob,
  requireJobsQueue,
  type ValidatedJobs,
} from '@rocketflare/kit-core/jobs/internal/producer'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { and, eq, sql } from 'drizzle-orm'
import type { AiConfig } from '../../config'
import { AiNotConfiguredError } from '../../models/internal/errors'
import { documents } from '../../schema'
import { visibleDocuments } from '../documents/document-visibility'
import type { AiKnowledgeDatabase } from '../internal/database'
import { changeFact, undoFactDecision } from './fact-change'
import { readEntityConnections, readKnowledgeMap } from './facts-map'
import {
  getEntityCard,
  listKnowledgeEntities,
  listReviewItems,
  type ReviewReader,
  readDocumentFacts,
} from './internal/facts-read'
import { factsForQuery } from './internal/lookup'
import { type EntityTypeUnit, knowledgeEntityTypes } from './internal/registry'
import {
  keepEntitySeparate,
  mergeEntity,
  promoteCandidates,
  promoteEntity,
  reviewFact,
} from './internal/review'
import { currentReader } from './reader'

import { claimDocuments, releaseClaims } from './unread'

/** The feature these entry points serve; off for the tenant = the surface does not exist. */
const KNOWLEDGE_FACTS_FEATURE = 'knowledge-facts'

/** Who reads, in which tenant. `tenantId` is the auth context's, never the request's. */
interface KnowledgeFactsScope {
  db: AiKnowledgeDatabase
  /** The app's units (`unitsOf(c)`): whose entity types are registered. */
  units: readonly EntityTypeUnit[]
  tenantId: string
  auth: AuthContext
}

/** An action: the activity row's `defer` and the nudges' `realtime`. */
interface KnowledgeFactsDeps extends KnowledgeFactsScope {
  defer: Defer
  realtime: Realtime
}

/** The flag first, then the action: a dark surface is the same 404 for every role. */
function admit(auth: AuthContext, action: 'read' | 'update'): void {
  if (!hasFeature(auth, KNOWLEDGE_FACTS_FEATURE)) {
    throw new NotFoundError('Not found', ERROR_CODES.featureDisabled)
  }
  assertCan(auth.ability, action, 'KnowledgeFact')
}

/** The reader the review rules read, from the auth context alone. */
export function reviewReaderOf(auth: AuthContext): ReviewReader {
  return {
    scope: accessScopeOf(auth),
    userId: auth.user.id,
    canManage: auth.ability.can('manage', 'KnowledgeFact'),
  }
}

/** `GET /api/knowledge/review`: open items addressed to me, everyone's for a manager. */
export async function listReviewItemsAs(
  deps: KnowledgeFactsScope,
  query: KnowledgeReviewQuery
): Promise<{ items: KnowledgeReviewItem[]; total: number }> {
  admit(deps.auth, 'read')
  return listReviewItems(deps.db, deps.units, reviewReaderOf(deps.auth), query)
}

/** `GET /api/knowledge/mentioned?q=`: the facts about the entities a search query names. */
export async function mentionedFactsAs(
  deps: KnowledgeFactsScope,
  q: string
): Promise<{ entities: FactHitGroup[] }> {
  admit(deps.auth, 'read')
  return { entities: await factsForQuery(deps.db, deps.units, accessScopeOf(deps.auth), q) }
}

/** `GET /api/knowledge/documents/:id/facts`: a hidden or absent document is the same 404. */
export async function documentFactsAs(
  deps: KnowledgeFactsScope,
  rawId: string | undefined
): Promise<DocumentFactsResponse> {
  admit(deps.auth, 'read')
  return readDocumentFacts(
    deps.db,
    deps.units,
    accessScopeOf(deps.auth),
    requireUuid(rawId, 'id'),
    doc => mayEditDocument(deps.auth, doc)
  )
}

const mayEditDocument = (
  auth: AuthContext,
  doc: { ownerUserId: string | null; tenantId: string | null }
) => auth.ability.can('update', tenantInstance('Document', doc, auth.tenantId))

/**
 * `POST /api/knowledge/documents/:id/facts/read`: read one document again, its text unchanged or
 * not. A hidden document is the 404 an absent one is, then `update` on THIS document (403). It joins
 * the documents an admin asked for (`unread.ts`): one claim, the daily limit, the same job.
 */
export async function readDocumentAgainAs(
  deps: KnowledgeFactsScope & {
    cfg: AiConfig
    platform: Pick<Platform, 'ai'>
    jobs: ValidatedJobs | null | undefined
    defer: Defer
  },
  rawId: string | undefined
): Promise<DocumentFactsResponse> {
  const { db, units, cfg, platform, tenantId, auth, defer } = deps
  admit(auth, 'read')
  const id = requireUuid(rawId, 'id')
  const [doc] = await db
    .select({
      ownerUserId: documents.ownerUserId,
      tenantId: documents.tenantId,
      status: documents.status,
      contentHash: documents.contentHash,
      hasText: sql<boolean>`${documents.content} is not null`,
    })
    .from(documents)
    .where(
      and(
        eq(documents.tenantId, tenantId),
        eq(documents.id, id),
        visibleDocuments(accessScopeOf(auth))
      )
    )
  if (!doc) throw new NotFoundError('Document not found')
  if (!mayEditDocument(auth, doc)) {
    throw new ForbiddenError('You can only read again documents you added')
  }
  if (doc.status !== 'indexed' || !doc.hasText) {
    throw new ConflictError('This document has no text to read yet', 'document_not_indexed')
  }
  const jobs = requireJobsQueue(deps.jobs)
  const reader = await currentReader({ db, cfg, platform, host: { units }, tenantId })
  if (!reader) throw new AiNotConfiguredError('chat')
  const collects = knowledgeEntityTypes(units).length > 0
  if (
    collects &&
    (await claimDocuments(db, tenantId, reader.using, { again: true, documentId: id }))
  ) {
    try {
      await enqueueJob(jobs, {
        type: 'knowledge.extract',
        payload: {
          tenantId,
          documentId: id,
          contentHash: doc.contentHash ?? undefined,
          unreadOnly: true,
        },
      })
    } catch (err) {
      await releaseClaims(db, tenantId, id)
      throw err
    }
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'document.facts_read_again',
          subjectType: 'Document',
          subjectId: id,
        },
        auth.actor
      )
    )
  }
  return documentFactsAs(deps, id)
}

/** `GET /api/knowledge/entities`: entities with current visible facts, counts and facets. */
export async function listKnowledgeEntitiesAs(
  deps: KnowledgeFactsScope,
  query: KnowledgeEntityListQuery
): Promise<Awaited<ReturnType<typeof listKnowledgeEntities>>> {
  admit(deps.auth, 'read')
  return listKnowledgeEntities(
    deps.db,
    deps.units,
    accessScopeOf(deps.auth),
    query,
    pageWindow(query)
  )
}

/** `GET /api/knowledge/map`: how many of each kind there are, and what links the kinds. */
export async function knowledgeMapAs(
  deps: KnowledgeFactsScope,
  query: KnowledgeMapQuery
): Promise<KnowledgeMap> {
  admit(deps.auth, 'read')
  return readKnowledgeMap(deps.db, deps.units, accessScopeOf(deps.auth), query)
}

/** `GET /api/knowledge/entities/:type/:id/connections`; hidden, unknown type or row = 404. */
export async function entityConnectionsAs(
  deps: KnowledgeFactsScope,
  type: string,
  id: string
): Promise<EntityConnections> {
  admit(deps.auth, 'read')
  return readEntityConnections(deps.db, deps.units, accessScopeOf(deps.auth), type, id)
}

/** `GET /api/knowledge/entities/:type/:id`: the card; hidden, unknown type or row = 404. */
export async function entityCardAs(
  deps: KnowledgeFactsScope,
  type: string,
  id: string
): Promise<EntityCard> {
  admit(deps.auth, 'read')
  return getEntityCard(deps.db, deps.units, accessScopeOf(deps.auth), type, id)
}

/** `GET /api/knowledge/entities/:id/promote-candidates`: the same gate as a promote. */
export async function promoteCandidatesAs(
  deps: KnowledgeFactsScope,
  rawId: string | undefined,
  q: string | undefined
): Promise<PromoteCandidatesResponse> {
  admit(deps.auth, 'update')
  return promoteCandidates(
    deps.db,
    deps.units,
    reviewReaderOf(deps.auth),
    requireUuid(rawId, 'id'),
    q
  )
}

/** `POST /api/knowledge/facts/:id/review`: settle one fact. */
export async function reviewFactAs(
  deps: KnowledgeFactsDeps,
  rawId: string | undefined,
  /** An action alone, or the whole request: `replace` and `change` take more. */
  asked: FactReviewAction | FactReviewRequest
): Promise<FactReviewResponse> {
  const request = typeof asked === 'string' ? { action: asked } : asked
  const { db, units, tenantId, auth, defer, realtime } = deps
  admit(auth, 'update')
  const id = requireUuid(rawId, 'id')
  const reader = reviewReaderOf(auth)
  const { action, since, value = null, valueEntity } = request
  const result =
    action === 'change'
      ? await changeFact(db, units, reader, id, { value, since, valueEntity }, realtime)
      : action === 'undo'
        ? await undoFactDecision(db, reader, id, realtime)
        : await reviewFact(db, reader, id, { action, since }, realtime)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'knowledge.fact.reviewed',
        subjectType: 'KnowledgeFact',
        subjectId: id,
        metadata: {
          action: request.action,
          state: result.fact.state,
          affected: result.affected.length,
        },
      },
      auth.actor
    )
  )
  return result
}

/** `POST /api/knowledge/entities/:id/merge`: into another staging entity, or a domain row. */
export async function mergeEntityAs(
  deps: KnowledgeFactsDeps,
  rawId: string | undefined,
  into: EntityTarget
): Promise<EntityActionResponse> {
  const { db, units, tenantId, auth, defer, realtime } = deps
  admit(auth, 'update')
  const id = requireUuid(rawId, 'id')
  const result = await mergeEntity(db, units, reviewReaderOf(auth), id, into, realtime)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: into.kind === 'domain' ? 'knowledge.entity.promoted' : 'knowledge.entity.merged',
        subjectType: 'KnowledgeFact',
        subjectId: id,
        metadata: { into: result.into, movedFacts: result.movedFacts },
      },
      auth.actor
    )
  )
  return result
}

/** `POST /api/knowledge/entities/:id/promote`: "this is that row of ours". */
export async function promoteEntityAs(
  deps: KnowledgeFactsDeps,
  rawId: string | undefined,
  domainId: string
): Promise<EntityActionResponse> {
  const { db, units, tenantId, auth, defer, realtime } = deps
  admit(auth, 'update')
  const id = requireUuid(rawId, 'id')
  const result = await promoteEntity(db, units, reviewReaderOf(auth), id, domainId, realtime)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'knowledge.entity.promoted',
        subjectType: 'KnowledgeFact',
        subjectId: id,
        metadata: { into: result.into, movedFacts: result.movedFacts },
      },
      auth.actor
    )
  )
  return result
}

/** `POST /api/knowledge/entities/:id/keep-separate`: settle a possible match as distinct. */
export async function keepEntitySeparateAs(
  deps: KnowledgeFactsDeps,
  rawId: string | undefined
): Promise<EntityActionResponse> {
  const { db, tenantId, auth, defer, realtime } = deps
  admit(auth, 'update')
  const id = requireUuid(rawId, 'id')
  const result = await keepEntitySeparate(db, reviewReaderOf(auth), id, realtime)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'knowledge.entity.kept_separate',
        subjectType: 'KnowledgeFact',
        subjectId: id,
      },
      auth.actor
    )
  )
  return result
}
