---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./identity/auth#authMethodsSchema
    change: compatible
  - row: kit-contracts/./routes/session#getAuthMethodsRoute
    change: compatible
  - row: kit-ui/./hooks/useAuthMethods#authMethodsQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useAuthMethods#useAuthMethods
    change: compatible
  - row: kit-ui/./hooks/useSignIn#useSignIn
    change: compatible
---

## What changed

`GET /auth/methods` names `ALLOWED_EMAIL_DOMAINS` as `allowedEmailDomains`, and the login page asks for an address in one, so an app no longer edits kit-contracts' auth schema to say "use your work email".

- `authMethodsSchema.allowedEmailDomains`: present only when `ALLOWED_EMAIL_DOMAINS` is set, the domains as they parse.
- `useSignIn({ allowedEmailDomains })` returns `domainHint` (`Use your @acme.com email address.`) and stops the first magic-link request for an address in another domain with a field error; the same address again is sent.
- The page is a hint, not the control: the server already refuses another domain at every sign-in path (a magic link is never minted for one), and a `BOOTSTRAP_ADMIN_EMAILS` address may sign in from any domain, which is why a second press sends.
- The scaffold's `Login.tsx` passes the domains and shows the hint under the email field.

## How to apply

- An app that edited `packages/kit-contracts/src/identity/auth.ts` to add `allowedEmailDomains`: take the kit's file (`pnpm kit:upgrade --held packages/kit-contracts/src/identity/auth.ts --resolved --reason "allowedEmailDomains is the kit's"` if held).
- Remove the app's own setting of `allowedEmailDomains` from `apps/web/src/api/routes/auth/session.ts`: the kit's `authMethods` sets it.
- In `apps/web/src/ui/pages/Login.tsx`, where the app changed it: pass `allowedEmailDomains: methods?.allowedEmailDomains` to `useSignIn`, render `domainHint` under the email field, and drop the app's own domain check. An app whose check refused outright now lets a second press through, as the bootstrap admin needs.

## Conflicts to expect

`packages/kit-contracts/src/identity/auth.ts` in an app that added the field: keep the kit's file. `apps/web/src/ui/pages/Login.tsx` where the app changed it: carried by hand as above.

## Verify

- With `ALLOWED_EMAIL_DOMAINS` set, `/auth/methods` answers `allowedEmailDomains`, and the login page shows the hint.
- `pnpm gate` passes.
