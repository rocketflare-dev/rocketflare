/**
 * Toasts: a zustand queue exposed as `showToast()` so non-React code (api-client) can fire
 * one, and a `ToastContainer` mounted once in App.tsx.
 */

import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { useTopmostModal } from './modal-stack'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface Toast {
  id: string
  message: string
  type: ToastType
  duration?: number
}

interface ToastStore {
  toasts: Toast[]
  addToast: (message: string, type: ToastType, duration?: number) => void
  removeToast: (id: string) => void
}

export const useToastStore = create<ToastStore>(set => ({
  toasts: [],
  addToast: (message, type, duration = 5000) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    set(state => ({ toasts: [...state.toasts, { id, message, type, duration }] }))
  },
  removeToast: id => {
    set(state => ({ toasts: state.toasts.filter(t => t.id !== id) }))
  },
}))

/** Show a toast from anywhere, inside or outside React. */
export function showToast(message: string, type: ToastType, duration?: number): void {
  useToastStore.getState().addToast(message, type, duration)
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

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const Icon = iconMap[toast.type]

  useEffect(() => {
    if (toast.duration && toast.duration > 0) {
      const timer = setTimeout(onDismiss, toast.duration)
      return () => clearTimeout(timer)
    }
  }, [toast.duration, onDismiss])

  return (
    <div className={`alert ${alertClassMap[toast.type]} toast-in`} role="alert">
      <Icon className="h-5 w-5 shrink-0" />
      <span className="text-sm">{toast.message}</span>
      <button
        type="button"
        className="btn btn-ghost btn-xs"
        onClick={onDismiss}
        aria-label="Dismiss"
      >
        <XMarkIcon className="h-4 w-4" />
      </button>
    </div>
  )
}

/**
 * Bottom-right stack. Mount once.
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
          <ToastItem key={toast.id} toast={toast} onDismiss={() => removeToast(toast.id)} />
        ))}
      </div>
    ),
    host
  )
}
