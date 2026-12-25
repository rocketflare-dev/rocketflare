/**
 * A chat about what a page shows, for any page: `<ChatPanel context={{ kind, ref }} />`, where `kind` is
 * one a unit registered on the server (`defineChatContext`). It is the kit's own chat (the thread, live
 * tools, approval cards, Stop), with the tools that kind has.
 *
 * - `placement="side"`: a button where it is rendered, and a panel at the side of the window (a sheet
 *   from the bottom on a phone). One is open at a time, and moving to another record switches it to
 *   that one. For a page with no room of its own.
 * - `placement="inline"` (the default): it fills the box the page gives it, from 280px wide. A page that
 *   puts it in a tab keeps it mounted and hides it: unmounting it stops a reply that is being written.
 *
 * The chat itself loads when it is first shown, so a page that may never open it does not carry it.
 */
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'
import type { ChatContextHint, ChatContextRef } from '@rocketflare/kit-contracts/ai/chat'
import {
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import type { ChatToolFinished, ChatTurnFinished } from '../../hooks/useChat'
import { useChatPanel, useMountedPanel } from '../../hooks/useChatPanel'
import { SkeletonRows } from '../shared'
import { modalClosed, modalOpened } from '../shared/modal-stack'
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
  /**
   * Once for each message and each answered approval, whatever became of it: one that `beforeSend` or
   * the server refused, and one cut off by leaving, included. No tool call of it runs after this unless
   * `settled` is false.
   */
  onTurnFinished?: (event: ChatTurnFinished) => void
  /**
   * Where the chat stands. To hold the page's own editing while the assistant works, use
   * `useChatPanel(kind).busy` instead: the kit lets go of that by itself.
   */
  onStateChange?: (state: ChatState) => void
}

export function ChatPanel({ placement = 'inline', label = 'Ask AI', ...body }: ChatPanelProps) {
  return placement === 'side' ? <SidePanel label={label} {...body} /> : <InlinePanel {...body} />
}

function InlinePanel(body: Omit<ChatPanelProps, 'placement' | 'label'>) {
  useMountedPanel(body.context, false)
  return (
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

const WIDE = '(min-width: 48rem)'

/** Is there room beside the page (`md` and up)? Below it the panel is a sheet over the page. */
function useWide(): boolean {
  return useSyncExternalStore(
    listener => {
      const query = window.matchMedia?.(WIDE)
      query?.addEventListener('change', listener)
      return () => query?.removeEventListener('change', listener)
    },
    () => window.matchMedia?.(WIDE).matches ?? true,
    () => true
  )
}

function SidePanel({ label, ...body }: Omit<ChatPanelProps, 'placement'> & { label: string }) {
  const { available, close } = useChatPanel(body.context.kind)
  const { isOpen, open } = useMountedPanel(body.context, true)
  const button = useRef<HTMLButtonElement>(null)
  // Closing hides it: a reply goes on, and opening it again shows where it got to.
  const [shown, setShown] = useState(false)
  if (isOpen && !shown) setShown(true)

  if (!available) return null
  const dismiss = () => {
    close()
    button.current?.focus()
    // Behind a modal sheet nothing takes focus until the sheet has closed.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) button.current?.focus()
    })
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
          <Sheet isOpen={isOpen} onDismiss={dismiss}>
            <Loaded>
              <ChatPanelBody {...body} onClose={dismiss} />
            </Loaded>
          </Sheet>,
          document.body
        )}
    </>
  )
}

/** Beside the page where there is room, the page still in use; on a phone, a modal sheet over it. */
function Sheet({
  isOpen,
  onDismiss,
  children,
}: {
  isOpen: boolean
  onDismiss: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const wide = useWide()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !isOpen) return
    // Older browsers and jsdom have the element and not its methods.
    if (wide) dialog.setAttribute('open', '')
    else {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      modalOpened(dialog)
    }
    dialog.focus()
    return () => {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      modalClosed(dialog)
    }
  }, [isOpen, wide])
  return (
    <dialog
      ref={ref}
      aria-label="Chat"
      tabIndex={-1}
      className="fixed inset-x-0 top-auto bottom-0 z-40 m-0 h-[85dvh] max-h-none w-full max-w-none flex-col rounded-t-2xl border-t border-[color:var(--border-subtle)] bg-[color:var(--surface-panel)] p-0 text-inherit outline-none backdrop:bg-[color:var(--overlay)] open:flex md:top-14 md:right-0 md:left-auto md:h-auto md:w-[26rem] md:rounded-none md:border-t-0 md:border-l"
      onCancel={event => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onDismiss()
      }}
      onClose={event => {
        // The browser closed it by itself (a second Escape it does not let a page prevent).
        if (event.target === event.currentTarget && isOpen && !event.currentTarget.open) onDismiss()
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && wide) onDismiss()
      }}
      onClick={event => {
        if (event.target === event.currentTarget && !wide) onDismiss()
      }}
    >
      {children}
    </dialog>
  )
}
