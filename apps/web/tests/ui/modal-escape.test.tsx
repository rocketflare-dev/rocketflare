/**
 * Escape (the dialog's `cancel` event) and a native close (the backdrop's `method="dialog"` form)
 * close the modal they happen to, and only that one. The browser fires both events at the topmost
 * dialog alone and neither bubbles; React, though, dispatches its `onCancel` / `onClose` up the
 * component tree, so a modal opened from inside another one handed both of them the event and
 * closed the pair. jsdom is not a browser: the events are fired at the inner dialog by hand, as the
 * browser would fire them, and React's dispatch is the real one.
 */
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmModal } from '../../../../packages/kit-ui/src/components/shared/ConfirmModal'
import { Modal } from '../../../../packages/kit-ui/src/components/shared/Modal'

function nested() {
  const outerClose = vi.fn()
  const innerClose = vi.fn()
  const view = render(
    <Modal open onClose={outerClose} title="Outer">
      <p>Outer body</p>
      <Modal open onClose={innerClose} title="Inner">
        <p>Inner body</p>
      </Modal>
    </Modal>
  )
  const [outer, inner] = Array.from(view.container.ownerDocument.querySelectorAll('dialog'))
  return {
    outer: outer as HTMLDialogElement,
    inner: inner as HTMLDialogElement,
    outerClose,
    innerClose,
  }
}

describe('Escape while a confirmation is busy', () => {
  it('does not cancel while the confirm action is in flight, and does once it is done', () => {
    const onCancel = vi.fn()
    const props = {
      isOpen: true,
      title: 'Delete it?',
      message: 'This cannot be undone.',
      onCancel,
      onConfirm: () => {},
    }
    const view = render(<ConfirmModal {...props} isLoading />)
    const dialog = view.container.ownerDocument.querySelector('dialog') as HTMLDialogElement
    const escapeKey = new Event('cancel', { cancelable: true })
    fireEvent(dialog, escapeKey)
    expect(onCancel).not.toHaveBeenCalled()
    // The dialog stays open: the browser's own close is prevented too.
    expect(escapeKey.defaultPrevented).toBe(true)
    // Nor can the backdrop close it.
    expect(dialog.querySelector('.modal-backdrop')).toBeNull()

    view.rerender(<ConfirmModal {...props} isLoading={false} />)
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('Escape in a modal opened from another modal', () => {
  it('closes the inner modal only', () => {
    const { inner, outerClose, innerClose } = nested()
    fireEvent(inner, new Event('cancel', { cancelable: true }))
    expect(innerClose).toHaveBeenCalledTimes(1)
    expect(outerClose).not.toHaveBeenCalled()
  })

  it('a native close of the inner modal leaves the outer open', () => {
    const { inner, outerClose, innerClose } = nested()
    fireEvent(inner, new Event('close'))
    expect(innerClose).toHaveBeenCalledTimes(1)
    expect(outerClose).not.toHaveBeenCalled()
  })

  it('Escape on the outer modal still closes it', () => {
    const { outer, outerClose, innerClose } = nested()
    fireEvent(outer, new Event('cancel', { cancelable: true }))
    expect(outerClose).toHaveBeenCalledTimes(1)
    expect(innerClose).not.toHaveBeenCalled()
  })
})
