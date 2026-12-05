---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`OrgSwitcher` renders nothing until the session has answered, so a single-tenant app no longer flashes "No organisation" in the header while the session loads or while signing out.

- `useAuth().tenancyMode` reads `'multi'` until `/auth/session` answers (and after sign-out), and `OrgSwitcher` trusted it. Found in the field.
- `OrgSwitcher` now waits for `status === 'authenticated'`. `tenancyMode` keeps its type; its doc comment says to read it only once `status` is `'authenticated'`.

## How to apply

- Take `packages/kit-ui` (the sealed package carries the change).
- An app or plugin component that branches on `tenancyMode` and can render before the session loads (outside `ProtectedRoute`) should check `status === 'authenticated'` first.

## Conflicts to expect

None.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/org-switcher.test.tsx` passes.
