/**
 * `Modal`'s ways out are REQUESTS (X7): Escape, the backdrop and × call `onClose`, and the dialog
 * stays up until the caller sets `open` false — so a caller with a draft can ask first. Pinned:
 *
 * - the backdrop's `<form method="dialog">` no longer closes the dialog natively;
 * - a cancelable `cancel` (Escape) is prevented and reported; one Chrome will not let us prevent
 *   (its close-watcher rule, after repeated Escapes with no interaction) is left to the `close`
 *   that follows;
 * - a dialog the browser closed while the caller still holds it open is shown again, and a modal
 *   the caller stacks in reply is on top (the toast stack follows the topmost — X17).
 *
 * `initialFocus` names the field focus starts on (L4): on every opening, never on a re-show — the
 * reader keeps their place. `description` is a line under the title that describes the dialog
 * (`aria-describedby`), outside the body (X3); the title names it (`aria-labelledby`).
 *
 * jsdom has no `showModal()`: `Modal` falls back to the `open` attribute, and a native close is
 * simulated as the browser does it — the attribute goes, then `close` fires.
 */

import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Modal } from '../../src/components/shared/Modal'
import { useTopmostModal } from '../../src/components/shared/modal-stack'

function closeNatively(dialog: HTMLDialogElement) {
  act(() => {
    dialog.removeAttribute('open')
    dialog.dispatchEvent(new Event('close'))
  })
}

function dialogTitled(title: string): HTMLDialogElement {
  const dialog = screen.getByRole('heading', { name: title, hidden: true }).closest('dialog')
  if (!dialog) throw new Error(`no dialog titled ${title}`)
  return dialog
}

describe('Modal — closing is the caller’s decision (X7)', () => {
  it('the backdrop asks, and the dialog stays open until the caller closes it', () => {
    const onClose = vi.fn()
    render(
      <Modal open onClose={onClose} title="Draft">
        <p>body</p>
      </Modal>
    )
    const dialog = dialogTitled('Draft')
    const backdrop = dialog.querySelector('form.modal-backdrop button') as HTMLButtonElement

    fireEvent.click(backdrop)

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(dialog).toHaveAttribute('open')
  })

  it('prevents a cancelable Escape and reports it; leaves a forced one to the close that follows', () => {
    const onClose = vi.fn()
    render(
      <Modal open onClose={onClose} title="Draft">
        <p>body</p>
      </Modal>
    )
    const dialog = dialogTitled('Draft')

    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(dialog, cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)

    // Chrome's close-watcher rule: not cancelable, the dialog closes regardless
    fireEvent(dialog, new Event('cancel', { cancelable: false }))
    expect(onClose).toHaveBeenCalledTimes(1)
    closeNatively(dialog)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('shows a dialog again when the browser closed it under a caller that keeps it open, and a modal stacked in reply is on top', () => {
    function Top() {
      return (
        <output aria-label="topmost">{useTopmostModal()?.querySelector('h3')?.textContent}</output>
      )
    }
    function Guarded() {
      const [asking, setAsking] = useState(false)
      return (
        <>
          <Modal open onClose={() => setAsking(true)} title="Draft">
            <textarea aria-label="Transcript" defaultValue="kept" />
          </Modal>
          <Modal open={asking} onClose={() => setAsking(false)} title="Discard?">
            <p>sure?</p>
          </Modal>
          <Top />
        </>
      )
    }
    render(<Guarded />)
    const draft = dialogTitled('Draft')

    closeNatively(draft)

    expect(draft).toHaveAttribute('open')
    expect(dialogTitled('Discard?')).toHaveAttribute('open')
    expect(screen.getByLabelText('topmost')).toHaveTextContent('Discard?')
    expect(screen.getByLabelText('Transcript')).toHaveValue('kept')
  })

  it('stays closed after a native close when the caller closes it', () => {
    function Plain() {
      const [open, setOpen] = useState(true)
      return (
        <Modal open={open} onClose={() => setOpen(false)} title="Plain">
          <p>body</p>
        </Modal>
      )
    }
    render(<Plain />)
    const dialog = dialogTitled('Plain')

    closeNatively(dialog)

    expect(dialog).not.toHaveAttribute('open')
  })
})

describe('Modal — focus starts on the caller’s field (L4)', () => {
  it('on every opening, focus is on the field the caller names — not on ×', () => {
    function Form() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            New
          </button>
          <Modal open={open} onClose={() => setOpen(false)} title="Form" initialFocus="form-name">
            <input id="form-name" aria-label="Name" />
          </Modal>
        </>
      )
    }
    render(<Form />)
    const dialog = dialogTitled('Form')
    const close = dialog.querySelector('.modal-box button[aria-label="Close"]') as HTMLElement

    for (const _opening of [1, 2]) {
      fireEvent.click(screen.getByRole('button', { name: 'New' }))
      expect(dialog).toHaveAttribute('open')
      expect(screen.getByLabelText('Name')).toHaveFocus()
      fireEvent.click(close)
      expect(dialog).not.toHaveAttribute('open')
    }
  })

  it('a re-show after a forced close leaves focus where the reader had it', () => {
    render(
      <Modal open onClose={() => {}} title="Draft" initialFocus="draft-title">
        <input id="draft-title" aria-label="Title" />
        <textarea aria-label="Transcript" />
      </Modal>
    )
    const dialog = dialogTitled('Draft')
    expect(screen.getByLabelText('Title')).toHaveFocus()

    act(() => screen.getByLabelText('Transcript').focus())
    closeNatively(dialog)

    expect(dialog).toHaveAttribute('open')
    expect(screen.getByLabelText('Transcript')).toHaveFocus()
  })
})

describe('Modal — a description under the title (X3)', () => {
  it('describes the dialog, above the body and outside it', () => {
    render(
      <Modal open onClose={() => {}} title="Edit" description="Fields with a lock are elsewhere.">
        <form aria-label="Edit form">
          <input aria-label="Name" />
        </form>
      </Modal>
    )
    const dialog = dialogTitled('Edit')
    expect(dialog).toHaveAccessibleName('Edit')
    expect(dialog).toHaveAccessibleDescription('Fields with a lock are elsewhere.')
    expect(screen.getByRole('form', { name: 'Edit form' })).not.toHaveTextContent(/elsewhere/)
  })

  it('without one, the dialog has no description', () => {
    render(
      <Modal open onClose={() => {}} title="Plain">
        <p>Body</p>
      </Modal>
    )
    expect(dialogTitled('Plain')).not.toHaveAttribute('aria-describedby')
  })

  it('the title names the dialog; with no title it has no name to point at', () => {
    const { unmount } = render(
      <Modal open onClose={() => {}} title="Add contact">
        <p>Body</p>
      </Modal>
    )
    expect(screen.getByRole('dialog', { name: 'Add contact', hidden: true })).toBeInTheDocument()
    unmount()
    render(
      <Modal open onClose={() => {}}>
        <p>Untitled</p>
      </Modal>
    )
    expect(screen.getByText('Untitled').closest('dialog')).not.toHaveAttribute('aria-labelledby')
  })
})
