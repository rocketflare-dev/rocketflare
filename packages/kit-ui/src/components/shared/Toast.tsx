/**
 * Toasts: a zustand queue exposed as `showToast()` so non-React code (api-client) can fire
 * one, and a `ToastContainer` mounted once in App.tsx, inside the router (a link action is a `Link`).
 */

import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import { isSameOriginPath } from '@rocketflare/kit-contracts/identity/auth'
import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { create } from 'zustand'
import { useTopmostModal } from './modal-stack'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

/**
 * What a toast carries: a link to an in-app path ("Acme added · Open", a router `Link`), or a
 * button that runs `onClick` ("Finding rejected · Undo"). Either one dismisses the toast. A `to`
 * that is not an in-app path (`/…`; never `//…`, a URL, a scheme, or a backslash or control
 * character: `isSameOriginPath`) renders no link, and the toast shows without its action.
 */
export type ToastAction = { label: string; to: string } | { label: string; onClick: () => void }

/** `showToast`'s third argument, when it is more than a duration. */
export interface ToastOptions {
  /** ms until it dismisses itself (default 5000); 0 keeps it until dismissed */
  duration?: number
  action?: ToastAction
}

export interface Toast {
  id: string
  message: string
  type: ToastType
  duration?: number
  action?: ToastAction
}

interface ToastStore {
  toasts: Toast[]
  /** `options` may be a bare duration — the original signature */
  addToast: (message: string, type: ToastType, options?: number | ToastOptions) => void
  removeToast: (id: string) => void
}

export const useToastStore = create<ToastStore>(set => ({
  toasts: [],
  addToast: (message, type, options) => {
    const { duration = 5000, action } =
      typeof options === 'number' ? { duration: options } : (options ?? {})
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    set(state => ({ toasts: [...state.toasts, { id, message, type, duration, action }] }))
  },
  removeToast: id => {
    set(state => ({ toasts: state.toasts.filter(t => t.id !== id) }))
  },
}))

/**
 * Show a toast from anywhere, inside or outside React — optionally carrying an action.
 *
 * The third argument is a duration in ms, or `{ duration?, action? }`:
 * `showToast('Acme added', 'success', { action: { label: 'Open', to: '/companies/…' } })`, or
 * `{ action: { label: 'Undo', onClick: () => restore(id) } }` for a button.
 */
export function showToast(message: string, type: ToastType, options?: number | ToastOptions): void {
  useToastStore.getState().addToast(message, type, options)
}

const iconMap: Record<ToastType, typeof CheckCircleIcon> = {
  success: CheckCircleIcon,
  error: ExclamationCircleIcon,
  warning: ExclamationTriangleIcon,
  info: InformationCircleIcon,
}

// Built from a prop → safelisted via `@source inline` in styles/kit.css
const alertClassMap: Record<ToastType, string> = {
  success: 'alert-success',
  error: 'alert-error',
  warning: 'alert-warning',
  info: 'alert-info',
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  const Icon = iconMap[toast.type]
  // A link goes only to an in-app path (`/…`, never `//…`, a URL or a scheme): a toast's `to` may
  // be built from a server's answer, and it must not send the reader off the site. Anything else
  // drops the action; the message still shows.
  const action =
    toast.action && 'to' in toast.action && !isSameOriginPath(toast.action.to)
      ? undefined
      : toast.action

  // `onDismiss` is the store's own (stable) action: a fresh closure here would restart every
  // toast's timer whenever the stack re-renders — a new toast arriving, a modal opening.
  useEffect(() => {
    if (toast.duration && toast.duration > 0) {
      const timer = setTimeout(() => onDismiss(toast.id), toast.duration)
      return () => clearTimeout(timer)
    }
  }, [toast.id, toast.duration, onDismiss])

  return (
    <div className={`alert ${alertClassMap[toast.type]} toast-in`} role="alert">
      <Icon className="h-5 w-5 shrink-0" />
      <span className="text-sm">{toast.message}</span>
      {/* Following the link, or doing the thing, is what the toast was for — it goes with it */}
      {action &&
        ('to' in action ? (
          <Link
            to={action.to}
            className="link text-sm font-medium"
            onClick={() => onDismiss(toast.id)}
          >
            {action.label}
          </Link>
        ) : (
          <button
            type="button"
            className="link text-sm font-medium"
            onClick={() => {
              onDismiss(toast.id)
              action.onClick()
            }}
          >
            {action.label}
          </button>
        ))}
      <button
        type="button"
        className="btn btn-ghost btn-xs"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss"
      >
        <XMarkIcon className="h-4 w-4" />
      </button>
    </div>
  )
}

/**
 * Bottom-right stack. Mount once, inside the router.
 *
 * An open `Modal` is a `showModal()` dialog in the browser's top layer, and everything outside it
 * is inert: a stack at the end of `<body>` would sit under the backdrop and take no click. So the
 * stack lives in one host element that moves INTO the topmost open modal (`useTopmostModal`) and
 * back to `<body>` when none is open — moved, never remounted, so a toast is not re-created. Nothing
 * takes focus: the modal keeps it, and its tab order now reaches the toast.
 */
export function ToastContainer() {
  const { toasts, removeToast } = useToastStore()
  const modal = useTopmostModal()
  const [host] = useState(() => {
    const element = document.createElement('div')
    // Inside the dialog's grid it must claim no cell, or the modal box moves off-centre.
    element.style.display = 'contents'
    return element
  })

  useLayoutEffect(() => {
    ;(modal ?? document.body).appendChild(host)
  }, [host, modal])
  useLayoutEffect(
    () => () => {
      host.remove()
    },
    [host]
  )

  return createPortal(
    toasts.length === 0 ? null : (
      <div className="toast toast-end toast-bottom z-50">
        {toasts.map(toast => (
          <ToastItem key={toast.id} toast={toast} onDismiss={removeToast} />
        ))}
      </div>
    ),
    host
  )
}
