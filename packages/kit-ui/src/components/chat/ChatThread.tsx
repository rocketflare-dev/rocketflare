/**
 * One conversation, live: its messages, the reply being written (tool rows, cards, approvals), the
 * composer, Stop, and the assistant going on by itself once an approval card is answered. The app's
 * Chat page and every chat on a page (`ChatPanel`) are this one component.
 *
 * It fills a flex column it is given. With no `conversationId` and an `onConversation`, the first
 * message opens the thread. A host that must know when the assistant may be changing things reads
 * `onStateChange`: `running` from the moment a message or an approval is on its way until the reply
 * is over, `waiting` while an approval card is the person's to answer.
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
  type SendMessageOptions,
  toolLabel,
  toolResultLabel,
  useConversation,
  useSendMessage,
} from '../../hooks/useChat'
import { useWaitingApprovals } from '../../hooks/useChatApproval'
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
  // Cards being answered, their host's step included: an approved call runs inside its answer.
  const [answering, setAnswering] = useState(0)
  const [stopPressed, setStopPressed] = useState(false)
  const stopNow = useRef(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const pressStop = (pressed: boolean) => {
    stopNow.current = pressed
    setStopPressed(pressed)
  }
  const finished = (event: ChatTurnFinished) => {
    setLast(event.outcome === 'stopped' || event.outcome === 'failed' ? event.outcome : 'finished')
    options.onTurnFinished?.(event)
  }
  const chat = useSendMessage(conversationId, {
    ...options,
    onTurnFinished: finished,
    inlineErrors: true,
  })
  const { turn, isStreaming, stopping } = chat

  const send = async (content: string) => {
    pressStop(false)
    setDraft('')
    try {
      await chat.sendAsync(content)
    } catch {
      setLast('failed')
      // `chat.error` says why; the words go back in the box unless they wrote others since.
      setDraft(now => now || content)
    }
  }
  const stop = () => {
    pressStop(true)
    chat.stop()
  }

  // A first message handed over from Home's composer is sent once the thread has loaded.
  useHandOverMessage(conversationId, Boolean(thread.data) && !isStreaming, m => void send(m))
  const ready = conversationId ? Boolean(thread.data) : Boolean(options.onConversation)
  const taken = useRef<ChatThreadProps['ask']>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each ask is taken once
  useEffect(() => {
    if (!ask || taken.current === ask) return
    // The box takes no focus until it may be written in.
    if (!ready || (ask.send && isStreaming)) return
    taken.current = ask
    if (ask.send) void send(ask.message)
    else {
      setDraft(ask.message)
      inputRef.current?.focus()
    }
  }, [ask, isStreaming, ready])

  const messages = thread.data?.messages
  const current = currentOf(messages ?? [])
  const waiting = useWaitingApprovals(conversationId, [
    ...new Set([
      ...current.flatMap(m => approvalIdsOf(unitChatCardsFromToolCalls(m.toolCalls))),
      ...approvalIdsOf(turn.cards),
    ]),
  ])

  const running = isStreaming || answering > 0
  const stoppingNow = running && (stopping || (answering > 0 && stopPressed))
  const state: ChatState = running
    ? stoppingNow
      ? 'stopping'
      : 'running'
    : waiting
      ? 'waiting'
      : last
  const told = useRef<ChatState>('idle')
  const tell = useRef(onStateChange)
  tell.current = onStateChange
  useEffect(() => {
    if (told.current === state) return
    told.current = state
    tell.current?.(state)
  }, [state])

  const cards: Omit<ChatCardContext, 'current'> = {
    ...(conversationId && { conversationId }),
    beforeApproval: async () => {
      pressStop(false)
      setAnswering(n => n + 1)
      try {
        await options.beforeSend?.()
      } finally {
        setAnswering(n => n - 1)
      }
    },
    onApproval: answered => {
      setAnswering(n => n + (answered === null ? 1 : -1))
      // Undefined: refused, or never sent, and the card says so.
      if (answered?.status === 'resolved') {
        options.onToolFinished?.(approvedCall(answered, messages))
      }
    },
    // An answered card: the assistant goes on from the outcome by itself, unless they pressed Stop.
    continueAfterApproval: approvalId => {
      if (stopNow.current) finished({ outcome: 'stopped', settled: true })
      else chat.continueAfter(approvalId)
    },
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
                  label: toolResultLabel(call.result, toolLabel(call.name)),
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
