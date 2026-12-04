---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`Modal` now gives focus to a child's `autoFocus` field when it opens, instead of leaving it on the close button.

- React 19 renders `autoFocus` as no attribute: it calls `focus()` as the element mounts, which a browser ignores inside a closed `<dialog>`. `showModal()` then focused the first focusable element, the close button.
- After `showModal()`, `Modal` focuses the first descendant with an `autofocus` attribute, or else the first input, textarea, select or button whose React props carry `autoFocus`. This holds whether the modal mounts open or opens later.
- A modal with no such child keeps the browser's choice.

## How to apply

- Take `packages/kit-ui/src/components/shared/Modal.tsx` and the new `packages/kit-ui/tests/ui/modal-autofocus.test.tsx`.
- A copy that worked around this with a deferred `setTimeout(() => ref.current?.focus())` in a modal's child can drop the workaround and use `autoFocus`.

## Conflicts to expect

A copy that edited `Modal.tsx` sees a conflict in its open effect: keep the line `autoFocusTarget(dialog)?.focus()` right after the open branch, and the `autoFocusTarget` function above the component.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/modal-autofocus.test.tsx` passes.
- In the browser, open a modal whose field has `autoFocus`: the caret is in the field.
