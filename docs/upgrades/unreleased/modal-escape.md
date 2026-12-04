---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Escape or a backdrop click in a modal opened from inside another modal now closes only that modal, and a `ConfirmModal` whose action is in flight can no longer be dismissed.

- The browser fires `cancel` (Escape) and `close` at one dialog and neither bubbles, but React dispatches `onCancel` / `onClose` up the component tree. A `Modal` rendered inside another `Modal` therefore handed both the event, and Escape closed the pair. Each `Modal` now answers its own dialog's events only.
- New `Modal` prop `dismissable` (default `true`). When `false`, Escape does nothing, the backdrop does not close the modal and the close button is disabled; only the modal's own actions close it. `ConfirmModal` passes `dismissable={!isLoading}`, matching its Cancel button, which was already disabled while loading.
- Behaviour an app could notice: an outer modal that relied on closing together with an inner one now stays open.

## How to apply

- Take `packages/kit-ui/src/components/shared/Modal.tsx`, `packages/kit-ui/src/components/shared/ConfirmModal.tsx` and the new `packages/kit-ui/tests/ui/modal-escape.test.tsx`.
- A copy that guarded against the double close (an `onClose` that checked which modal was topmost, or a `stopPropagation` on the inner modal) can remove the guard. One that ignored `onCancel` while busy can pass `dismissable={false}` instead.

## Conflicts to expect

`Modal.tsx` → the `<dialog>`'s `onCancel` / `onClose` gain a target check and the backdrop form renders only when `dismissable` → keep the copy's other changes, take the handlers.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/modal-escape.test.tsx` passes.
- In the browser, open a confirmation from inside a modal and press Escape: only the confirmation closes.
