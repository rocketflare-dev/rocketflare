---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A toast raised while a modal is open now renders inside that modal, so it can be read and dismissed instead of sitting under the backdrop.

- An open `Modal` is a `showModal()` dialog: it sits in the browser's top layer and makes the rest of the page inert. The toast stack at the end of `<body>` was drawn beneath the backdrop and took no click.
- New `packages/kit-ui/src/components/shared/modal-stack.ts`: `Modal` records each dialog it shows (`modalOpened` / `modalClosed`), and `useTopmostModal()` answers the one on top. `ToastContainer` keeps its stack in one host element that moves into the topmost open modal and back to `<body>` when none is open; the toasts are moved, not re-created, and nothing takes focus from the modal.
- Toasts remain for errors only; nothing here adds a toast.

## How to apply

- Take `apps/web/src/ui/components/shared/{modal-stack.ts,Modal.tsx,Toast.tsx}` and the new `packages/kit-ui/tests/ui/toast-over-modal.test.tsx`.
- A copy that worked around this (a toast rendered into the dialog by hand, a raised `z-index`, or a popover) can remove the workaround: a popover only looks above a modal and stays inert.
- A copy's own dialog that does not use `Modal` can call `modalOpened(dialog)` after `showModal()` and `modalClosed(dialog)` when it closes, to have toasts follow it too.

## Conflicts to expect

`Toast.tsx` → `ToastContainer` now returns a portal into its host element → keep the copy's own toast item markup, take the container.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/toast-over-modal.test.tsx` passes.
- In the browser, trigger an error while a modal is open (a failed save in a modal form): the toast shows above the backdrop and its Dismiss button works. This was not checked in a browser when the fix was made.
