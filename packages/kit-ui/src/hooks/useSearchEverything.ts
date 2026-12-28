/**
 * The search box's and page's reads. Names: `GET /api/search`, one short list per kind of thing.
 * Documents by meaning: `POST /api/ai/documents/search`, read as a query so a request already
 * answered (another tab, Back) is not asked, or paid for, again. Neither toasts: where they are
 * shown says what did not answer. A request whose words were typed past is aborted.
 */
import type { SearchRequest } from '@rocketflare/kit-contracts/ai/embeddings'
import { searchDocumentsRoute } from '@rocketflare/kit-contracts/routes/documents'
import { searchEverythingRoute } from '@rocketflare/kit-contracts/routes/search'
import { SEARCH_MAX_QUERY, type SearchEverythingResponse } from '@rocketflare/kit-contracts/search'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

/** One character names everything and nothing: no request is made for it. */
export const SEARCH_MIN_QUERY = 2

/** Long enough to switch tabs and come back; an answer also depends on who may see what. */
const FRESH_MS = 30_000

export interface SearchNamesInput {
  q: string
  /** Only these kinds; every kind when absent. */
  kinds?: readonly string[]
  /** At most this many of each. */
  limit?: number
  enabled?: boolean
  /** Keep the last answer on screen until the next one is in. */
  keepPrevious?: boolean
}

export function useSearchNames({
  q,
  kinds,
  limit,
  enabled = true,
  keepPrevious = false,
}: SearchNamesInput) {
  // The box takes a whole question; names are looked for in its start.
  const words = q.trim().slice(0, SEARCH_MAX_QUERY).trim()
  const query = {
    q: words,
    ...(kinds && { kinds: kinds.join(',') }),
    ...(limit && { limit }),
  }
  return useQuery({
    queryKey: queryKeys.search.names(query),
    queryFn: ({ signal }): Promise<SearchEverythingResponse> =>
      callRoute(searchEverythingRoute, { query }, { signal }),
    enabled: enabled && words.length >= SEARCH_MIN_QUERY,
    staleTime: FRESH_MS,
    retry: false,
    ...(keepPrevious && { placeholderData: keepPreviousData }),
  })
}

/** Passages by meaning and by word, best first; `null` asks nothing. */
export function useDocumentMatches(request: SearchRequest | null) {
  return useQuery({
    queryKey: queryKeys.search.documents(request ?? {}),
    queryFn: ({ signal }) =>
      callRoute(
        searchDocumentsRoute,
        { body: request as SearchRequest },
        { showErrorToast: false, signal }
      ),
    enabled: request !== null,
    staleTime: FRESH_MS,
    retry: false,
    refetchOnWindowFocus: false,
  })
}
