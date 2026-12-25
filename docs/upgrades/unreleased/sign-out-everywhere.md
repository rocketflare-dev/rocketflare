---
breaking: false
migrations: []
areas: [auth, api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./identity/sessions/session-actions#signOut
    change: compatible
  - row: kit-ui/./hooks/useAuth#AuthContextValue
    change: compatible
---

## What changed

"Your account" has a "Sign out everywhere" button, which ends every session the person has, in every browser and native app.

- `POST /auth/logout/everywhere` ends the caller's own sessions only, this one included. API keys and connected AI clients keep
  working.
- `useAuth()` has `logoutEverywhere()`, which rejects and stays signed in when the server did not do it.

## How to apply

- Add the `/logout/everywhere` route to `apps/web/src/api/routes/auth/session.ts`, as the kit's file has it, if the app rewrote that
  file. <!-- applies: edited apps/web/src/api/routes/auth/session.ts; done: apps/web/src/api/routes/auth/session.ts signOutOfEverySession -->
- Add the `SignOutEverywhere` panel to `apps/web/src/ui/pages/Profile.tsx`, as the kit's page has it, if the app has its own account
  page. <!-- applies: edited apps/web/src/ui/pages/Profile.tsx; done: apps/web/src/ui/pages/Profile.tsx useSignOutEverywhere -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
