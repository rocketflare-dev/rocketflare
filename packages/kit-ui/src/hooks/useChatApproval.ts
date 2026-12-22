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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export function useChatApproval(conversationId: string | undefined, approvalId: string) {
  return useQuery({
    queryKey: queryKeys.chat.conversations.approval(conversationId ?? '', approvalId),
    queryFn: () =>
      callRoute(getChatApprovalRoute, {
        params: { id: conversationId ?? '', approvalId },
      }) as Promise<ChatApproval>,
    enabled: Boolean(conversationId),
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
