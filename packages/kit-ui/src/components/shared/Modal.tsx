import { XMarkIcon } from '@heroicons/react/24/outline'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { modalClosed, modalOpened } from './modal-stack'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  /**
   * One line under the title, above the scrolling body: what the dialog is about (the dialog's
   * `aria-describedby`). An explanation that belongs to the whole form goes here, not in it.
   */
  description?: ReactNode
  children: ReactNode
  /** Footer buttons */
  actions?: ReactNode
  /** Show the top-right close button (default true) */
  closeButton?: boolean
  /** Extra classes on `.modal-box` (e.g. `max-w-2xl`) */
  className?: string
  /**
   * When false (work in flight), Escape, the backdrop and the close button do nothing: only the
   * modal's own actions close it. Default true.
   */
  dismissable?: boolean
  /**
   * The id of the control focus starts on when the modal opens (a form's first field still to
   * fill). On opening only: never on a re-show after a forced close, where the reader keeps their
   * place. Without it, a child's `autoFocus` wins, else `showModal()`'s pick: the × button.
   */
  initialFocus?: string
  /**
   * Where the box sits: `center` (the default), or `end`, a full-height side panel against the
   * inline end edge, for a detail opened from a row and read beside the page. The same dialog
   * either way: focus trap, Escape, backdrop, toasts.
   */
  placement?: 'center' | 'end'
}

/**
 * The descendant a child asked to focus. React 19 renders `autoFocus` as no attribute at all: it
 * calls `focus()` on the element as it mounts, which does nothing inside a closed dialog, and then
 * `showModal()` focuses the first focusable element (the close button). So after opening, the
 * element with an `autofocus` attribute, or the first whose React props say `autoFocus`, wins.
 */
function autoFocusTarget(dialog: HTMLDialogElement): HTMLElement | null {
  const marked = dialog.querySelector<HTMLElement>('[autofocus]')
  if (marked) return marked
  for (const el of dialog.querySelectorAll<HTMLElement>('input, textarea, select, button')) {
    const key = Object.keys(el).find(k => k.startsWith('__reactProps$'))
    if (key && (el as unknown as Record<string, { autoFocus?: boolean }>)[key]?.autoFocus) return el
  }
  return null
}

/**
 * `<dialog>`-based modal: native focus trap, Escape and backdrop close, `aria-modal` for free.
 * Controlled — the caller owns `open`, and every way out (Escape, the backdrop, ×) is a REQUEST:
 * it calls `onClose` and the dialog stays up until the caller sets `open` false, so a caller with
 * something to lose can ask first. The title names the dialog (`aria-labelledby`) and
 * `description` describes it (`aria-describedby`). Falls back to the `open` attribute where
 * `showModal()` is unavailable (older jsdom).
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  closeButton = true,
  className = '',
  dismissable = true,
  initialFocus,
  placement = 'center',
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  // Counts the times the browser closed the dialog while the caller still held it open: the
  // effect below runs again on it and shows it again (see the dialog's `onClose`).
  const [closedUnderUs, setClosedUnderUs] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `closedUnderUs` is the re-show trigger
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      modalOpened(dialog)
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      modalClosed(dialog)
    }
  }, [open, closedUnderUs])

  // Focus starts on the caller's field, else a child's `autoFocus`, once the dialog is shown
  // (above): on opening only, not on a re-show after a forced close.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening only, as said above
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const target = initialFocus ? document.getElementById(initialFocus) : autoFocusTarget(dialog)
    target?.focus()
  }, [open])

  // Unmounted while open: it leaves the top layer with its element.
  useEffect(() => {
    const dialog = ref.current
    return () => {
      if (dialog) modalClosed(dialog)
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className={placement === 'end' ? 'modal modal-end' : 'modal'}
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={description ? descriptionId : undefined}
      // The browser fires `cancel` (Escape) and `close` at one dialog and neither bubbles, but React
      // dispatches both up the component tree: a modal opened inside this one would close it too.
      // So each handler answers its own dialog's events only.
      onCancel={e => {
        if (e.target !== e.currentTarget) return
        // Escape: keep React in charge of `open`. Chrome stops honouring that once a page has
        // prevented cancels with no click or keystroke in between (its close-watcher rule: keep
        // pressing Escape and the dialog closes regardless). Such a cancel is not cancelable; the
        // `close` that follows is where the caller hears of it.
        if (!e.cancelable) return
        e.preventDefault()
        if (dismissable) onClose()
      }}
      onClose={e => {
        if (e.target !== e.currentTarget) return
        // Closed by the browser: it has left the top layer already. While the caller still holds
        // it open, show it again on the next render unless the caller closes it now (a
        // confirm-before-close caller keeps its draft on screen); a modal it stacks in reply is
        // shown after this one, and stays on top.
        modalClosed(e.currentTarget)
        if (open) setClosedUnderUs(n => n + 1)
        if (dismissable) onClose()
      }}
    >
      {/* Column layout with a bounded height: the BODY scrolls, the title and actions stay put —
          otherwise a long run timeline or a big output grows the box past the viewport. */}
      <div
        className={`modal-box popover-surface p-0 flex flex-col ${
          placement === 'end' ? 'h-full max-h-none w-full max-w-xl rounded-none' : 'max-h-[85vh]'
        } ${className}`}
      >
        {(title || description || closeButton) && (
          <div className="flex items-start justify-between gap-4 px-5 pt-5 shrink-0">
            {(title || description) && (
              <div className="min-w-0">
                {title && (
                  <h3 id={titleId} className="text-base font-semibold leading-6">
                    {title}
                  </h3>
                )}
                {description && (
                  <p id={descriptionId} className="text-sm text-secondary mt-0.5">
                    {description}
                  </p>
                )}
              </div>
            )}
            {closeButton && (
              <button
                type="button"
                className="btn btn-ghost btn-xs btn-circle -mr-1 -mt-1"
                onClick={onClose}
                disabled={!dismissable}
                aria-label="Close"
              >
                <XMarkIcon className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
        <div className="px-5 py-4 text-sm text-secondary overflow-y-auto min-h-0 flex-1">
          {children}
        </div>
        {actions && <div className="modal-action mt-0 px-5 pb-5 gap-2 shrink-0">{actions}</div>}
      </div>
      {/* Backdrop click asks to close, like Escape: DaisyUI's `<form method="dialog">`, with the
          native close it would make prevented so the caller decides */}
      {dismissable && (
        <form
          method="dialog"
          className="modal-backdrop"
          onSubmit={e => {
            e.preventDefault()
            onClose()
          }}
        >
          <button type="submit" aria-label="Close" tabIndex={-1} />
        </form>
      )}
    </dialog>
  )
}
