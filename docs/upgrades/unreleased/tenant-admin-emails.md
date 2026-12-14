---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./identity/admission#onNoTenant
    change: compatible
---

## What changed

`TENANT_ADMIN_EMAILS` names the people who join a single-tenant app's one tenant as `admin` instead of the join role, so an app no longer edits kit-core's config and admission to seat its first admins.

- A kit-core var (`csvList`: comma-separated addresses, lower-cased), documented beside its schema in `packages/kit-core/src/config.ts`. Unset or blank: everyone joins with the join role, as before.
- The whole address must match, in any case; only the kit's own verified sign-in earns it (a magic link, Google, Microsoft, the OIDC issuer, dev login). A plugin's identity provider and an unverified admission join with the join role.
- It is read at the first join only: an existing member is not promoted when added to the list, and nobody is demoted when removed. It admits nobody: `SIGNUP_MODE` and `ALLOWED_EMAIL_DOMAINS` still decide who gets in.
- The config refuses it under `TENANCY_MODE=multi` and for an address outside `ALLOWED_EMAIL_DOMAINS`.
- `onNoTenant` takes an optional sixth argument, `{ proof }` (`AdmitInput['proof']`); without it nobody joins as admin. `member.joined`'s metadata now carries `role`, and an admin join is logged.

## How to apply

- An app that edited `packages/kit-core/src/config.ts` to add `TENANT_ADMIN_EMAILS` and `packages/kit-core/src/identity/admission.ts` to join a listed address as `admin`: take the kit's two files (`pnpm kit:upgrade --held <path> --resolved --reason "TENANT_ADMIN_EMAILS is the kit's"` for each one held). Keep the var where the app set it (`[vars]` in both tomls, a secret, `.dev.vars`).
- If the app's edit promoted an existing member on sign-in, or matched an unverified or plugin-asserted address, note that the kit does neither: promote existing members once in Settings → People.
- An app test that read `member.joined`'s metadata as exactly `{ via: 'single_tenant_auto_join' }` now also sees `role`.
- An app that calls `onNoTenant` itself for a sign-in the kit verified passes `{ proof: 'kit' }` for the list to apply.

## Conflicts to expect

`packages/kit-core/src/config.ts` and `packages/kit-core/src/identity/admission.ts` in an app that added the var there: keep the kit's files.

## Verify

- `TEST_KIT_PACKAGES=kit-core pnpm test api packages/kit-core/tests/api/security/tenant-admin-emails.test.ts` passes.
- A listed person's first sign-in shows them as Admin in Settings → People.
- `pnpm gate` passes.
