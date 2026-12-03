/**
 * Thumbs on AI answers: `useMyFeedback(target, ids)` reads the caller's own votes on a set of
 * answers (`GET /api/feedback/mine`) so the thumbs draw their state; `useRateAnswer()` sets a vote
 * (`POST /api/feedback`) or withdraws it (`DELETE /api/feedback/:target/:targetId`) when the same
 * thumb is pressed twice. Every member may rate an answer they can read; reading everyone's votes
 * is admin-only and lives in the CLI (`rocketflare feedback list`), not here.
 */
import type { FeedbackRating, FeedbackTarget } from '@rocketflare/kit-contracts/ai/evals'
import {
  listMyFeedbackRoute,
  rateAnswerRoute,
  withdrawFeedbackRoute,
} from '@rocketflare/kit-contracts/routes/feedback'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export function useMyFeedback(target: FeedbackTarget, targetIds: readonly string[]) {
  return useQuery({
    queryKey: queryKeys.ai.feedback.mine(target, targetIds),
    queryFn: async () => {
      const res = await callRoute(listMyFeedbackRoute, {
        query: { target, targetIds: targetIds.join(',') },
      })
      return new Map(res.items.map(f => [f.targetId, f.rating]))
    },
    enabled: targetIds.length > 0,
    staleTime: 60_000,
  })
}

interface RateAnswerInput {
  target: FeedbackTarget
  targetId: string
  /** `null` withdraws the vote. */
  rating: FeedbackRating | null
}

export function useRateAnswer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ target, targetId, rating }: RateAnswerInput): Promise<unknown> =>
      rating === null
        ? callRoute(withdrawFeedbackRoute, { params: { target, targetId } })
        : callRoute(rateAnswerRoute, { body: { target, targetId, rating } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ai.feedback.all }),
  })
}
