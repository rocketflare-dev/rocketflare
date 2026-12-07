---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Only a signed-in session creates an API key: `POST /api/keys` made with an API key answers 403 `insufficient_scope` and stores nothing.

- `createApiKeyAs` (`packages/kit-core/src/identity/api-keys/api-key-admin.ts`) asserts `assertAccountSession` after `manage ApiKey`, so a key cannot mint a key with scopes or an expiry of its own choosing. `ApiKeyCreateDeps['auth']` now carries `session`.
- `createApiKeyRoute` (`@rocketflare/kit-contracts/routes/keys`) declares that 403, and the `route:keys` conformance suite creates its keys from the owner's session.
- Listing and revoking keys with a key are unchanged.

## How to apply

- Take `packages/kit-core` (the package carries the change).
- A script or integration that creates keys with an API key creates them from a signed-in session instead (Settings → API keys, or `POST /api/keys` with a session cookie).
- Code that calls `createApiKeyAs` itself passes the request's `auth` whole (it needs `auth.session`).

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-core pnpm test api packages/kit-core/tests/api/security/api-key-creation-needs-session.test.ts` passes.
- `pnpm gate` passes.
