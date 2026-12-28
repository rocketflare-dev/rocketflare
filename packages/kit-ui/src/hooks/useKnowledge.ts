/**
 * Knowledge facts: the review list (`GET /api/knowledge/review`), the count of MY open
 * items for the Knowledge nav badge, an entity page (`GET /entities/:type/:id`), the browse reads
 * (a document's facts, `GET /documents/:id/facts`; the Facts view, `GET /entities`), and the actions
 * that settle an item — `POST /facts/:id/review { confirm | reject | prefer }`, and
 * `POST /entities/:id/merge | promote | keep-separate` (with the Promote picker's search,
 * `GET /entities/:id/promote-candidates?q=`).
 *
 * Everything sits under the one `['knowledge']` root, which the server nudges after every action
 * and every extraction run, except the badge count — its own `['knowledge-review-count']` root,
 * nudged to the reviewers whose items moved — so nothing here polls, and a settled item simply updates in place
 * when the family is invalidated. **No success toasts**: the item changing is the answer. A 409
 * (somebody settled it first, or it is now in conflict) is not an error to shout about: the hook
 * refetches and the caller shows `alert-info`; anything else toasts.
 *
 * Every query takes `enabled` — the caller passes the flag-AND-permission check — so a tenant
 * without `knowledge-facts` never fires a request that would 404.
 */
import type {
  EntityActionResponse,
  EntityTarget,
  FactReviewRequest,
  FactReviewResponse,
  KNOWLEDGE_REVIEW_KINDS,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import {
  documentFactsRoute,
  entityCardRoute,
  entityConnectionsRoute,
  keepEntitySeparateRoute,
  knowledgeMapRoute,
  listKnowledgeEntitiesRoute,
  listKnowledgeReviewRoute,
  mentionedFactsRoute,
  mergeEntityRoute,
  promoteCandidatesRoute,
  promoteEntityRoute,
  readDocumentAgainRoute,
  reviewFactRoute,
} from '@rocketflare/kit-contracts/routes/knowledge'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/api-client'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { showToast } from '../components/shared/Toast'

export interface ReviewFilters {
  page?: number
  pageSize?: number
  kind?: (typeof KNOWLEDGE_REVIEW_KINDS)[number] | ''
  entityType?: string
  entityId?: string
  /** An admin narrowing the list to their own items (a member only ever sees theirs). */
  mine?: boolean
}

export function useReviewItems(filters: ReviewFilters, enabled = true) {
  const clean = cleanFilters(filters)
  return useQuery({
    queryKey: queryKeys.knowledge.review(clean),
    queryFn: () => callRoute(listKnowledgeReviewRoute, { query: clean }),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/** My open items, for the nav badge (`useKnowledgeReviewCount`). */
export { useMyReviewCount } from './useKnowledgeReviewCount'

export function useEntityCard(type: string | undefined, id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.knowledge.entity(type ?? '', id ?? ''),
    queryFn: () => callRoute(entityCardRoute, { params: { type: type ?? '', id: id ?? '' } }),
    enabled: enabled && Boolean(type && id),
  })
}

/** What an entity names and what names it, for the picture at the top of its page. */
export function useEntityConnections(type: string, id: string) {
  return useQuery({
    queryKey: queryKeys.knowledge.connections(type, id),
    queryFn: () => callRoute(entityConnectionsRoute, { params: { type, id } }),
    enabled: Boolean(type && id),
  })
}

/**
 * The Promote picker: rows of the entity's type matching `q` — an empty `q` searches the entity's
 * own name, so the likely row is offered before anyone types. The caller debounces `q`.
 */
export function usePromoteCandidates(entityId: string, q: string, enabled = true) {
  const query = q.trim()
  return useQuery({
    queryKey: queryKeys.knowledge.promoteCandidates(entityId, query),
    queryFn: () =>
      callRoute(promoteCandidatesRoute, { params: { id: entityId }, query: { q: query } }),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/** A 409 means the item moved under us: refetch and let the caller say so, quietly. */
export const isStaleItem = (error: unknown) => error instanceof ApiError && error.status === 409

function useKnowledgeMutation<V, R>(mutationFn: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient()
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.knowledgeReviewCount.all }),
    ])
  return useMutation({
    mutationFn,
    onSuccess: refresh,
    onError: error => {
      if (isStaleItem(error)) {
        void refresh()
        return
      }
      showToast(error instanceof ApiError ? error.message : 'That could not be saved', 'error')
    },
  })
}

export function useReviewFact() {
  return useKnowledgeMutation<{ factId: string } & FactReviewRequest, FactReviewResponse>(
    ({ factId, ...body }) =>
      callRoute(reviewFactRoute, { params: { id: factId }, body }, { showErrorToast: false })
  )
}

export function useMergeEntity() {
  return useKnowledgeMutation<{ entityId: string; into: EntityTarget }, EntityActionResponse>(
    ({ entityId, into }) =>
      callRoute(
        mergeEntityRoute,
        { params: { id: entityId }, body: { into } },
        { showErrorToast: false }
      )
  )
}

export function usePromoteEntity() {
  return useKnowledgeMutation<{ entityId: string; id: string }, EntityActionResponse>(
    ({ entityId, id }) =>
      callRoute(
        promoteEntityRoute,
        { params: { id: entityId }, body: { id } },
        { showErrorToast: false }
      )
  )
}

export function useKeepEntitySeparate() {
  return useKnowledgeMutation<{ entityId: string }, EntityActionResponse>(({ entityId }) =>
    callRoute(keepEntitySeparateRoute, { params: { id: entityId } }, { showErrorToast: false })
  )
}

/**
 * The Search page's facts block: the facts about the entities a query names
 * (`GET /api/knowledge/mentioned?q=`). Keyed on the query, so a repeated search is a cache hit.
 */
export function useMentionedFacts(q: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.knowledge.mentioned(q),
    queryFn: ({ signal }) => callRoute(mentionedFactsRoute, { query: { q } }, { signal }),
    enabled: enabled && q.trim().length > 0,
  })
}

/** `GET /api/knowledge/documents/:id/facts` — the document viewer's Facts tab. */
/** Asked again every few seconds while the document waits to be read. */
export function useDocumentFacts(documentId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.knowledge.documentFacts(documentId ?? ''),
    queryFn: () => callRoute(documentFactsRoute, { params: { id: documentId ?? '' } }),
    enabled: enabled && Boolean(documentId),
    refetchInterval: query => (query.state.data?.reading?.waiting ? WAITING_POLL_MS : false),
  })
}

/** Read one document's facts again. */
export function useReadDocumentAgain(documentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => callRoute(readDocumentAgainRoute, { params: { id: documentId } }),
    onSuccess: facts =>
      queryClient.setQueryData(queryKeys.knowledge.documentFacts(documentId), facts),
  })
}

export interface EntityListFilters {
  page?: number
  pageSize?: number
  /** Entity types, comma-joined on the wire. */
  types?: string[]
  /** Source kinds, comma-joined on the wire. */
  sourceKinds?: string[]
  needsLook?: boolean
  q?: string
}

/** The wire form of the Facts view's filters — empty parts dropped, lists comma-joined. */
function entityListParams(filters: EntityListFilters): Record<string, string | number> {
  return cleanFilters({
    page: filters.page,
    pageSize: filters.pageSize,
    type: filters.types?.length ? filters.types.join(',') : undefined,
    sourceKind: filters.sourceKinds?.length ? filters.sourceKinds.join(',') : undefined,
    needsLook: filters.needsLook ? 'true' : undefined,
    q: filters.q?.trim() || undefined,
  }) as Record<string, string | number>
}

/** `GET /api/knowledge/entities` — the Knowledge page's Facts view (a browse list, not a queue). */
export function useKnowledgeEntities(filters: EntityListFilters, enabled = true) {
  const params = entityListParams(filters)
  return useQuery({
    queryKey: queryKeys.knowledge.entities(params),
    queryFn: () => callRoute(listKnowledgeEntitiesRoute, { query: params }),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/** `GET /api/knowledge/map` — the same view by kind: how many of each, and what links them. */
export function useKnowledgeMap(
  filters: Pick<EntityListFilters, 'sourceKinds' | 'needsLook' | 'q'>
) {
  const params = entityListParams(filters)
  return useQuery({
    queryKey: queryKeys.knowledge.map(params),
    queryFn: () => callRoute(knowledgeMapRoute, { query: params }),
    placeholderData: keepPreviousData,
  })
}

const WAITING_POLL_MS = 5_000
