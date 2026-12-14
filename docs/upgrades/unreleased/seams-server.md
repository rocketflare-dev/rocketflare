---
breaking: false
migrations: []
areas: [api, ui, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
order: 3
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./identity/admission#onNoTenant
    change: compatible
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
  - row: kit-tools/./seed/seed#runSeed
    change: compatible
---

## What changed

New server seams replace edits to kit-core: extra content security policy origins, first admins by email, the allowed email domains on the login page, two more unit hooks, and database driver pins by pnpm override.

- **CSP sources**: `APP_CSP_SOURCES` in the new, app-owned `apps/web/src/api/csp-sources.ts`, or a unit's `cspSources`, adds https origins per directive (`scriptSrc`, `styleSrc`, `imgSrc`, `fontSrc`, `connectSrc`, `frameSrc`); `createSecurityHeaders(units, app)` mounts them. A keyword, wildcard, scheme, path or non-public host is refused when the app is built.
- **`TENANT_ADMIN_EMAILS`** seats the listed people as `admin` at their first join to a single-tenant app, on a kit-verified sign-in only; it admits nobody, promotes no existing member, and is refused under `TENANCY_MODE=multi`. `onNoTenant` takes an optional `{ proof }`; `member.joined` carries `role`.
- **Allowed email domains**: `GET /auth/methods` answers `allowedEmailDomains`, and the login page shows the hint and stops the first request for another domain (`useSignIn` `domainHint`). The server still enforces the list.
- **Unit hooks**: `ServerPlugin.hooks` (and `defineDomain`) declares `onMembershipEnded` and `onTenantSuspended`, which kit-core already ran in the same transaction. No runtime change.
- **Seed**: `runSeed`'s `exampleAgents` is optional.
- **Driver pins**: kit-core takes `postgres` and `@neondatabase/serverless` as peers; an app pins one with an override in `pnpm-workspace.yaml` and the same version in `apps/web/package.json`. `uiBuildReport` dedupes both, and the build fails when the Worker bundles another copy.

## How to apply

- Take the kit's `apps/web/src/api/index.ts` (it mounts `createSecurityHeaders(units, APP_CSP_SOURCES)` in place of `securityHeaders`) and the new `apps/web/src/api/csp-sources.ts`. Where the app edited `index.ts`, carry the two lines by hand: the `APP_CSP_SOURCES` import from `./csp-sources` and the `createSecurityHeaders` mount. <!-- applies: edited apps/web/src/api/index.ts -->
- An app that edited `packages/kit-core/src/http/middleware/security-headers.ts` to add sources (to `script-src`, or a `frame-src` line): write each origin in `APP_CSP_SOURCES` under its directive (`script-src https://js.vendor.example` becomes `scriptSrc: ['https://js.vendor.example']`; `frame-src 'self' https://a.example https://b.example` becomes `frameSrc: ['https://a.example', 'https://b.example']`), or in the owning unit's `cspSources`, then take the kit's file (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). Also take the kit's `packages/kit-core/tests/config/security-headers.test.ts` if the app edited it to read its own `script-src`. <!-- applies: edited packages/kit-core/src/http/middleware/security-headers.ts -->
- A source the check refuses was weakening the policy: a path-limited source becomes its origin; a wildcard becomes the hosts it stood for; an inline snippet moves into a file the app serves. <!-- applies: edited packages/kit-core/src/http/middleware/security-headers.ts -->
- An app that edited `packages/kit-core/src/config.ts` to add `TENANT_ADMIN_EMAILS` and `packages/kit-core/src/identity/admission.ts` to join a listed address as `admin`: take the kit's two files (where one conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). Keep the var where the app set it (`[vars]` in both tomls, a secret, `.dev.vars`). <!-- applies: edited packages/kit-core/src/identity/admission.ts -->
- If the app's edit promoted an existing member on sign-in, or matched an unverified or plugin-asserted address, note that the kit does neither: promote existing members once in Settings → People. <!-- applies: edited packages/kit-core/src/identity/admission.ts -->
- An app test that read `member.joined`'s metadata as exactly `{ via: 'single_tenant_auto_join' }` now also sees `role`. <!-- applies: grep **/*.ts* single_tenant_auto_join -->
- An app that calls `onNoTenant` itself for a sign-in the kit verified passes `{ proof: 'kit' }` for the list to apply. <!-- applies: grep **/*.ts* \bonNoTenant\( -->
- An app that edited `packages/kit-contracts/src/identity/auth.ts` to add `allowedEmailDomains`: take the kit's file (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). <!-- applies: edited packages/kit-contracts/src/identity/auth.ts -->
- Remove the app's own setting of `allowedEmailDomains` from `apps/web/src/api/routes/auth/session.ts`: the kit's `authMethods` sets it. <!-- applies: grep apps/web/src/api/routes/auth/session.ts allowedEmailDomains -->
- In `apps/web/src/ui/pages/Login.tsx`, where the app changed it: pass `allowedEmailDomains: methods?.allowedEmailDomains` to `useSignIn`, render `domainHint` under the email field, and drop the app's own domain check. An app whose check refused outright now lets a second press through, as the bootstrap admin needs. <!-- applies: edited apps/web/src/ui/pages/Login.tsx -->
- If the app added `onMembershipEnded` or `onTenantSuspended` to `packages/kit-sdk/src/plugin-types.ts` by hand, take the kit's version; `pnpm kit:upgrade` merges it, and a conflict is resolved by keeping the kit's lines. <!-- applies: edited packages/kit-sdk/src/plugin-types.ts -->
- Nothing else: an app that declares neither hook is unaffected. <!-- applies: info -->
- Nothing to do. An app that wrote `exampleAgents: {}` in `apps/web/scripts/seed.ts` only to satisfy the type may delete the line. <!-- applies: info -->
- Nothing to do for an app on the kit's driver versions: `apps/web/package.json` already declares both. <!-- applies: info -->
- An app that pinned a driver (`postgres` 3.4.9 under Hyperdrive, say) by editing `packages/kit-core/package.json`: pin it with an override in `pnpm-workspace.yaml` (`overrides: { postgres: 3.4.9 }`) and the same version in `apps/web/package.json` instead, and keep the kit's `packages/kit-core/package.json` where the merge conflicts on it. <!-- applies: edited packages/kit-core/package.json -->
- An app that pinned a driver with a pnpm override (`overrides` in `pnpm-workspace.yaml`, or `pnpm.overrides` in `package.json`): keep the override, and give `apps/web/package.json` the same version. <!-- applies: grep p* ^\s*['"]?(postgres|@neondatabase/serverless)['"]?\s*: -->
- An app whose `apps/web/vite.config.ts` no longer calls `uiBuildReport`: add the drivers to its `resolve.dedupe` (`'postgres', '@neondatabase/serverless'`), or the Worker may bundle kit-core's copy. <!-- applies: absent apps/web/vite.config.ts uiBuildReport\( -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/security-headers.ts`, where the app added sources → keep the kit's file and move the sources to `cspSources`.
- `packages/kit-core/src/config.ts` and `packages/kit-core/src/identity/admission.ts`, where the app added the admin list → keep the kit's files.
- `packages/kit-contracts/src/identity/auth.ts`, where the app added the field → keep the kit's file; `apps/web/src/ui/pages/Login.tsx`, where the app changed it → carry the hint by hand.
- `packages/kit-sdk/src/plugin-types.ts`, where the app declared either hook → keep the kit's lines.
- `packages/kit-core/package.json`, where the app pinned a driver → keep the kit's lines and pin with an override in `pnpm-workspace.yaml`.

## Verify

- In development, a page's `Content-Security-Policy` header lists the app's sources.
- With `ALLOWED_EMAIL_DOMAINS` set, `/auth/methods` answers `allowedEmailDomains` and the login page shows the hint; a `TENANT_ADMIN_EMAILS` person's first sign-in shows them as Admin in Settings → People.
- `pnpm why postgres` names one version, and the Worker bundle under `apps/web/dist/api/` holds the version `apps/web/package.json` declares.
- `pnpm gate` passes.
