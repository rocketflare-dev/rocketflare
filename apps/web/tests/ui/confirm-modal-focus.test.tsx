/**
 * `ConfirmModal` opens with focus on Cancel, the safe answer, so a stray Enter never confirms. The
 * browser's dialog focusing steps already put focus on the first focusable element, which is
 * Cancel for a plain message — but a message holding a link or a control takes it first. Cancel
 * now asks for focus with `autoFocus`, which `Modal` honours after `showModal()`. jsdom has neither
 * `showModal()` nor those steps, so this file gives the dialog both, as a browser has them.
 */
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfirmModal } from '../../../../packages/kit-ui/src/components/shared/ConfirmModal'

const FOCUSABLE =
  'a[href], button:not([disabled]):not([tabindex="-1"]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
const originalFocus = HTMLElement.prototype.focus
const originalShowModal = HTMLDialogElement.prototype.showModal

beforeEach(() => {
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    const dialog = this.closest('dialog')
    if (dialog && !dialog.open) return
    originalFocus.call(this, options)
  }
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
    const target =
      this.querySelector<HTMLElement>('[autofocus]') ?? this.querySelector<HTMLElement>(FOCUSABLE)
    target?.focus()
  }
})

afterEach(() => {
  HTMLElement.prototype.focus = originalFocus
  HTMLDialogElement.prototype.showModal = originalShowModal
})

const props = {
  isOpen: true,
  title: 'Delete the organisation?',
  confirmText: 'Delete',
  confirmButtonClass: 'btn-error' as const,
  onCancel: () => {},
  onConfirm: () => {},
}

describe('ConfirmModal opens on the safe answer', () => {
  it('focuses Cancel for a plain message', () => {
    render(<ConfirmModal {...props} message="Everything in it goes too." />)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
  })

  it('focuses Cancel when the message holds a link', () => {
    render(
      <ConfirmModal
        {...props}
        message={
          <p>
            Read <a href="/docs/deleting">what deleting removes</a> first.
          </p>
        }
      />
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Delete' }))
  })
})
