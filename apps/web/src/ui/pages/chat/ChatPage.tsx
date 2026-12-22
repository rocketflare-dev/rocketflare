/**
 * `/chat` and `/chat/:conversationId`: a left rail of MY conversations (new, delete,
 * paginated) and the thread pane — `ChatBubble` list, the streaming assistant bubble from
 * `useSendMessage` (which also goes on by itself once an approval card is answered), and the composer (Enter sends, Shift+Enter newline, Stop aborts). A tenant with
 * no chat provider (readiness `none`, or a 503 `ai_not_configured` from create/send) gets a call
 * to action — "Configure AI" for `manage AiConfig` holders, "ask an admin" for everyone else — as
 * the pane's `EmptyState` with no thread open, or in place of the composer under an open thread,
 * whose history stays readable. Lazy in App.tsx so the markdown renderer is its own chunk.
 */

import {
  ChartBarIcon,
  ChatBubbleLeftRightIcon,
  PaperAirplaneIcon,
  PlusIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
} from '@heroicons/react/24/outline'
import type { KitNoticeCode } from '@rocketflare/kit-contracts/ai/agui'
import { type Conversation, unitChatCardsFromToolCalls } from '@rocketflare/kit-contracts/ai/chat'
import { documentCardsFromToolCalls } from '@rocketflare/kit-contracts/ai/embeddings'
import { entityCardsFromToolCalls } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { ChatBubble } from '@rocketflare/kit-ui/components/chat/ChatBubble'
import { ChatStatsPanel } from '@rocketflare/kit-ui/components/chat/ChatStatsPanel'
import { FeedbackThumbs } from '@rocketflare/kit-ui/components/chat/FeedbackThumbs'
import {
  ConfirmModal,
  EmptyState,
  PaginationControls,
  SkeletonRows,
} from '@rocketflare/kit-ui/components/shared'
import { timeAgo } from '@rocketflare/kit-ui/display/format'
import { useChatReadiness } from '@rocketflare/kit-ui/hooks/useAiConfig'
import {
  useConversation,
  useConversations,
  useCreateConversation,
  useDeleteConversation,
  useSendMessage,
} from '@rocketflare/kit-ui/hooks/useChat'
import { useMyFeedback } from '@rocketflare/kit-ui/hooks/useFeedback'
import { useHandOverMessage } from '@rocketflare/kit-ui/hooks/useHandOver'
import { useNavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import { usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
import { KNOWLEDGE_FACTS_GUARD } from '@rocketflare/kit-ui/navigation/feature-guards'
import { isAiNotConfigured } from '@rocketflare/kit-ui/streams/aguiStream'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

/** Whether the inspector was left open. Remembered, because it is a working posture, not a task. */
const STATS_PREFERENCE_KEY = 'chat:stats'

function readStatsPreference(): boolean {
  try {
    return localStorage.getItem(STATS_PREFERENCE_KEY) === 'open'
  } catch {
    return false
  }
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

export default function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>()
  const navigate = useNavigate()
  const { can } = usePermissions()
  const canConfigure = can('manage', 'AiConfig')

  const [page, setPage] = useState(1)
  const list = useConversations({ page })
  const readiness = useChatReadiness()
  const create = useCreateConversation()
  const remove = useDeleteConversation()
  const thread = useConversation(conversationId)
  const {
    send,
    continueAfter,
    stop,
    turn,
    isStreaming,
    error: sendError,
  } = useSendMessage(conversationId)
  // A first message handed over from Home's composer is sent once the thread has loaded.
  useHandOverMessage(conversationId, Boolean(thread.data) && !isStreaming, send)
  const [deleting, setDeleting] = useState<Conversation | null>(null)
  const [showStats, setShowStats] = useState(readStatsPreference)
  const toggleStats = () => {
    setShowStats(next => {
      const value = !next
      try {
        localStorage.setItem(STATS_PREFERENCE_KEY, value ? 'open' : 'closed')
      } catch {
        // A browser with storage disabled still gets the toggle, just not the memory of it.
      }
      return value
    })
  }

  const notConfigured =
    readiness.data?.ready === false ||
    isAiNotConfigured(create.error) ||
    isAiNotConfigured(sendError)

  const startConversation = () =>
    create.mutate({}, { onSuccess: created => navigate(`/chat/${created.id}`) })

  const conversations = list.data?.items ?? []

  return (
    // Fills what the shell leaves: the dynamic viewport (a phone's toolbars come and go) less the
    // 3.5rem header and `main`'s own padding, 1rem a side below `md` and 2rem from it.
    <div className="flex gap-4 h-[calc(100dvh-5.5rem)] md:h-[calc(100dvh-7.5rem)] min-h-[480px]">
      <aside
        aria-label="Conversations"
        className="surface-panel p-0 w-64 shrink-0 hidden md:flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-[color:var(--border-subtle)]">
          <h2 className="text-sm font-semibold">Conversations</h2>
          <button
            type="button"
            className="btn btn-primary btn-xs gap-1"
            onClick={startConversation}
            disabled={create.isPending || notConfigured}
          >
            <PlusIcon className="w-3.5 h-3.5" />
            New
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto p-2" aria-label="Conversation list">
          {list.isLoading ? (
            <SkeletonRows rows={4} className="p-2" />
          ) : conversations.length === 0 ? (
            <p className="text-xs text-muted p-2">No conversations yet.</p>
          ) : (
            <ul className="space-y-0.5">
              {conversations.map(conversation => {
                const active = conversation.id === conversationId
                return (
                  <li key={conversation.id} className="group relative">
                    <Link
                      to={`/chat/${conversation.id}`}
                      data-active={active}
                      aria-current={active ? 'page' : undefined}
                      className="nav-item block px-2.5 py-1.5 pr-8"
                    >
                      <span className="block text-sm truncate">{conversation.title}</span>
                      <span className="block text-xs text-muted">
                        {timeAgo(conversation.lastMessageAt ?? conversation.createdAt)}
                      </span>
                    </Link>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-square absolute right-1 top-1.5 opacity-0 group-hover:opacity-100 focus:opacity-100"
                      aria-label={`Delete "${conversation.title}"`}
                      onClick={() => setDeleting(conversation)}
                    >
                      <TrashIcon className="w-3.5 h-3.5" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </nav>
        {list.data && (
          <div className="px-3 pb-2">
            <PaginationControls
              pagination={list.data.pagination}
              onPageChange={setPage}
              isLoading={list.isFetching}
            />
          </div>
        )}
      </aside>

      <section
        aria-label="Conversation"
        className="surface-panel p-0 flex-1 min-w-0 flex flex-col overflow-hidden"
      >
        {notConfigured && !conversationId ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <NotConfigured canConfigure={canConfigure} />
          </div>
        ) : !conversationId ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <EmptyState
              icon={ChatBubbleLeftRightIcon}
              message="Start a conversation"
              description="Pick a thread on the left or begin a new one."
              action={
                <button
                  type="button"
                  className="btn btn-primary btn-sm gap-1.5"
                  onClick={startConversation}
                  disabled={create.isPending}
                >
                  <PlusIcon className="w-4 h-4" />
                  New conversation
                </button>
              }
            />
          </div>
        ) : (
          <>
            <header className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[color:var(--border-subtle)]">
              <h1 className="text-sm font-semibold truncate min-w-0">
                {thread.data?.title ?? 'Conversation'}
              </h1>
              <div className="flex items-center gap-2 shrink-0">
                {canConfigure && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs gap-1"
                    onClick={toggleStats}
                    aria-pressed={showStats}
                  >
                    <ChartBarIcon className="w-3.5 h-3.5" />
                    Stats
                  </button>
                )}
              </div>
            </header>
            <Transcript
              conversationId={conversationId}
              loading={thread.isLoading}
              messages={thread.data?.messages}
              turn={turn}
              // An answered approval card: the assistant goes on from the outcome by itself.
              continueAfterApproval={continueAfter}
              // Token counts and the model are inspector detail: shown only with Stats open.
              showUsage={canConfigure && showStats}
            />
            {notConfigured ? (
              // The thread stays readable; only the composer gives way to the call to action.
              <div className="border-t border-[color:var(--border-subtle)] px-4 py-3">
                <NotConfigured canConfigure={canConfigure} inline />
              </div>
            ) : (
              <Composer
                key={conversationId}
                disabled={!thread.data || thread.isError}
                streaming={isStreaming}
                onSend={send}
                onStop={stop}
              />
            )}
          </>
        )}
      </section>

      {canConfigure && showStats && conversationId && (
        <ChatStatsPanel conversationId={conversationId} onClose={toggleStats} />
      )}

      <ConfirmModal
        isOpen={deleting !== null}
        title="Delete conversation"
        message={`Delete "${deleting?.title ?? ''}"? Its messages are removed for good.`}
        confirmText="Delete"
        confirmButtonClass="btn-error"
        isLoading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return
          const id = deleting.id
          remove.mutate(id, {
            onSuccess: () => {
              setDeleting(null)
              if (id === conversationId) navigate('/chat')
            },
          })
        }}
      />
    </div>
  )
}

type Turn = ReturnType<typeof useSendMessage>['turn']

function Transcript({
  conversationId,
  loading,
  messages,
  turn,
  continueAfterApproval,
  showUsage,
}: {
  conversationId: string
  continueAfterApproval: (approvalId: string) => void
  loading: boolean
  showUsage: boolean
  messages: NonNullable<ReturnType<typeof useConversation>['data']>['messages'] | undefined
  turn: Turn
}) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const count = messages?.length ?? 0
  // One query for the page's answers, not one per bubble.
  const answerIds = (messages ?? []).filter(m => m.role === 'assistant').map(m => m.id)
  const { data: myVotes } = useMyFeedback('message', answerIds)

  // Follow the reply: every delta and every new message scrolls the log to its end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on content changes, not on ref identity
  useEffect(() => {
    const el = bottomRef.current
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'end' })
  }, [count, turn.text, turn.status, turn.cards?.length, conversationId])

  // A card loads a moment after its message (lazily) and an answered one grows: while the reader
  // is at the end, follow the log as it grows, so a card is never left half below the fold.
  const logRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const log = logRef.current
    if (!log || typeof ResizeObserver === 'undefined') return
    let atEnd = true
    const onScroll = () => {
      atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80
    }
    const follow = new ResizeObserver(() => {
      if (atEnd) bottomRef.current?.scrollIntoView?.({ block: 'end' })
    })
    for (const child of Array.from(log.children)) follow.observe(child)
    const added = new MutationObserver(records => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element) follow.observe(node)
        }
      }
    })
    added.observe(log, { childList: true })
    log.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      follow.disconnect()
      added.disconnect()
      log.removeEventListener('scroll', onScroll)
    }
  }, [])

  // Entity cards link to a page behind the flag: shown only while the reader has it.
  const facts = useNavGuard()(KNOWLEDGE_FACTS_GUARD)
  const showTurn = turn.status !== 'idle'
  return (
    <div
      ref={logRef}
      className="flex-1 overflow-y-auto px-4 py-3 space-y-1"
      role="log"
      aria-live="polite"
      aria-label="Messages"
    >
      {loading ? (
        <SkeletonRows rows={3} />
      ) : count === 0 && !showTurn ? (
        <p className="text-sm text-muted text-center py-8">Say hello to begin.</p>
      ) : (
        messages
          ?.filter(m => m.role === 'user' || m.role === 'assistant')
          .map((message, index, shown) => (
            <ChatBubble
              key={message.id}
              speaker={message.role as 'user' | 'assistant'}
              content={message.content}
              time={message.createdAt}
              usage={showUsage ? message.usage : undefined}
              // Derived, never stored: the same mapper the stream used, over the row's tool calls.
              documents={documentCardsFromToolCalls(message.toolCalls)}
              entities={facts ? entityCardsFromToolCalls(message.toolCalls) : undefined}
              cards={unitChatCardsFromToolCalls(message.toolCalls)}
              // A card that acts (a proposal) is live only on the latest turn: read-only once the
              // person has written again, or while the row is still the optimistic one.
              cardContext={{
                conversationId,
                continueAfterApproval,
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
          streaming={turn.status === 'streaming'}
          usage={showUsage ? turn.usage : undefined}
          model={showUsage ? turn.model : undefined}
          toolSteps={turn.toolSteps}
          notice={turn.notice ? NOTICE_TEXT[turn.notice] : undefined}
          documents={turn.documents}
          entities={facts ? turn.entities : undefined}
          cards={turn.cards}
          cardContext={{ conversationId, current: true, continueAfterApproval }}
          error={turn.error?.message}
        />
      )}
      <div ref={bottomRef} />
    </div>
  )
}

/**
 * No chat provider: "Configure AI" for `manage AiConfig` holders, "ask an administrator" for
 * everyone else. `inline` is the strip that stands in for the composer under a readable thread.
 */
function NotConfigured({
  canConfigure,
  inline = false,
}: {
  canConfigure: boolean
  inline?: boolean
}) {
  const description = canConfigure
    ? 'Add a chat provider so this workspace can answer.'
    : 'Ask an administrator to add a chat provider in Settings → AI.'
  const action = canConfigure ? (
    <Link to="/settings?tab=ai" className="btn btn-primary btn-sm">
      Configure AI
    </Link>
  ) : undefined
  if (!inline) {
    return (
      <EmptyState
        icon={SparklesIcon}
        message="AI is not configured"
        description={description}
        action={action}
      />
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <SparklesIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-medium">AI is not configured</p>
          <p className="text-sm text-secondary">{description}</p>
        </div>
      </div>
      {action}
    </div>
  )
}

function Composer({
  disabled,
  streaming,
  onSend,
  onStop,
}: {
  disabled: boolean
  streaming: boolean
  onSend: (content: string) => void
  onStop: () => void
}) {
  const [draft, setDraft] = useState('')
  const canSend = !disabled && !streaming && draft.trim().length > 0

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (!canSend) return
    onSend(draft.trim())
    setDraft('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <form
      onSubmit={submit}
      className="border-t border-[color:var(--border-subtle)] p-3 flex items-end gap-2"
    >
      <label htmlFor="chat-composer" className="sr-only">
        Message
      </label>
      <textarea
        id="chat-composer"
        className="textarea textarea-sm w-full resize-none leading-snug"
        rows={2}
        placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
        value={draft}
        disabled={disabled}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {streaming ? (
        <button type="button" className="btn btn-sm btn-outline gap-1.5" onClick={onStop}>
          <StopIcon className="w-4 h-4" />
          Stop
        </button>
      ) : (
        <button type="submit" className="btn btn-sm btn-primary gap-1.5" disabled={!canSend}>
          <PaperAirplaneIcon className="w-4 h-4" />
          Send
        </button>
      )}
    </form>
  )
}
