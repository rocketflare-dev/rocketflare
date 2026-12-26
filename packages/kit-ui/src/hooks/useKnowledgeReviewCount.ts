/**
 * My open knowledge-review items, for the side nav's badge. Apart from `useKnowledge`, which
 * re-exports it, because the side nav is on every page: the first page then carries none of the
 * knowledge hooks.
 */
import { listKnowledgeReviewRoute } from '@rocketflare/kit-contracts/routes/knowledge'
import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

/** My open items, for the nav badge: one row fetched, the total read. Fed by the nudge. */
export function useMyReviewCount(enabled = true) {
  return useQuery({
    queryKey: queryKeys.knowledgeReviewCount.all,
    queryFn: () => callRoute(listKnowledgeReviewRoute, { query: { mine: true, pageSize: 1 } }),
    enabled,
    select: data => data.pagination.total,
    meta: { refetchOnSocketOpen: true },
  })
}
