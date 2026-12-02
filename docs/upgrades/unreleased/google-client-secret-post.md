---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Google sign-in sends the client id and secret in the body of the code exchange, because Google's token endpoint answers `invalid_client` to the form-encoded HTTP Basic credentials sent before.

- `providers/google.ts` authenticates with `ClientSecretPost` in place of `ClientSecretBasic`. Microsoft and the generic OIDC issuer keep HTTP Basic.
- `tests/api/auth-oauth.test.ts` asserts each provider's method separately: Microsoft Basic with no secret in the body, Google no `Authorization` header and both values in the body.
- `docs/CONCEPTS.md` §2 records the method per provider, and the untested issuers under Known gaps.

## How to apply

- Take the kit's `apps/web/src/api/auth/providers/google.ts`: `ClientSecretPost` replaces `ClientSecretBasic` in the import and in `googleProvider.client`.
- Take the kit's two code-exchange cases in `apps/web/tests/api/auth-oauth.test.ts`, which replace the single `it.each` case over both providers.
- Where `.rocketflare.json` `localEdits` holds an entry for `apps/web/src/api/auth/providers/google.ts` that replaced `ClientSecretBasic` with `ClientSecretPost`, delete that entry.
- Where sign-in through Microsoft or `OIDC_ISSUER` answers `invalid_client` at the code exchange, suspect the same cause: both still send form-encoded HTTP Basic, untested against real endpoints (`docs/CONCEPTS.md` §2, Known gaps).
- Nothing to configure: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are read as before.

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/tests/api/auth-oauth.test.ts` passes.
- With `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` set, "Continue with Google" signs a person in.
- `pnpm gate` passes.
