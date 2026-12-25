/**
 * The chat panel as pages open it (`ChatPanel`): one side panel is open at a time, by the kind of
 * thing it is about, so moving to another record of the same kind keeps it open on the new one. A
 * page's own button ("Ask about this") opens it with `open({ message })`: the message is the person's,
 * put in the box for them to send, or sent as theirs with `send: true`. Light: it carries no chat code.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { usePermissions } from './usePermissions'

/** What a page's button asks for as it opens the chat. */
export interface ChatPanelAsk {
  /** The person's message, shown to them: never instructions they cannot see. */
  message: string
  /** Send it at once, as theirs. Absent: it waits in the box. */
  send?: boolean
}

interface ChatPanelState {
  /** The kind whose side panel is open. */
  open: string | null
  /** An ask no chat has taken yet. */
  ask: (ChatPanelAsk & { kind: string }) | null
}

let state: ChatPanelState = { open: null, ask: null }
const listeners = new Set<() => void>()

function change(next: Partial<ChatPanelState>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function openChatPanel(kind: string, ask?: ChatPanelAsk): void {
  change({ open: kind, ask: ask ? { ...ask, kind } : null })
}

export function closeChatPanel(kind: string): void {
  if (state.open === kind) change({ open: null })
}

/** Take the ask waiting for `kind`, once. */
export function takeChatPanelAsk(kind: string): ChatPanelAsk | null {
  const { ask } = state
  if (ask?.kind !== kind) return null
  change({ ask: null })
  return ask
}

/** How long a panel's page may be gone (the next record loading) before the panel counts as left. */
const LEFT_AFTER_MS = 3_000
const mounted = new Map<string, number>()

/** A side panel of `kind` is on the page; answers its removal. */
export function sidePanelMounted(kind: string): () => void {
  mounted.set(kind, (mounted.get(kind) ?? 0) + 1)
  return () => {
    mounted.set(kind, (mounted.get(kind) ?? 1) - 1)
    setTimeout(() => {
      if (!mounted.get(kind)) closeChatPanel(kind)
    }, LEFT_AFTER_MS)
  }
}

export function useChatPanelState(): ChatPanelState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state
  )
}

/**
 * The chat panel about `kind`, for a page's own button. `available` is false for somebody who may not
 * chat: show no button.
 */
export function useChatPanel(kind: string): {
  available: boolean
  isOpen: boolean
  open: (ask?: ChatPanelAsk) => void
  close: () => void
} {
  const { can } = usePermissions()
  const { open: current } = useChatPanelState()
  const open = useCallback((ask?: ChatPanelAsk) => openChatPanel(kind, ask), [kind])
  const close = useCallback(() => closeChatPanel(kind), [kind])
  return { available: can('create', 'Conversation'), isOpen: current === kind, open, close }
}
