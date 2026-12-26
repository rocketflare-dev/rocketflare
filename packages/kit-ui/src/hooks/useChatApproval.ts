/**
 * A chat approval card's read and answer (`GET`/`POST /api/chat/conversations/:id/approvals/:approvalId`):
 * the ask as the server holds it, and Approve (`resolved`) or Cancel (`cancelled`). The answer's
 * row replaces the read in the cache; a 409 (somebody answered first, or it expired) refetches it,
 * so the card shows what really happened. The conversation's family is invalidated after an
 * answer: the outcome joined the thread.
 * The chat holds the answers (`useApprovalAnswers`), never the card: a card is mounted again when the
 * reply that asked ends, and its answer must not be lost with it.
 */
import type { AnswerChatApprovalRequest, ChatApproval } from '@rocketflare/kit-contracts/ai/chat'
import {
  answerChatApprovalRoute,
  getChatApprovalRoute,
} from '@rocketflare/kit-contracts/routes/chat'
import { queryOptions, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/api-client'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { within } from './useChat'

/** How long an approved call's result is waited for: past it, what ran it is taken to have died. */
export const APPROVED_RESULT_WAIT_MS = 120_000

/** Approved, and its call has not said how it went. */
export const awaitsResult = (approval: Pick<ChatApproval, 'status' | 'failed'>) =>
  approval.status === 'resolved' && approval.failed === null

/** How much longer that result is waited for; 0 when it is not. */
const resultWaitLeft = (approval: ChatApproval | undefined): number =>
  approval?.answeredAt && awaitsResult(approval)
    ? Math.max(0, new Date(approval.answeredAt).getTime() + APPROVED_RESULT_WAIT_MS - Date.now())
    : 0

function chatApprovalQueryOptions(conversationId: string | undefined, approvalId: string) {
  return queryOptions({
    queryKey: queryKeys.chat.conversations.approval(conversationId ?? '', approvalId),
    queryFn: () =>
      callRoute(getChatApprovalRoute, {
        params: { id: conversationId ?? '', approvalId },
      }) as Promise<ChatApproval>,
    enabled: Boolean(conversationId),
    // Approved in another tab, or before a reload: its result is on its way.
    refetchInterval: ({ state: { data } }) => (resultWaitLeft(data) > 0 ? 2_000 : false),
  })
}

export function useChatApproval(conversationId: string | undefined, approvalId: string) {
  return useQuery(chatApprovalQueryOptions(conversationId, approvalId))
}

/**
 * Where the asks of a conversation's last turn stand together: `running` while an approved call has
 * not said how it went (approved in another tab, or before a reload), `waiting` while one is still the
 * person's to answer (one not read yet counts), else null. `onSettled` hears of each such call's end.
 */
export function useOpenApprovals(
  conversationId: string | undefined,
  approvalIds: readonly string[],
  onSettled: (approval: ChatApproval) => void
): 'running' | 'waiting' | null {
  const { asks, unread } = useQueries({
    queries: approvalIds.map(id => chatApprovalQueryOptions(conversationId, id)),
    combine: results => ({
      asks: results.flatMap(({ data }) => (data ? [data] : [])),
      unread: results.some(({ data, isError }) => !data && !isError),
    }),
  })
  // Nothing else renders this again when a wait runs out.
  const left = Math.max(0, ...asks.map(resultWaitLeft))
  const [, ranOut] = useState(0)
  useEffect(() => {
    if (left <= 0) return
    const timer = setTimeout(() => ranOut(n => n + 1), left + 50)
    return () => clearTimeout(timer)
  }, [left])
  const awaited = useRef(new Set<string>())
  const settled = useRef(onSettled)
  settled.current = onSettled
  useEffect(() => {
    for (const ask of asks) {
      if (resultWaitLeft(ask) > 0) awaited.current.add(ask.id)
      else if (!awaitsResult(ask) && awaited.current.delete(ask.id)) settled.current(ask)
    }
  }, [asks])
  if (left > 0) return 'running'
  return unread || asks.some(ask => ask.status === 'pending') ? 'waiting' : null
}

/** An answer on its way, and why the last one did not go out. */
export interface ApprovalAnswerState {
  busy: boolean
  problem: string | null
}

/** The answers to a conversation's asks, for its cards (`ChatCardContext.approvals`). */
export interface ApprovalAnswers {
  answer: (approvalId: string, body: AnswerChatApprovalRequest) => void
  of: (approvalId: string) => ApprovalAnswerState | undefined
}

export interface ApprovalAnswerEvents {
  /** An answer was given; nothing was sent yet. */
  onStart?: () => void
  /** Awaited before an approval is sent: throwing stops it, and the card shows the message. */
  beforeApproval?: () => void | Promise<void>
  /** It was answered; an approved call has run. */
  onAnswered?: (approval: ChatApproval) => void
  /** Approved, and the call's service asks something first: the ask is theirs to answer again. */
  onAskedAgain?: () => void
  /** It was refused, or never went out. */
  onRefused?: (error: Error) => void
}

/** The longest an answer is waited for: the approved call runs inside it. */
const ANSWER_LIMIT_MS = APPROVED_RESULT_WAIT_MS + 10_000

/** No answer came: the approved call may have run, and may still be running. */
export class AnswerLostError extends Error {
  constructor() {
    super('No answer came. Check whether it was done before you try again.')
    this.name = 'AnswerLostError'
  }
}

const QUIET: ApprovalAnswerState = { busy: false, problem: null }

export function useApprovalAnswers(
  conversationId: string | undefined,
  events: ApprovalAnswerEvents
): ApprovalAnswers {
  const qc = useQueryClient()
  const [states, setStates] = useState<Readonly<Record<string, ApprovalAnswerState>>>({})
  const latest = useRef(events)
  latest.current = events
  const busy = useRef(new Set<string>())

  const answer = useCallback(
    async (approvalId: string, body: AnswerChatApprovalRequest) => {
      if (busy.current.has(approvalId)) return
      busy.current.add(approvalId)
      const show = (state: ApprovalAnswerState) =>
        setStates(all => ({ ...all, [approvalId]: state }))
      const key = queryKeys.chat.conversations.approval(conversationId ?? '', approvalId)
      show({ busy: true, problem: null })
      latest.current.onStart?.()
      let answered: ChatApproval
      try {
        if (body.status === 'resolved') await latest.current.beforeApproval?.()
        const params = { id: conversationId ?? '', approvalId }
        const sent = callRoute(answerChatApprovalRoute, { params, body }) as Promise<ChatApproval>
        const came = await within(ANSWER_LIMIT_MS, sent, null)
        if (!came) throw new AnswerLostError()
        answered = came
      } catch (caught) {
        const error = caught instanceof Error ? caught : new Error(String(caught))
        busy.current.delete(approvalId)
        if (
          error instanceof AnswerLostError ||
          (error instanceof ApiError && error.status === 409)
        ) {
          void qc.invalidateQueries({ queryKey: key })
        }
        show({ busy: false, problem: problemOf(error) })
        latest.current.onRefused?.(error)
        return
      }
      busy.current.delete(approvalId)
      qc.setQueryData(key, answered)
      if (conversationId) {
        void qc.invalidateQueries({ queryKey: queryKeys.chat.conversations.detail(conversationId) })
      }
      show(QUIET)
      if (answered.status === 'pending') latest.current.onAskedAgain?.()
      else latest.current.onAnswered?.(answered)
    },
    [conversationId, qc]
  )
  return useMemo(
    () => ({ answer: (id, body) => void answer(id, body), of: id => states[id] }),
    [answer, states]
  )
}

/** What the card says of an answer that did not go through. */
function problemOf(error: Error): string | null {
  // Answered elsewhere first: the outcome is what happened.
  if (error instanceof ApiError && error.code === 'approval_not_pending') return null
  // A `TypeError` is the browser's own, for a request that never arrived.
  return error instanceof TypeError ? 'This could not be sent. Try again.' : error.message || null
}
