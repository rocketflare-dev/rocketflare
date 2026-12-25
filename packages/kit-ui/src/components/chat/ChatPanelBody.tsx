/**
 * What `ChatPanel` shows once it is on screen: the thing's name, New chat, and the person's thread
 * about it (`ChatThread`). The unit opens the thing as the person first (`POST /api/chat/contexts/open`),
 * so somebody who may not open it is told so and gets no box to write in.
 */
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { openChatContextRoute } from '@rocketflare/kit-contracts/routes/chat'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { queryKeys } from '../../api/query-keys'
import { callRoute } from '../../api/route-call'
import { useChatReadiness } from '../../hooks/useAiConfig'
import {
  type ChatPanelAsk,
  chatRefKey,
  setChatBusy,
  takeChatPanelAsk,
  useChatPanelState,
} from '../../hooks/useChatPanel'
import { usePermissions } from '../../hooks/usePermissions'
import { SkeletonRows } from '../shared'
import { ChatNotConfigured } from './ChatNotConfigured'
import type { ChatPanelProps } from './ChatPanel'
import { type ChatState, ChatThread, isBusyChat } from './ChatThread'

/** One thread's part in what the host is told; a new one for each thread the panel shows. */
interface Seat {
  id: string
  state: ChatState
}

/**
 * What the host is told, over the threads a panel shows one after another: a thread that was left while
 * its reply ran is `stopping` until that reply is over, whatever the next one is doing, and then the
 * next one speaks. It outlives the panel, so the last word is always said.
 */
function useHost(onStateChange: ((state: ChatState) => void) | undefined) {
  const id = useId()
  const latest = useRef(onStateChange)
  latest.current = onStateChange
  const [host] = useState(() => {
    let seats: Seat[] = []
    let count = 0
    let told: ChatState = 'idle'
    const tell = () => {
      const now = seats.filter(seat => isBusyChat(seat.state)).at(-1) ?? seats.at(-1)
      if (!now || now.state === told) return
      told = now.state
      latest.current?.(told)
    }
    return {
      seat: (): Seat => ({ id: `${id}${count++}`, state: 'idle' }),
      take: (seat: Seat) => {
        if (seats.at(-1) === seat) return
        seats = [...seats.filter(s => s !== seat && isBusyChat(s.state)), seat]
        tell()
      },
      report: (seat: Seat, about: string, state: ChatState) => {
        seat.state = state
        setChatBusy(seat.id, about, isBusyChat(state))
        if (!seats.includes(seat)) seats = [...seats, seat]
        tell()
        seats = seats.filter((s, at) => at === seats.length - 1 || isBusyChat(s.state))
      },
    }
  })
  return host
}
type Host = ReturnType<typeof useHost>

export default function ChatPanelBody(
  props: Omit<ChatPanelProps, 'placement' | 'label'> & { onClose?: () => void }
) {
  const { can } = usePermissions()
  const readiness = useChatReadiness()
  const host = useHost(props.onStateChange)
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
  const { kind, ref } = props.context
  return <OpenedPanel key={`${kind} ${chatRefKey(ref)}`} {...props} host={host} />
}

function OpenedPanel({
  context,
  onClose,
  host,
  empty,
  onStateChange: _,
  ...thread
}: Omit<ChatPanelProps, 'placement' | 'label'> & { onClose?: () => void; host: Host }) {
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
  const [seat, setSeat] = useState(host.seat)
  const [state, setState] = useState<ChatState>('idle')
  const [ask, setAsk] = useState<ChatPanelAsk | null>(null)
  const latest = useRef<string>(undefined)
  useEffect(() => host.take(seat), [host, seat])
  const waitingAsk = useChatPanelState(now => now.ask)
  // biome-ignore lint/correctness/useExhaustiveDependencies: this panel is one record's for good
  useEffect(() => {
    const taken = waitingAsk && takeChatPanelAsk(context)
    if (taken) setAsk(taken)
  }, [waitingAsk])

  if (opened.isPending) {
    return (
      <Frame title="Chat" onClose={onClose}>
        <SkeletonRows rows={3} className="p-3" />
      </Frame>
    )
  }
  // A later read that fails changes nothing on screen: each message is checked by the server anyway.
  if (!opened.data) return <Message onClose={onClose}>{opened.error.message}</Message>

  const { title, conversation, tools } = opened.data
  const busy = isBusyChat(state)
  // Their latest thread may be another by now (another tab's): not while a reply is on this one.
  if (!busy && !chosen) latest.current = conversation?.id
  const conversationId = chosen ? chosen.id : latest.current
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
            setSeat(host.seat)
            setState('idle')
            setAsk(null)
          }}
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
          New chat
        </button>
      }
    >
      <ChatThread
        key={seat.id}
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
          host.report(seat, context.kind, next)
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
