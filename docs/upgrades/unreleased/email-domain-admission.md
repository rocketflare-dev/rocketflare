---
breaking: true
migrations: []
areas: [api, config, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./identity/admission#AdmitResult
    change: compatible
  - row: kit-core/./identity/providers#OAuthProfile
    change: compatible
  - row: kit-core/./org/invitations#acceptInvitation
    change: breaking
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
---

## What changed

A new optional config var, `ALLOWED_EMAIL_DOMAINS`, limits sign-in to the email domains it lists. Unset, nothing changes.

- `ALLOWED_EMAIL_DOMAINS=acme.com,acme.co.uk`: a comma list, any case, a leading `@` dropped; something that is not a domain name refuses to load. The match is exact on the part after the last `@`: `acme.com` does not admit `a@eu.acme.com`.
- An address in `BOOTSTRAP_ADMIN_EMAILS` always passes.
- One check, `emailDomainAllowed(cfg, email)` (`@rocketflare/kit-core/identity/admission`), runs at every door:
  - a magic-link request outside the fence mints and mails nothing, and still answers 202;
  - `admitUser` refuses `email_domain_not_allowed` before an invitation, open sign-up, `admittedBy: 'idp'`, `OIDC_ADMIT_CLAIM` or `OIDC_MANAGED_TENANCY` claims are considered;
  - the Google, Microsoft and OIDC callbacks and a plugin's `identity.signIn` refuse the asserted address and a linked account's own, before linking or admitting: `/login?error=email_domain_not_allowed`.
- Invitations: `POST /api/invitations` answers 403 `email_domain_not_allowed` (new `ERROR_CODES.emailDomainNotAllowed`), a bulk invite skips the address with that reason, and `acceptInvitation` takes a required `emailDomains` config, so an invitation sent before the fence is refused at accept (403).
- Resending an invitation sent before the fence to an address outside it is 403; so is approving such an access request (`decideAccessRequest`).
- A plugin's `provision.upsertUser` and `setMembership` refuse a person outside the fence (403 `email_domain_not_allowed`), existing or not.
- An API key whose maker is outside the fence, and an MCP grant of such a person (each call and the consent screen), answer 403 `email_domain_not_allowed`: what a sign-in left behind stops working once the fence is set.
- With exactly one domain, the Google redirect carries `hd` and the Microsoft one `domain_hint`. The hint only picks the account: Google must also return an `hd` claim in the list (`OAuthProfile.hostedDomain`), since a consumer Google account can carry a company address; only a `BOOTSTRAP_ADMIN_EMAILS` address whose domain is not listed is spared it. Microsoft must have verified the address's domain in its directory (`emailVerified`), on every sign-in, linked or not.
- The sign-in page shows a message for `email_domain_not_allowed` (`LOGIN_ERROR_COPY` in `apps/web/src/ui/pages/Login.tsx`).
- Known gaps: sessions that exist when the fence is turned on stay until they end (block the person in `/admin` to end them); a generic OIDC issuer gets no hint; dev login and linking a provider to the signed-in account are not fenced.

## How to apply

- Take the kit packages (`packages/kit-core`, `packages/kit-contracts`, `packages/kit-sdk`).
- `apps/web/src/api/routes/invite.ts`: pass `emailDomains: cfg` to `acceptInvitation` in the accept route (required: the typecheck names any caller that leaves it out).
- `apps/web/src/ui/pages/Login.tsx`: add `email_domain_not_allowed` to `LOGIN_ERROR_COPY`, in the app's words.
- An app that fenced domains itself (a patch over `admitUser` or the callbacks, or a check in a plugin's sign-in): set `ALLOWED_EMAIL_DOMAINS` in both tomls' `[vars]` and drop the patch or the check. Two differences from such a fence are easy to miss:
  - Google needs the `hd` claim: with the fence set, a Google sign-in is refused unless the id_token's `hd` is a listed domain (a `BOOTSTRAP_ADMIN_EMAILS` address outside the list is spared). A fence that read only the email admitted a consumer account carrying a company address. A test fake of Google's profile adds `hd` (`hostedDomain`) for an admitted person.
  - The refusal is `email_domain_not_allowed`: rename an app's own reason (`domain_not_allowed` or another) in its `LOGIN_ERROR_COPY` entry, its tests and anything matching `?error=`. The kit sends no other spelling, so no alias is needed.
- To turn it on, add `ALLOWED_EMAIL_DOMAINS` to `[vars]` (SETUP.md 2.4b); block in `/admin` anyone outside it who must leave now (their keys and AI-client connections stop working on their own).

## Conflicts to expect

`Login.tsx` and `invite.ts`, where the app changed them: add the one line each by hand.

## Verify

- `pnpm test api packages/kit-core/tests/api/security/email-domain-admission.test.ts packages/kit-core/tests/api/auth-oauth.test.ts packages/kit-core/tests/api/auth-oidc.test.ts` passes.
- `pnpm gate` passes.
