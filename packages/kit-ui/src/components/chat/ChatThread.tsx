/**
 * One conversation, live: its messages, the reply being written (tool rows, cards, approvals), the
 * composer, Stop, and the assistant going on by itself once an approval card is answered. The app's
 * Chat page and every chat on a page (`ChatPanel`) are this one component.
 *
 * It fills a flex column it is given. With no `conversationId` and an `onConversation`, the first
 * message opens the thread. A host that must know when the assistant may be changing things reads
 * `onStateChange`: `running` from the moment a message or an approval is on its way until the reply
 * is over, `waiting` while an approval card is the person's to answer. Unmounting it stops the reply:
 * the host hears `stopping`, then how it ended, so what it holds is let go in every case.
 */
import type { KitNoticeCode } from '@rocketflare/kit-contracts/ai/agui'
import {
  CHAT_APPROVAL_CARD,
  type ChatApproval,
  chatApprovalCardValueSchema,
  type Message,
  type UnitChatCard,
  unitChatCardsFromToolCalls,
} from '@rocketflare/kit-contracts/ai/chat'
import { documentCardsFromToolCalls } from '@rocketflare/kit-contracts/ai/embeddings'
import { entityCardsFromToolCalls } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/api-client'
import { useChatReadiness } from '../../hooks/useAiConfig'
import {
  type ChatTurnFinished,
  endedEarly,
  type Gate,
  gate,
  type SendMessageOptions,
  toolLabel,
  toolResultLabel,
  useConversation,
  useSendMessage,
} from '../../hooks/useChat'
import { AnswerLostError, useApprovalAnswers, useOpenApprovals } from '../../hooks/useChatApproval'
import { useMyFeedback } from '../../hooks/useFeedback'
import { useFollowLog } from '../../hooks/useFollowLog'
import { useHandOverMessage } from '../../hooks/useHandOver'
import { useNavGuard } from '../../hooks/useNavGuard'
import { KNOWLEDGE_FACTS_GUARD } from '../../navigation/feature-guards'
import { isAiNotConfigured } from '../../streams/aguiStream'
import type { ChatCardContext } from '../plugins/plugin-slots'
import { SkeletonRows } from '../shared'
import { ChatBubble } from './ChatBubble'
import { ChatComposer } from './ChatComposer'
import { ChatNotConfigured } from './ChatNotConfigured'
import { FeedbackThumbs } from './FeedbackThumbs'

/**
 * `idle` before anything was sent; `running` while the assistant works, `stopping` once Stop was
 * pressed; `waiting` for the person to answer an approval card; then how the last reply ended.
 */
export type ChatState =
  | 'idle'
  | 'running'
  | 'stopping'
  | 'waiting'
  | 'finished'
  | 'stopped'
  | 'failed'

/** Is the assistant at work, so that it may be changing what the page shows? Pure. */
export const isBusyChat = (state: ChatState): boolean => state === 'running' || state === 'stopping'

export interface ChatThreadProps extends Omit<SendMessageOptions, 'inlineErrors'> {
  conversationId: string | undefined
  onStateChange?: (state: ChatState) => void
  /** A message to put in the box, or to send as the person's; a new object asks again. */
  ask?: { message: string; send?: boolean } | null
  /** Token counts and the model under each answer. */
  showUsage?: boolean
  /** Shown while the thread is empty. */
  empty?: ReactNode
  /** For a narrow panel. */
  compact?: boolean
  composerId?: string
  /** Above the messages: what the reader should know about this chat. */
  note?: ReactNode
}

/** One quiet sentence per `kit.notice` code — not an error, but worth knowing. */
const NOTICE_TEXT: Record<KitNoticeCode, string> = {
  workers_ai_no_token_streaming:
    'This provider cannot stream token by token while tools are in use, so the reply arrives in bursts.',
  history_summarised:
    'This conversation is long, so the earlier part is included as a summary rather than in full.',
  history_truncated:
    'This conversation is long, so the earlier part was left out of this reply; it is being summarised for the next one.',
}

const ENDED_EARLY: Record<string, string> = {
  stopped: 'You stopped this reply.',
  max_turns: 'This reply reached the most steps one may take, so it stopped before the end.',
}

const approvalIdsOf = (cards: readonly UnitChatCard[] | undefined) =>
  (cards ?? []).flatMap(card => {
    if (!card.name.endsWith(`.${CHAT_APPROVAL_CARD}`)) return []
    const value = chatApprovalCardValueSchema.safeParse(card.value)
    return value.success ? [value.data.approvalId] : []
  })

/** The messages since the person last wrote: what is still theirs to answer. */
function currentOf(messages: readonly Message[]): readonly Message[] {
  const last = messages.map(m => m.role).lastIndexOf('user')
  return messages.slice(last + 1)
}

export function ChatThread({
  conversationId,
  onStateChange,
  ask,
  showUsage = false,
  empty,
  compact = false,
  composerId,
  note,
  ...options
}: ChatThreadProps) {
  const thread = useConversation(conversationId)
  const readiness = useChatReadiness()
  const [draft, setDraft] = useState('')
  const [last, setLast] = useState<ChatState>('idle')
  // Messages sent and cards answered that are not over: each ends in exactly one `finished`, an
  // answered card with the reply that goes on from it.
  const attempts = useRef(0)
  const [running, setRunning] = useState(false)
  // Opened by Stop or by leaving; what starts after that has another.
  const stopGate = useRef<Gate>(gate())
  const [stopPressed, setStopPressed] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const told = useRef<ChatState>('idle')
  const tell = useRef(onStateChange)
  tell.current = onStateChange
  const tellHost = useRef((state: ChatState) => {
    if (told.current === state) return
    told.current = state
    tell.current?.(state)
  }).current
  const left = useRef(false)

  const begin = () => {
    if (stopGate.current.isOpen) stopGate.current = gate()
    attempts.current += 1
    setStopPressed(false)
    setRunning(true)
  }
  const finished = (event: ChatTurnFinished) => {
    const ended =
      event.outcome === 'stopped' || event.outcome === 'failed' ? event.outcome : 'finished'
    attempts.current = Math.max(0, attempts.current - 1)
    setLast(ended)
    setRunning(attempts.current > 0)
    try {
      options.onTurnFinished?.(event)
    } finally {
      // Nothing is rendered any more to tell it.
      if (left.current && attempts.current === 0) tellHost(ended)
    }
  }
  const chat = useSendMessage(conversationId, {
    ...options,
    onTurnFinished: finished,
    inlineErrors: true,
  })
  const { turn } = chat

  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
      if (attempts.current === 0) {
        // An approved call seen running (another tab's) is nobody's to report on from here.
        if (isBusyChat(told.current)) tellHost('finished')
        return
      }
      // `useSendMessage` stops the reply; a card's answer still before its approval stops here.
      stopGate.current.open()
      tellHost('stopping')
    }
  }, [tellHost])

  const send = async (content: string) => {
    begin()
    setDraft('')
    try {
      await chat.sendAsync(content)
    } catch {
      // `chat.error` says why; the words go back in the box unless they wrote others since.
      setDraft(now => now || content)
    }
  }
  const stop = () => {
    stopGate.current.open()
    setStopPressed(true)
    chat.stop()
  }

  // A first message handed over from Home's composer is sent once the thread has loaded.
  useHandOverMessage(conversationId, Boolean(thread.data) && !running, m => void send(m))
  const ready = conversationId ? Boolean(thread.data) : Boolean(options.onConversation)
  const taken = useRef<ChatThreadProps['ask']>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each ask is taken once
  useEffect(() => {
    if (!ask || taken.current === ask) return
    // The box takes no focus until it may be written in.
    if (!ready || (ask.send && running)) return
    taken.current = ask
    if (ask.send) void send(ask.message)
    else {
      setDraft(ask.message)
      inputRef.current?.focus()
    }
  }, [ask, running, ready])

  const messages = thread.data?.messages
  const current = currentOf(messages ?? [])
  const toolFinished = (approval: ChatApproval) => {
    if (approval.status === 'resolved') {
      options.onToolFinished?.(approvedCall(approval, messages))
    }
  }
  const answeredHere = useRef(new Set<string>())
  const asks = useOpenApprovals(
    conversationId,
    [
      ...new Set([
        ...current.flatMap(m => approvalIdsOf(unitChatCardsFromToolCalls(m.toolCalls))),
        ...approvalIdsOf(turn.cards),
      ]),
    ],
    // One approved in another tab, or before a reload.
    approval => {
      if (!answeredHere.current.has(approval.id)) toolFinished(approval)
    }
  )

  const stoppingNow = running && stopPressed
  const state: ChatState = running ? (stoppingNow ? 'stopping' : 'running') : (asks ?? last)
  useEffect(() => tellHost(state), [state, tellHost])

  const approvals = useApprovalAnswers(conversationId, {
    onStart: begin,
    // Stop does not wait for the host's own step, however long that takes.
    beforeApproval: async () => {
      const before = Promise.resolve(options.beforeSend?.())
      before.catch(() => {})
      await Promise.race([before, stopGate.current.opened])
      if (stopGate.current.isOpen) throw new StoppedError()
    },
    // The assistant goes on from the outcome by itself, unless they pressed Stop or left.
    onAnswered: approval => {
      answeredHere.current.add(approval.id)
      toolFinished(approval)
      if (stopGate.current.isOpen || !chat.continueAfter(approval.id)) {
        finished({ outcome: 'stopped', settled: true })
      }
    },
    onAskedAgain: () => finished({ outcome: 'stopped', settled: true }),
    onRefused: error =>
      finished(
        error instanceof StoppedError
          ? { outcome: 'stopped', settled: true }
          : {
              outcome: 'failed',
              settled: !(error instanceof AnswerLostError),
              message: error.message,
            }
      ),
  })
  const cards: Omit<ChatCardContext, 'current'> = {
    ...(conversationId && { conversationId }),
    approvals,
  }

  const notConfigured =
    readiness.data?.ready === false ||
    isAiNotConfigured(chat.error) ||
    isAiNotConfigured(thread.error)
  const lastMessage = messages?.at(-1)
  const canContinue = !running && turn.status === 'idle' && lastMessage?.stopReason === 'max_turns'
  const problem = notConfigured ? null : sendProblem(chat.error)

  return (
    <>
      <Transcript
        {...{ conversationId, messages, turn, cards, showUsage, compact, empty, note }}
        loading={Boolean(conversationId) && thread.isLoading}
      />
      {canContinue && (
        <div className={`flex flex-wrap items-center gap-2 pb-1 ${compact ? 'px-3' : 'px-4'}`}>
          <button
            type="button"
            className="btn btn-sm pointer-coarse:min-h-11"
            onClick={() => void send('Continue')}
          >
            Continue
          </button>
        </div>
      )}
      {problem && (
        <p
          role="alert"
          className={`pt-1 text-sm text-error [overflow-wrap:anywhere] ${compact ? 'px-3' : 'px-4'}`}
        >
          {problem}
        </p>
      )}
      {notConfigured ? (
        // The thread stays readable; only the composer gives way to the call to action.
        <div className="border-t border-[color:var(--border-subtle)] px-4 py-3">
          <ChatNotConfigured inline />
        </div>
      ) : (
        <ChatComposer
          {...(composerId && { id: composerId })}
          draft={draft}
          onDraft={setDraft}
          disabled={!ready || thread.isError}
          streaming={running}
          stopping={stoppingNow}
          onSend={content => void send(content)}
          onStop={stop}
          compact={compact}
          placeholder={conversationId ? 'Reply…' : 'Ask something…'}
          inputRef={inputRef}
        />
      )}
    </>
  )
}

/** Stop was pressed before an approval went out. The card says nothing: they know. */
class StoppedError extends Error {
  constructor() {
    super('')
    this.name = 'StoppedError'
  }
}

/** Why a message or a continuation did not go out, in the server's words or the host's. */
function sendProblem(error: Error | null): string | null {
  if (!error) return null
  if (!(error instanceof ApiError)) {
    // A `TypeError` is the browser's own, for a request that never arrived.
    return error instanceof TypeError ? 'The reply could not be sent.' : error.message
  }
  // A continuation already taken, or one the person wrote past: their card says what happened.
  return error.code === 'approval_not_continuable' ? null : error.message
}

/** An approved call as a finished one: its input is on the thread, its outcome on the ask. */
function approvedCall(approval: ChatApproval, messages: readonly Message[] | undefined) {
  const call = messages
    ?.flatMap(m => m.toolCalls ?? [])
    .find(record => record.id === approval.toolCallId)
  return {
    name: approval.toolName,
    input: call?.input,
    result: undefined,
    summary: approval.outcome,
    isError: approval.failed === true,
    changed: approval.failed !== true,
  }
}

function Transcript({
  conversationId,
  loading,
  messages,
  turn,
  cards,
  showUsage,
  compact,
  empty,
  note,
}: {
  conversationId: string | undefined
  loading: boolean
  messages: readonly Message[] | undefined
  turn: ReturnType<typeof useSendMessage>['turn']
  cards: Omit<ChatCardContext, 'current'>
  showUsage: boolean
  compact: boolean
  empty: ReactNode
  note: ReactNode
}) {
  const count = messages?.length ?? 0
  // One query for the page's answers, not one per bubble.
  const answerIds = (messages ?? []).filter(m => m.role === 'assistant').map(m => m.id)
  const { data: myVotes } = useMyFeedback('message', answerIds)

  // Follow the reply, and anything that grows after it (a card), while the reader is at the end.
  const { logRef, bottomRef } = useFollowLog([
    count,
    turn.text,
    turn.status,
    turn.cards?.length,
    conversationId,
  ])

  // Entity cards link to a page behind the flag: shown only while the reader has it.
  const facts = useNavGuard()(KNOWLEDGE_FACTS_GUARD)
  const showTurn = turn.status !== 'idle'
  return (
    <div
      ref={logRef}
      className={`flex-1 min-h-0 overflow-y-auto py-3 space-y-1 ${compact ? 'px-3' : 'px-4'}`}
      role="log"
      aria-live="polite"
      aria-label="Messages"
    >
      {note && <p className="pb-2 text-xs text-muted">{note}</p>}
      {loading ? (
        <SkeletonRows rows={3} />
      ) : count === 0 && !showTurn ? (
        (empty ?? <p className="text-sm text-muted text-center py-8">Say hello to begin.</p>)
      ) : (
        messages
          ?.filter(m => m.role === 'user' || m.role === 'assistant')
          .map((message, index, shown) => (
            <ChatBubble
              key={message.id}
              speaker={message.role as 'user' | 'assistant'}
              content={message.content}
              time={message.createdAt}
              wide={compact}
              usage={showUsage ? message.usage : undefined}
              // A reply that ended early may have no closing words, so it keeps what it did.
              {...(endedEarly(message.stopReason) && {
                notice: ENDED_EARLY[message.stopReason ?? ''],
                toolSteps: (message.toolCalls ?? []).map(call => ({
                  id: call.id,
                  label: toolResultLabel(call.result, call.label || toolLabel(call.name)),
                  done: true,
                })),
              })}
              // Derived, never stored: the same mapper the stream used, over the row's tool calls.
              documents={documentCardsFromToolCalls(message.toolCalls)}
              entities={facts ? entityCardsFromToolCalls(message.toolCalls) : undefined}
              cards={unitChatCardsFromToolCalls(message.toolCalls)}
              // A card that acts (a proposal) is live only on the latest turn: read-only once the
              // person has written again, or while the row is still the optimistic one.
              cardContext={{
                ...cards,
                current:
                  !shown.slice(index + 1).some(m => m.role === 'user') &&
                  !message.id.startsWith('optimistic-'),
              }}
              actions={
                message.role === 'assistant' ? (
                  <FeedbackThumbs
                    target="message"
                    targetId={message.id}
                    rating={myVotes?.get(message.id)}
                  />
                ) : undefined
              }
            />
          ))
      )}
      {showTurn && (
        <ChatBubble
          speaker="assistant"
          content={turn.text}
          wide={compact}
          streaming={turn.status === 'streaming'}
          usage={showUsage ? turn.usage : undefined}
          model={showUsage ? turn.model : undefined}
          toolSteps={turn.toolSteps}
          notice={turn.notice ? NOTICE_TEXT[turn.notice] : undefined}
          documents={turn.documents}
          entities={facts ? turn.entities : undefined}
          cards={turn.cards}
          cardContext={{ ...cards, current: true }}
          error={turn.error?.message}
        />
      )}
      <div ref={bottomRef} />
    </div>
  )
}
