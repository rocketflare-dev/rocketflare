/**
 * A chat approval card's read and answer (`GET`/`POST /api/chat/conversations/:id/approvals/:approvalId`):
 * the ask as the server holds it, and Approve (`resolved`) or Cancel (`cancelled`). The answer's
 * row replaces the read in the cache; a 409 (somebody answered first, or it expired) refetches it,
 * so the card shows what really happened. The conversation's family is invalidated after an
 * answer: the outcome joined the thread.
 */
import type { AnswerChatApprovalRequest, ChatApproval } from '@rocketflare/kit-contracts/ai/chat'
import {
  answerChatApprovalRoute,
  getChatApprovalRoute,
} from '@rocketflare/kit-contracts/routes/chat'
import {
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { ApiError } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

/** How long an approved call's result is waited for: past it, what ran it is taken to have died. */
export const APPROVED_RESULT_WAIT_MS = 120_000

/** Approved, and its call has not said how it went. */
export const awaitsResult = (approval: Pick<ChatApproval, 'status' | 'failed'>) =>
  approval.status === 'resolved' && approval.failed === null

function chatApprovalQueryOptions(conversationId: string | undefined, approvalId: string) {
  return queryOptions({
    queryKey: queryKeys.chat.conversations.approval(conversationId ?? '', approvalId),
    queryFn: () =>
      callRoute(getChatApprovalRoute, {
        params: { id: conversationId ?? '', approvalId },
      }) as Promise<ChatApproval>,
    enabled: Boolean(conversationId),
    // Approved in another tab, or before a reload: its result is on its way.
    refetchInterval: ({ state: { data } }) => {
      if (!data || !awaitsResult(data) || !data.answeredAt) return false
      const waited = Date.now() - new Date(data.answeredAt).getTime()
      return waited < APPROVED_RESULT_WAIT_MS ? 2_000 : false
    },
  })
}

export function useChatApproval(conversationId: string | undefined, approvalId: string) {
  return useQuery(chatApprovalQueryOptions(conversationId, approvalId))
}

/** Is any of these asks still the person's to answer? One not read yet counts as one. */
export function useWaitingApprovals(
  conversationId: string | undefined,
  approvalIds: readonly string[]
): boolean {
  return useQueries({
    queries: approvalIds.map(id => chatApprovalQueryOptions(conversationId, id)),
    combine: results =>
      results.some(({ data, isError }) => (data ? data.status === 'pending' : !isError)),
  })
}

export function useAnswerChatApproval(conversationId: string | undefined, approvalId: string) {
  const qc = useQueryClient()
  const key = queryKeys.chat.conversations.approval(conversationId ?? '', approvalId)
  return useMutation({
    mutationFn: (body: AnswerChatApprovalRequest) =>
      callRoute(answerChatApprovalRoute, {
        params: { id: conversationId ?? '', approvalId },
        body,
      }) as Promise<ChatApproval>,
    onSuccess: answered => {
      qc.setQueryData(key, answered)
      if (conversationId) {
        void qc.invalidateQueries({ queryKey: queryKeys.chat.conversations.detail(conversationId) })
      }
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409) {
        void qc.invalidateQueries({ queryKey: key })
      }
    },
  })
}
