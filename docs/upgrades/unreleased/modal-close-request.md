---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shared#ModalProps
    change: compatible
---

## What changed

`Modal`'s ways out are requests: Escape, the backdrop and × call `onClose` and the dialog stays up until the caller closes it; it also takes `description`, `initialFocus` and `placement: 'end'`, and its title names it.

- The backdrop's native close is prevented; it calls `onClose`, as Escape does.
- A dialog the browser closes while the caller still holds it open (Chrome's close-watcher rule after repeated Escapes) is shown again; a modal stacked in reply stays on top.
- A non-dismissable modal closed by the browser is re-shown without calling `onClose`.
- `aria-labelledby` points at the title; `description` is a line under it (`aria-describedby`), outside the scrolling body.
- `initialFocus` (an element id) sets where focus starts on each opening, never on a re-show; without it a child's `autoFocus` wins, as before.
- `placement: 'end'` draws the same dialog as a full-height side panel at the inline end.
- Found in an app's replant, where the same edit had been made to the kit file; a second app's replant had added the `aria-labelledby` alone.

## How to apply

- Nothing to do: a caller that sets `open` false in `onClose` behaves as before.
- An app that edited kit-ui's `components/shared/Modal.tsx` to name the dialog by its title, or to make closing a request, takes the kit's file and drops its edit.
- A test that found a dialog through its heading can find it by name: `getByRole('dialog', { name, hidden: true })`.

## Conflicts to expect

- kit-ui `components/shared/Modal.tsx`, where an app carried either edit: take the kit's.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/modal-close-request.test.tsx` passes.
- `pnpm gate` passes.
