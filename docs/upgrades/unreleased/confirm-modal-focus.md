---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`ConfirmModal` now always opens with focus on its Cancel button, even when the message holds a link or a control that the browser would otherwise focus first.

- Before, the initial focus was the browser's choice: the first focusable element in the dialog. For a plain message that is Cancel; a message with a link or an inline control took focus instead. Focus never landed on the confirm button, because Cancel comes before it.
- Cancel now carries `autoFocus`, which `Modal` hands focus to after `showModal()`, so the two components agree and Enter never confirms by accident.

## How to apply

- Take `packages/kit-ui/src/components/shared/ConfirmModal.tsx` and the new `packages/kit-ui/tests/ui/confirm-modal-focus.test.tsx`.
- A copy that focused Cancel itself (a ref and an effect in `ConfirmModal`) can remove that code.

## Conflicts to expect

`ConfirmModal.tsx` → the Cancel button gains `autoFocus` → keep the copy's own markup around it.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/confirm-modal-focus.test.tsx` passes.
