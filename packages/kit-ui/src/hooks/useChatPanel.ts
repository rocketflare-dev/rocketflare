/**
 * The chat panels on a page (`ChatPanel`), as pages reach them. One side panel is open at a time: the
 * one whose button was pressed, which stays open as its page moves to another record; or, for a page's
 * own button ("Ask about this"), the kind's. `open({ message })` hands the chat a message of the
 * person's, put in the box for them to send, or sent as theirs with `send: true`: about the record it
 * was asked on, and never about another that is shown later. `busy` says when the assistant may be
 * changing what the page shows. Light: it carries no chat code.
 */
import type { ChatContextRef } from '@rocketflare/kit-contracts/ai/chat'
import { useCallback, useEffect, useId, useSyncExternalStore } from 'react'
import { usePermissions } from './usePermissions'

type Ref = ChatContextRef['ref']

/** What a page's button asks for as it opens the chat. */
export interface ChatPanelAsk {
  /** The person's message, shown to them: never instructions they cannot see. */
  message: string
  /** Send it at once, as theirs. Absent: it waits in the box. */
  send?: boolean
  /**
   * The record it is about, as in the panel's `context.ref`. Absent: the one a panel of this kind is on
   * now, or is put on by this very press. Give it where several panels of one kind are on the page.
   */
  ref?: Ref
}

/** A panel on the page, open or not. */
interface MountedPanel {
  id: string
  kind: string
  refKey: string
  side: boolean
}

interface ChatPanelState {
  panels: readonly MountedPanel[]
  /** The open side panel: its `id` when its own button opened it, else whichever `refKey` names. */
  open: { kind: string; id: string | null; refKey: string | null } | null
  /** An ask no chat has taken yet; `refKey` null until a panel is there to say which record. */
  ask: (ChatPanelAsk & { kind: string; refKey: string | null; at: number }) | null
  /** The threads at work, by an id of their own. */
  busy: ReadonlyMap<string, string>
}

/** How long a panel's page may be gone (the next record loading) before the panel counts as left. */
const LEFT_AFTER_MS = 3_000
/** How long an ask that names no record waits for a panel to be put on one. */
const UNBOUND_ASK_MS = 2_000
/** How long an ask waits for its chat to load. */
const ASK_MS = 30_000

let state: ChatPanelState = { panels: [], open: null, ask: null, busy: new Map() }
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

/** One key for a ref, whatever order its ids are written in. */
export const chatRefKey = (ref: Ref): string =>
  JSON.stringify(Object.entries(ref).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** The side panel that is open now, among those mounted. */
function shownPanel({ panels, open }: ChatPanelState): MountedPanel | undefined {
  if (!open) return undefined
  const side = panels.filter(panel => panel.side && panel.kind === open.kind)
  return (
    side.find(panel => panel.id === open.id) ??
    side.find(panel => panel.refKey === open.refKey) ??
    // The page was built again for its next record. In a list, that would be somebody else's row.
    (side.length === 1 || (open.id === null && open.refKey === null) ? side[0] : undefined)
  )
}

/** The record a kind's chat is on: the open side panel's, else the only panel's. */
function refKeyShown(kind: string): string | null {
  const shown = shownPanel(state)
  if (shown?.kind === kind) return shown.refKey
  const panels = state.panels.filter(panel => panel.kind === kind)
  return panels.length === 1 ? (panels[0] as MountedPanel).refKey : null
}

export function openChatPanel(kind: string, ask?: ChatPanelAsk): void {
  const named = ask?.ref ? chatRefKey(ask.ref) : null
  const { open } = state
  const same = open?.kind === kind && (named === null || shownPanel(state)?.refKey === named)
  if (!same) change({ open: { kind, id: null, refKey: named } })
  // Held to the panel it is now, so it stays open as that one moves to another record.
  const shown = shownPanel(state)
  if (shown) change({ open: shown })
  const refKey = named ?? refKeyShown(kind)
  change({ ask: ask ? { ...ask, kind, refKey, at: Date.now() } : null })
}

/** Open the side panel whose own button was pressed. */
export function openSidePanel(panel: { id: string; kind: string; refKey: string }): void {
  change({ open: panel, ask: null })
}

/** Close the kind's side panel, and forget what was asked of its chat and not taken yet. */
export function closeChatPanel(kind: string): void {
  const { open, ask } = state
  if (open?.kind !== kind && ask?.kind !== kind) return
  change({
    ...(open?.kind === kind && { open: null }),
    ...(ask?.kind === kind && { ask: null }),
  })
}

/** Take the ask waiting for the chat about this record, once. */
export function takeChatPanelAsk({ kind, ref }: ChatContextRef): ChatPanelAsk | null {
  const { ask } = state
  if (ask?.kind !== kind || ask.refKey !== chatRefKey(ref)) return null
  change({ ask: null })
  return Date.now() - ask.at < ASK_MS ? ask : null
}

/** A panel is on the page; answers its removal. */
function panelMounted(panel: MountedPanel): () => void {
  change({ panels: [...state.panels.filter(p => p.id !== panel.id), panel] })
  const { ask, open } = state
  if (ask?.kind === panel.kind && ask.refKey === null) {
    const late = Date.now() - ask.at > UNBOUND_ASK_MS
    change({ ask: late ? null : { ...ask, refKey: panel.refKey } })
  }
  // It moved to another record, still open.
  if (open?.id === panel.id) change({ open: { ...open, refKey: panel.refKey } })
  return () => {
    change({ panels: state.panels.filter(p => p !== panel) })
    if (state.open?.kind !== panel.kind) return
    setTimeout(() => {
      if (!shownPanel(state) && state.open?.kind === panel.kind) closeChatPanel(panel.kind)
    }, LEFT_AFTER_MS)
  }
}

/** Keeps a panel in the list while it is on the page; answers its id and whether it is the open one. */
export function useMountedPanel({ kind, ref }: ChatContextRef, side: boolean) {
  const id = useId()
  const refKey = chatRefKey(ref)
  useEffect(() => panelMounted({ id, kind, refKey, side }), [id, kind, refKey, side])
  const isOpen = useChatPanelState(now => shownPanel(now)?.id === id)
  const open = useCallback(() => openSidePanel({ id, kind, refKey }), [id, kind, refKey])
  return { isOpen, open }
}

/** A thread of `kind` is at work, or no longer: `useChatPanel(kind).busy`. */
export function setChatBusy(thread: string, kind: string, busy: boolean): void {
  if (state.busy.has(thread) === busy) return
  const next = new Map(state.busy)
  if (busy) next.set(thread, kind)
  else next.delete(thread)
  change({ busy: next })
}

export function useChatPanelState<T>(read: (state: ChatPanelState) => T): T {
  const get = () => read(state)
  return useSyncExternalStore(subscribe, get, get)
}

/**
 * The chat panel about `kind`, for the page it is on.
 *
 * - `busy`: the assistant is at work and may be changing what the page shows. Hold the page's own
 *   editing while it is true. The kit lets go of it in every case: the reply ends, fails, is stopped or
 *   is lost, the panel is closed, moves to another record or leaves the page.
 * - `open`, `close`, `isOpen`: its side panel, for a button of the page's own.
 * - `available` is false for somebody who may not chat: show no button.
 */
export function useChatPanel(kind: string): {
  available: boolean
  isOpen: boolean
  busy: boolean
  open: (ask?: ChatPanelAsk) => void
  close: () => void
} {
  const { can } = usePermissions()
  const isOpen = useChatPanelState(now => now.open?.kind === kind)
  const busy = useChatPanelState(now => [...now.busy.values()].includes(kind))
  const open = useCallback((ask?: ChatPanelAsk) => openChatPanel(kind, ask), [kind])
  const close = useCallback(() => closeChatPanel(kind), [kind])
  return { available: can('create', 'Conversation'), isOpen, busy, open, close }
}
