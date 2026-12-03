/**
 * Knowledge base: documents paginated (`GET /api/ai/documents`), one row (`GET /:id`),
 * text ingest (`POST /ingest` → 201, `indexed` inline for small texts or `pending` until the
 * `document.index` job lands), file upload (`api.upload('documents', …)` — text types index like
 * pasted text, PDF/Office/HTML return `pending` until the `document.convert` job lands), delete
 * (`DELETE /:id` — own rows for everyone, any row for `delete Document`; the uploaded original goes
 * too), retry of a failed row (`POST /:id/retry` — own rows, any row for `manage Document`), and hybrid search (`POST /search`). Search is mutation-style: a query is an action
 * the reader takes, its hits are shown once and never cached as server state. The raw text and
 * the vectors never reach the browser; only the sanitised `documents` row does.
 */
import {
  type ContextualizeBackfillResponse,
  DOCUMENT_WINDOW_CHARS,
  type DocumentCard,
  type DocumentContent,
  type DocumentStatus,
  type IngestDocumentResponse,
  type IngestTextRequest,
  ingestDocumentResponseSchema,
  type ReembedResponse,
  type RetryDocumentResponse,
  type SearchRequest,
  type SearchResponse,
  type UploadDocumentFields,
  validateDocumentFile,
  windowStart,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { MAX_UPLOAD_BYTES } from '@rocketflare/kit-contracts/files'
import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import {
  contextualizeDocumentsRoute,
  deleteDocumentRoute,
  documentCardRoute,
  documentContentRoute,
  documentFacetsRoute,
  documentPassagesRoute,
  getDocumentRoute,
  ingestDocumentRoute,
  listDocumentsRoute,
  reembedDocumentsRoute,
  retryDocumentRoute,
  searchDocumentsRoute,
} from '@rocketflare/kit-contracts/routes/documents'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { z } from 'zod'
import { api } from '../api/api-client'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

/** `GET /api/ai/documents`: a page — the contract's answer (`listDocumentsRoute`). */
export const documentsResponseSchema = listDocumentsRoute.response

/** A `pending` document is still being indexed by the queue — re-read the list while any is. */
export const DOCUMENT_POLL_MS = 5000

/**
 * The pure polling decision, so it can be tested without fake timers: a document is still owed an
 * answer from the `document.convert` / `document.index` job while it is `pending`, and nothing
 * emits a realtime nudge for documents yet, so this is belt with no braces.
 */
export function documentPollInterval(status: DocumentStatus | undefined): number | false {
  return status === 'pending' ? DOCUMENT_POLL_MS : false
}

export interface DocumentsFilters {
  page?: number
  pageSize?: number
  status?: DocumentStatus | ''
}

export function documentsQueryOptions(filters: DocumentsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.documents.list(cleanFilters(filters)),
    queryFn: () => callRoute(listDocumentsRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function documentQueryOptions(id: string) {
  return queryOptions({
    queryKey: queryKeys.documents.detail(id),
    queryFn: () => callRoute(getDocumentRoute, { params: { id } }),
  })
}

export function useDocuments(filters: DocumentsFilters = {}) {
  return useQuery({
    ...documentsQueryOptions(filters),
    refetchInterval: q =>
      q.state.data?.items.some(d => d.status === 'pending') ? DOCUMENT_POLL_MS : false,
  })
}

export function useDocument(id: string | undefined) {
  return useQuery({
    ...documentQueryOptions(id ?? ''),
    enabled: Boolean(id),
    refetchInterval: q => documentPollInterval(q.state.data?.status),
  })
}

/** `GET /api/ai/documents/:id/passages`: a page — the contract's answer. */
export const documentPassagesResponseSchema = documentPassagesRoute.response
export type DocumentPassagesResponse = z.infer<typeof documentPassagesResponseSchema>

/**
 * One window of a document's text (`GET /:id/content`). The offset is SNAPPED to a multiple of the
 * window size before it becomes a query key, so a deep link at character 41 207 and a reader
 * paging forward land on the same cached window instead of fetching two near-identical slices.
 */
export function documentContentQueryOptions(id: string, offset = 0) {
  const start = windowStart(offset)
  return queryOptions({
    queryKey: queryKeys.documents.content(id, start),
    queryFn: (): Promise<DocumentContent> =>
      callRoute(documentContentRoute, {
        params: { id },
        query: { offset: start, maxChars: DOCUMENT_WINDOW_CHARS },
      }),
    placeholderData: keepPreviousData,
    // A 409 means the text is not there yet (or never will be); retrying cannot change that, and
    // the page renders a converting/failed state instead.
    retry: false,
  })
}

export function useDocumentContent(id: string | undefined, offset = 0, enabled = true) {
  return useQuery({
    ...documentContentQueryOptions(id ?? '', offset),
    enabled: Boolean(id) && enabled,
  })
}

export function documentPassagesQueryOptions(id: string, filters: Partial<PaginationQuery> = {}) {
  return queryOptions({
    queryKey: queryKeys.documents.passages(id, cleanFilters(filters)),
    queryFn: (): Promise<DocumentPassagesResponse> =>
      callRoute(documentPassagesRoute, { params: { id }, query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function useDocumentPassages(
  id: string | undefined,
  filters: Partial<PaginationQuery> = {},
  enabled = true
) {
  return useQuery({
    ...documentPassagesQueryOptions(id ?? '', filters),
    enabled: Boolean(id) && enabled,
  })
}

/** The card one document renders as when it is cited — metadata plus an excerpt, never a summary. */
export function documentCardQueryOptions(id: string) {
  return queryOptions({
    queryKey: queryKeys.documents.card(id),
    queryFn: (): Promise<DocumentCard> => callRoute(documentCardRoute, { params: { id } }),
  })
}

export function useDocumentCard(id: string | undefined) {
  return useQuery({ ...documentCardQueryOptions(id ?? ''), enabled: Boolean(id) })
}

export function useIngestText() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: IngestTextRequest): Promise<IngestDocumentResponse> =>
      callRoute(ingestDocumentRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
  })
}

/** Client-side mirror of the upload route's 415/413/400 — a message, or null when acceptable. */
export function validateDocumentUpload(file: File): string | null {
  return validateDocumentFile(file, MAX_UPLOAD_BYTES)
}

export interface UploadDocumentInput extends UploadDocumentFields {
  file: File
}

/**
 * The `documents` upload target — the file goes straight to storage. `fields` are the rest of
 * `UploadDocumentFields` (title, source, visibility, groups), validated by the same schema there.
 */
export function useUploadDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ file, ...fields }: UploadDocumentInput) =>
      api.upload<IngestDocumentResponse>('documents', file, {
        fields,
        schema: ingestDocumentResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
  })
}

export function useDeleteDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<unknown> =>
      callRoute(deleteDocumentRoute, { params: { id } }),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.documents.detail(id) })
      return queryClient.invalidateQueries({ queryKey: queryKeys.documents.all })
    },
  })
}

/**
 * `POST /api/ai/documents/:id/retry` — a failed document back on the queue (202, now `pending`, so
 * the list starts polling again). Errors toast; success does not — the row's badge is the answer.
 */
export function useRetryDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<RetryDocumentResponse> =>
      callRoute(retryDocumentRoute, { params: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
  })
}

/** How often the facets are re-read while a re-index the reader started is still running. */
export const REEMBED_POLL_MS = 3000

/**
 * The pure polling decision for the facets: only while work THIS page started is still owed — a
 * re-index (`reindexing`) with documents still stale, or a context backfill (`contextualizing`)
 * with documents still without a context — never otherwise, and never once both reach 0.
 */
export function facetsPollInterval(
  reindexing: boolean,
  stale: number | undefined,
  contextualizing = false,
  withoutContext: number | undefined = 0
): number | false {
  return (reindexing && (stale ?? 0) > 0) || (contextualizing && (withoutContext ?? 0) > 0)
    ? REEMBED_POLL_MS
    : false
}

/**
 * `GET /api/ai/documents/facets` — the sources and types the Search filters offer, and how many
 * visible documents are embedded by another model (`staleEmbeddings`).
 */
export function useDocumentFacets({
  reindexing = false,
  contextualizing = false,
}: {
  reindexing?: boolean
  contextualizing?: boolean
} = {}) {
  return useQuery({
    queryKey: queryKeys.documents.facets,
    queryFn: () => callRoute(documentFacetsRoute, {}),
    refetchInterval: q =>
      facetsPollInterval(
        reindexing,
        q.state.data?.staleEmbeddings,
        contextualizing,
        q.state.data?.withoutContext
      ),
  })
}

/**
 * `POST /api/ai/documents/contextualize` (`manage Document`, `knowledge-context` flag) → 202: the
 * contextual-prefix backfill. The server enqueues at most `CONTEXTUALIZE_BACKFILL_MAX` documents a
 * call, so this calls again while `remaining > 0` and answers the LAST response. Errors toast;
 * success toasts nothing — the notice counting down is the answer.
 */
export function useContextualizeDocuments() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      let response: ContextualizeBackfillResponse
      let calls = 0
      do {
        response = await callRoute(contextualizeDocumentsRoute, {})
        calls += 1
      } while (response.remaining > 0 && response.enqueued > 0 && calls < CONTEXTUALIZE_MAX_CALLS)
      return response
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
  })
}

/** Backfill calls one click makes at most (× 200 documents each); a larger corpus clicks again. */
export const CONTEXTUALIZE_MAX_CALLS = 25

/**
 * `POST /api/ai/documents/reembed` (`manage Document`) → 202: re-embed every stale document with
 * today's model. Errors toast; success toasts nothing — the notice counting down is the answer.
 */
export function useReembedDocuments() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (): Promise<ReembedResponse> => callRoute(reembedDocumentsRoute, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
  })
}

/** `POST /api/ai/documents/search` — the hits are the mutation's `data`, ranked by fused score. */
export function useSearch() {
  return useMutation({
    mutationFn: (body: SearchRequest): Promise<SearchResponse> =>
      callRoute(searchDocumentsRoute, { body }),
  })
}
