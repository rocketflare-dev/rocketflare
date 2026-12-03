/**
 * `Modal` hands focus to a child's `autoFocus`. React 19 renders `autoFocus` as no attribute: it
 * calls `focus()` as the element mounts, which a browser ignores inside a closed `<dialog>`, and
 * `showModal()` then focuses the first focusable element (the close button). jsdom has neither
 * `showModal()` nor that rule, so this file gives the dialog both, as a browser has them.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Modal } from '../../../../packages/kit-ui/src/components/shared/Modal'

const FOCUSABLE =
  'button:not([tabindex="-1"]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
const originalFocus = HTMLElement.prototype.focus
const originalShowModal = HTMLDialogElement.prototype.showModal

beforeEach(() => {
  // A browser cannot focus an element inside a closed dialog (it is not rendered).
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    const dialog = this.closest('dialog')
    if (dialog && !dialog.open) return
    originalFocus.call(this, options)
  }
  // The dialog focusing steps: the `autofocus` attribute, else the first focusable descendant.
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

describe('Modal and a child autoFocus', () => {
  it('focuses the autoFocus field when the modal mounts open', () => {
    render(
      <Modal open onClose={() => {}} title="Name it">
        {/* biome-ignore lint/a11y/noAutofocus: the behaviour under test */}
        <input aria-label="Name" autoFocus />
      </Modal>
    )
    expect(document.activeElement).toBe(screen.getByLabelText('Name'))
  })

  it('focuses the autoFocus field when a mounted modal opens later', () => {
    function Host() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Modal open={open} onClose={() => setOpen(false)} title="Name it">
            <input aria-label="Other" />
            {/* biome-ignore lint/a11y/noAutofocus: the behaviour under test */}
            <input aria-label="Name" autoFocus />
          </Modal>
        </>
      )
    }
    render(<Host />)
    fireEvent.click(screen.getByText('Open'))
    return screen.findByLabelText('Name').then(input => {
      expect(document.activeElement).toBe(input)
    })
  })

  it('leaves the browser default when no child asks for focus', () => {
    render(
      <Modal open onClose={() => {}} title="Name it">
        <input aria-label="Name" />
      </Modal>
    )
    // The header's close button: the backdrop's one is out of the tab order.
    const [close] = screen.getAllByRole('button', { name: 'Close', hidden: true })
    expect(document.activeElement).toBe(close)
  })
})
