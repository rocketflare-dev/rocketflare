/**
 * An error toast raised while a modal is open must be clickable. An open `Modal` is a
 * `showModal()` dialog: it sits in the browser's top layer and makes the rest of the page inert,
 * so a toast stack at the end of `<body>` sits under its backdrop and takes no click. The stack
 * therefore lives inside the topmost open modal while one is open, and back in `<body>` after.
 *
 * jsdom has no top layer and no inertness: these tests check the mechanism (where the stack is in
 * the DOM), not that a browser lets the click through — that was not verified in a browser here.
 */
import { act, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Modal } from '../../../../packages/kit-ui/src/components/shared/Modal'
import { showToast, ToastContainer } from '../../../../packages/kit-ui/src/components/shared/Toast'

function Page({ outer = true, inner = false }: { outer?: boolean; inner?: boolean }) {
  return (
    <>
      <Modal open={outer} onClose={() => {}} title="Edit">
        <p>Outer</p>
        <Modal open={inner} onClose={() => {}} title="Confirm">
          <p>Inner</p>
        </Modal>
      </Modal>
      <ToastContainer />
    </>
  )
}

const dialogs = () => Array.from(document.querySelectorAll('dialog'))

describe('a toast while a modal is open', () => {
  it('renders inside the open modal, where it can be clicked', () => {
    render(<Page />)
    act(() => showToast('Could not save', 'error', 0))
    const [outer] = dialogs()
    expect(outer?.contains(screen.getByRole('alert'))).toBe(true)
  })

  it('follows the topmost modal, and returns to the page when none is open', () => {
    // The inner modal opens after the outer one, so it is the one on top.
    const view = render(<Page />)
    view.rerender(<Page inner />)
    act(() => showToast('Could not save', 'error', 0))
    const [, inner] = dialogs()
    expect(inner?.contains(screen.getByRole('alert'))).toBe(true)

    view.rerender(<Page outer={false} inner={false} />)
    const alert = screen.getByRole('alert')
    expect(dialogs().some(d => d.contains(alert))).toBe(false)
    expect(document.body.contains(alert)).toBe(true)
  })

  it('keeps the same toast element when it moves', () => {
    function Toggle() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(o => !o)}>
            toggle
          </button>
          <Modal open={open} onClose={() => setOpen(false)} title="Edit">
            <p>Body</p>
          </Modal>
          <ToastContainer />
        </>
      )
    }
    render(<Toggle />)
    act(() => showToast('Could not save', 'error', 0))
    const before = screen.getByRole('alert')
    act(() => screen.getByRole('button', { name: 'toggle' }).click())
    expect(screen.getByRole('alert')).toBe(before)
  })
})
