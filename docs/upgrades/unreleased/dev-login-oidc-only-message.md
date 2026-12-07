---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Dev quick login refused with 403 `oidc_only` lands on `/login?error=oidc_only`, so the sign-in page says the account signs in through single sign-on, as it does for every other method's `oidc_only`.

- `useSignIn` (`packages/kit-ui/src/hooks/useSignIn.ts`) handles `oidc_only` beside `sso_required`, keeping `returnUrl`.

## How to apply

- Take `packages/kit-ui` (the package carries the change).
- An app whose `Login.tsx` replaced `LOGIN_ERROR_COPY` keeps an `oidc_only` entry.

## Conflicts to expect

None.

## Verify

- `pnpm test ui apps/web/tests/ui/login.test.tsx` passes.
- `pnpm gate` passes.
