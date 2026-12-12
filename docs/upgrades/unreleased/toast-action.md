---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shared#showToast
    change: compatible
  - row: kit-ui/./components/shared#useToastStore
    change: compatible
  - row: kit-ui/./components/shared#Toast
    change: compatible
---

## What changed

A toast can carry one action: `showToast(message, type, { duration?, action? })`.

- kit-ui `components/shared/Toast.tsx`:
  - `ToastAction` is `{ label, to }`, a router `Link` to an in-app path, or `{ label, onClick }`, a button. Following it dismisses the toast.
  - `ToastOptions` is `{ duration?, action? }`. The third argument may still be a bare duration in ms.
- A toast's timer is no longer restarted when the stack re-renders (a new toast arriving, a modal opening). The store's stable `removeToast` is passed down instead of a fresh closure.
- `ToastContainer` must be mounted inside the router; the kit's `App.tsx` already does.
- `ToastAction` and `ToastOptions` are exported from `components/shared` and `@rocketflare/kit-sdk/ui-kit`.
- Docs: `.claude/rules/kit/ui.md` (toasts are for errors, except one that carries something to do).

## How to apply

- Nothing for existing calls.
- An app that mounts `ToastContainer` outside its router moves it inside.
- An app that already made this edit: take the kit's files at the upgrade. They are the same text.

## Conflicts to expect

None for an app that made the same edit.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/toast.test.tsx` passes.
- `pnpm gate` passes.
