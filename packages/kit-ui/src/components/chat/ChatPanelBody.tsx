/**
 * What `ChatPanel` shows once it is on screen: the thing's name, New chat, and the person's thread
 * about it (`ChatThread`). The unit opens the thing as the person first (`POST /api/chat/contexts/open`),
 * so somebody who may not open it is told so and gets no box to write in.
 */
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { openChatContextRoute } from '@rocketflare/kit-contracts/routes/chat'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { queryKeys } from '../../api/query-keys'
import { callRoute } from '../../api/route-call'
import { useChatReadiness } from '../../hooks/useAiConfig'
import { type ChatPanelAsk, takeChatPanelAsk, useChatPanelState } from '../../hooks/useChatPanel'
import { usePermissions } from '../../hooks/usePermissions'
import { SkeletonRows } from '../shared'
import { ChatNotConfigured } from './ChatNotConfigured'
import type { ChatPanelProps } from './ChatPanel'
import { type ChatState, ChatThread } from './ChatThread'

export default function ChatPanelBody(
  props: Omit<ChatPanelProps, 'placement' | 'label'> & { onClose?: () => void }
) {
  const { can } = usePermissions()
  const readiness = useChatReadiness()
  if (!can('create', 'Conversation')) {
    return <Message onClose={props.onClose}>Chat is not available to your account.</Message>
  }
  if (readiness.data?.ready === false) {
    return (
      <Frame title="Chat" onClose={props.onClose}>
        <div className="flex flex-1 items-center justify-center p-4">
          <ChatNotConfigured />
        </div>
      </Frame>
    )
  }
  // Another thing is another conversation, whatever the last one was in the middle of.
  return <OpenedPanel key={JSON.stringify(props.context)} {...props} />
}

function OpenedPanel({
  context,
  onClose,
  onStateChange,
  empty,
  ...thread
}: Omit<ChatPanelProps, 'placement' | 'label'> & { onClose?: () => void }) {
  const queryClient = useQueryClient()
  const key = queryKeys.chat.context(context)
  const opened = useQuery({
    queryKey: key,
    queryFn: () =>
      callRoute(openChatContextRoute, { body: { context } }, { showErrorToast: false }),
    retry: false,
  })
  // `{}` after "New chat": no thread until the first message opens one.
  const [chosen, setChosen] = useState<{ id?: string } | null>(null)
  const [fresh, setFresh] = useState(0)
  const [state, setState] = useState<ChatState>('idle')
  const [ask, setAsk] = useState<ChatPanelAsk | null>(null)
  const waitingAsk = useChatPanelState().ask
  useEffect(() => {
    const taken = waitingAsk?.kind === context.kind && takeChatPanelAsk(context.kind)
    if (taken) setAsk(taken)
  }, [waitingAsk, context.kind])

  if (opened.isPending) {
    return (
      <Frame title="Chat" onClose={onClose}>
        <SkeletonRows rows={3} className="p-3" />
      </Frame>
    )
  }
  if (opened.isError) return <Message onClose={onClose}>{opened.error.message}</Message>

  const { title, conversation, tools } = opened.data
  const conversationId = chosen ? chosen.id : conversation?.id
  const busy = state === 'running' || state === 'stopping'
  return (
    <Frame
      title={title}
      onClose={onClose}
      actions={
        <button
          type="button"
          className="btn btn-ghost btn-xs gap-1 pointer-coarse:min-h-11"
          disabled={busy || !conversationId}
          onClick={() => {
            setChosen({})
            setFresh(n => n + 1)
            setAsk(null)
          }}
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
          New chat
        </button>
      }
    >
      <ChatThread
        key={fresh}
        {...thread}
        compact
        context={context}
        conversationId={conversationId}
        ask={ask}
        onConversation={id => {
          setChosen({ id })
          void queryClient.invalidateQueries({ queryKey: key })
        }}
        onStateChange={next => {
          setState(next)
          onStateChange?.(next)
        }}
        note={
          tools
            ? undefined
            : 'Chat’s tools are switched off here: it can answer from what this page shows, and change nothing.'
        }
        empty={
          empty ?? (
            <p className="py-8 text-center text-sm text-muted">
              Ask about {title}, or what to do next.
            </p>
          )
        }
      />
    </Frame>
  )
}

function Frame({
  title,
  actions,
  onClose,
  children,
}: {
  title: string
  actions?: ReactNode
  onClose?: (() => void) | undefined
  children: ReactNode
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between gap-2 border-b border-[color:var(--border-subtle)] px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {onClose && (
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-square touch-target"
              onClick={onClose}
              aria-label="Close chat"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>
      {children}
    </div>
  )
}

function Message({ children, onClose }: { children: string; onClose?: (() => void) | undefined }) {
  return (
    <Frame title="Chat" onClose={onClose}>
      <p role="alert" className="p-4 text-sm text-secondary">
        {children}
      </p>
    </Frame>
  )
}
