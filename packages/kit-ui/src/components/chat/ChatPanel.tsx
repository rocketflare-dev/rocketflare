/**
 * A chat about what a page shows, for any page: `<ChatPanel context={{ kind, ref }} />`, where `kind` is
 * one a unit registered on the server (`defineChatContext`). It is the kit's own chat (the thread, live
 * tools, approval cards, Stop), with the tools that kind has.
 *
 * - `placement="side"`: a button where it is rendered, and a panel at the side of the window (a sheet
 *   from the bottom on a phone). One is open at a time, and moving to another record switches it to
 *   that one. For a page with no room of its own.
 * - `placement="inline"` (the default): it fills the box the page gives it, from 280px wide. A page that
 *   puts it in a tab keeps it mounted and hides it: unmounting it ends a reply that is being written.
 *
 * The chat itself loads when it is first shown, so a page that may never open it does not carry it.
 */
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'
import type { ChatContextHint, ChatContextRef } from '@rocketflare/kit-contracts/ai/chat'
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChatToolFinished, ChatTurnFinished } from '../../hooks/useChat'
import { sidePanelMounted, useChatPanel } from '../../hooks/useChatPanel'
import { SkeletonRows } from '../shared'
import { ErrorBoundary } from '../shell/ErrorBoundary'
import type { ChatState } from './ChatThread'

const ChatPanelBody = lazy(() => import('./ChatPanelBody'))

export interface ChatPanelProps {
  /** What the chat is about. Another `ref` is another conversation. */
  context: ChatContextRef
  /** What the person is looking at in it, sent with each message (a selected row). */
  hint?: ChatContextHint
  placement?: 'inline' | 'side'
  /** The button's words, for `side`. */
  label?: string
  /** Shown before the first message; a sentence about what can be asked, by default. */
  empty?: ReactNode
  /**
   * Awaited before a message is sent and before an approval is (save what the page holds). Throwing
   * stops it, and the chat shows the error's message.
   */
  beforeSend?: () => void | Promise<void>
  /** After each tool call. A page whose data the kit already keeps live needs no handler. */
  onToolFinished?: (event: ChatToolFinished) => void
  /** Once a reply is over: no tool call of it runs after this. */
  onTurnFinished?: (event: ChatTurnFinished) => void
  /** Hold the page's own editing while it is `running` or `stopping`. */
  onStateChange?: (state: ChatState) => void
}

export function ChatPanel({ placement = 'inline', label = 'Ask AI', ...body }: ChatPanelProps) {
  return placement === 'side' ? (
    <SidePanel label={label} {...body} />
  ) : (
    <Loaded>
      <ChatPanelBody {...body} />
    </Loaded>
  )
}

function Loaded({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={() => (
        <p role="alert" className="p-4 text-sm text-secondary">
          The chat could not be shown. Reload the page to try again.
        </p>
      )}
    >
      <Suspense fallback={<SkeletonRows rows={3} className="p-3" />}>{children}</Suspense>
    </ErrorBoundary>
  )
}

function SidePanel({ label, ...body }: Omit<ChatPanelProps, 'placement'> & { label: string }) {
  const { kind } = body.context
  const { available, isOpen, open, close } = useChatPanel(kind)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // Closing hides it: a reply goes on, and opening it again shows where it got to.
  const [shown, setShown] = useState(false)
  if (isOpen && !shown) setShown(true)

  useEffect(() => sidePanelMounted(kind), [kind])
  useEffect(() => {
    if (isOpen) panel.current?.focus()
  }, [isOpen])

  if (!available) return null
  const dismiss = () => {
    close()
    button.current?.focus()
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn btn-sm gap-1.5 pointer-coarse:min-h-11"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? dismiss() : open())}
      >
        <ChatBubbleLeftRightIcon className="h-4 w-4" aria-hidden="true" />
        {label}
      </button>
      {shown &&
        createPortal(
          <div hidden={!isOpen}>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Close chat"
              className="fixed inset-0 z-40 bg-[color:var(--overlay)] md:hidden"
              onClick={dismiss}
            />
            <div
              ref={panel}
              role="dialog"
              aria-label="Chat"
              tabIndex={-1}
              className="fixed z-40 flex flex-col border-[color:var(--border-subtle)] bg-[color:var(--surface-panel)] outline-none inset-x-0 bottom-0 h-[85dvh] rounded-t-2xl border-t md:inset-x-auto md:top-14 md:right-0 md:bottom-0 md:h-auto md:w-[26rem] md:rounded-none md:border-t-0 md:border-l"
              onKeyDown={event => {
                if (event.key === 'Escape') dismiss()
              }}
            >
              <Loaded>
                <ChatPanelBody {...body} onClose={dismiss} />
              </Loaded>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
