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
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/outline'
import type { Conversation } from '@rocketflare/kit-contracts/ai/chat'
import { ChatNotConfigured } from '@rocketflare/kit-ui/components/chat/ChatNotConfigured'
import { ChatStatsPanel } from '@rocketflare/kit-ui/components/chat/ChatStatsPanel'
import { ChatThread } from '@rocketflare/kit-ui/components/chat/ChatThread'
import { NewChat } from '@rocketflare/kit-ui/components/chat/NewChat'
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
} from '@rocketflare/kit-ui/hooks/useChat'
import { usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
import { isAiNotConfigured } from '@rocketflare/kit-ui/streams/aguiStream'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'

/** Whether the inspector was left open. Remembered, because it is a working posture, not a task. */
const STATS_PREFERENCE_KEY = 'chat:stats'

function readStatsPreference(): boolean {
  try {
    return localStorage.getItem(STATS_PREFERENCE_KEY) === 'open'
  } catch {
    return false
  }
}

/** The words in a chat context's kind: `sales.lead` is a lead, in example sales. */
function contextWords(kind: string): { what: string; unit: string } {
  const [unit = '', what = ''] = kind.split('.').map(part => part.replaceAll('-', ' '))
  return { what, unit }
}

export default function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>()
  // Words another page put in the message box (`/chat?q=`); the person sends them.
  const question = useSearchParams()[0].get('q')?.trim()
  const navigate = useNavigate()
  const { can } = usePermissions()
  const canConfigure = can('manage', 'AiConfig')

  const [page, setPage] = useState(1)
  const list = useConversations({ page })
  const readiness = useChatReadiness()
  const create = useCreateConversation()
  const remove = useDeleteConversation()
  const thread = useConversation(conversationId)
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

  const notConfigured = readiness.data?.ready === false || isAiNotConfigured(create.error)
  const about = thread.data?.contextKind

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
                        {conversation.contextKind &&
                          ` · ${contextWords(conversation.contextKind).what}`}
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
            <ChatNotConfigured />
          </div>
        ) : !conversationId && question ? (
          <NewChat message={question} composerId="chat-composer" />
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
            <ChatThread
              key={conversationId}
              conversationId={conversationId}
              composerId="chat-composer"
              // Token counts and the model are inspector detail: shown only with Stats open.
              showUsage={canConfigure && showStats}
              note={
                about &&
                `This chat belongs to a page (${contextWords(about).what}, in ${contextWords(about).unit}) and has that page's tools only. For anything else, start a new conversation.`
              }
            />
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
