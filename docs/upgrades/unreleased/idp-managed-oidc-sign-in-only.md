---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Under `OIDC_MANAGED_TENANCY`, a person holding an `idp` membership or the issuer's global admin signs in through OIDC only, so every sign-in of theirs reconciles those rights from fresh claims.

- A magic-link request for them mints nothing and sends nothing (the same 202); a link minted earlier is refused at verify (`/login?error=oidc_only`).
- Google and Microsoft callbacks redirect them to `/login?error=oidc_only` before anything is written; dev login answers 403 `oidc_only`.
- A person with only app-made memberships, and every deployment without managed tenancy, signs in as before.
- New kit-internal helpers in `packages/kit-core/src/identity/idp/internal/idp-tenancy.ts`: `holdsIdpRights` and `refusesNonOidcSignIn`.

## How to apply

- Take `packages/kit-core` (the package carries the change).
- If the app has its own sign-in path that calls `establishSession` (a plugin's or the app's), and the deployment runs `OIDC_MANAGED_TENANCY`, decide whether it should refuse a person holding issuer-granted rights the same way.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-core pnpm test api packages/kit-core/tests/api/security/idp-managed-oidc-sign-in-only.test.ts` passes.
- `pnpm gate` passes.
