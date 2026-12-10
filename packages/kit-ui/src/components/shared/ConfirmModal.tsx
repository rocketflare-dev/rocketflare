import type { ReactNode } from 'react'
import { Modal } from './Modal'

interface ConfirmModalProps {
  isOpen: boolean
  title: string
  message: ReactNode
  confirmText?: string
  cancelText?: string
  /** `btn-primary` (default), `btn-error` for destructive actions, `btn-warning` */
  confirmButtonClass?: 'btn-primary' | 'btn-error' | 'btn-warning'
  isLoading?: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Two-button confirmation on the `<dialog>` Modal. */
export function ConfirmModal({
  isOpen,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  confirmButtonClass = 'btn-primary',
  isLoading = false,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  return (
    <Modal
      open={isOpen}
      onClose={onCancel}
      dismissable={!isLoading}
      title={title}
      closeButton={false}
      actions={
        <>
          {/* Focus opens on the safe answer, never on the one that acts: a stray Enter must not
              confirm. `Modal` hands focus to it after `showModal()`, even when the message holds
              a link or a control that the browser would focus first. */}
          <button
            type="button"
            className="btn btn-sm pointer-coarse:min-h-11"
            onClick={onCancel}
            disabled={isLoading}
            // biome-ignore lint/a11y/noAutofocus: the dialog's initial focus, chosen on purpose
            autoFocus
          >
            {cancelText}
          </button>
          <button
            type="button"
            className={`btn btn-sm pointer-coarse:min-h-11 ${confirmButtonClass}`}
            onClick={onConfirm}
            disabled={isLoading}
          >
            {isLoading ? <span className="loading loading-spinner loading-xs" /> : confirmText}
          </button>
        </>
      }
    >
      {typeof message === 'string' ? <p>{message}</p> : message}
    </Modal>
  )
}
