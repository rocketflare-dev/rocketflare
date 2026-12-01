import { XMarkIcon } from '@heroicons/react/24/outline'
import { type ReactNode, useEffect, useRef } from 'react'
import { modalClosed, modalOpened } from './modal-stack'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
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
 * Controlled — the caller owns `open`. Falls back to the `open` attribute where `showModal()`
 * is unavailable (older jsdom).
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  actions,
  closeButton = true,
  className = '',
  dismissable = true,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      modalOpened(dialog)
      autoFocusTarget(dialog)?.focus()
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      modalClosed(dialog)
    }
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
      className="modal"
      // The browser fires `cancel` (Escape) and `close` at one dialog and neither bubbles, but React
      // dispatches both up the component tree: a modal opened inside this one would close it too.
      // So each handler answers its own dialog's events only.
      onCancel={e => {
        if (e.target !== e.currentTarget) return
        // Escape: keep React in charge of `open`
        e.preventDefault()
        if (dismissable) onClose()
      }}
      onClose={e => {
        if (e.target !== e.currentTarget) return
        // Closed by the browser (the backdrop's form): it has left the top layer already.
        modalClosed(e.currentTarget)
        onClose()
      }}
    >
      {/* Column layout with a bounded height: the BODY scrolls, the title and actions stay put —
          otherwise a long run timeline or a big output grows the box past the viewport. */}
      <div className={`modal-box popover-surface p-0 flex flex-col max-h-[85vh] ${className}`}>
        {(title || closeButton) && (
          <div className="flex items-start justify-between gap-4 px-5 pt-5 shrink-0">
            {title && <h3 className="text-base font-semibold leading-6">{title}</h3>}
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
      {/* Backdrop click closes: a native <form method="dialog"> submit fires `close` */}
      {dismissable && (
        <form method="dialog" className="modal-backdrop">
          <button type="submit" aria-label="Close" tabIndex={-1} />
        </form>
      )}
    </dialog>
  )
}
