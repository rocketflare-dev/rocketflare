---
breaking: false
migrations:
  - "`native_sign_in_codes`, a new table only the database owner reaches; `user_sessions` gains nullable `sso_plugin_id` and `sso_connection_id`"
areas: [auth, plugins, db, api, ui, shared, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./plugins/api#ERROR_CODES
    change: compatible
  - row: kit-core/./db/client#CoreSchema
    change: compatible
  - row: kit-core/./identity/sign-in/login#establishSession
    change: compatible
  - row: kit-core/./schema#RLS_EXCLUDED_TABLES
    change: compatible
  - row: kit-core/./schema#RLS_REVOKED_TABLES
    change: compatible
  - row: kit-core/./schema#userSessions
    change: compatible
  - row: kit-core/./units/units#CoreUnit
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-ui/./hooks/useTenant#useCreateTenant
    change: compatible
---

## What changed

A phone or desktop app that a plugin or domain declares can sign people in through the system browser and get an ordinary session.

- A unit declares its apps in `nativeSignIn`; with none declared the four new routes under `/auth/native` answer 404. How: `.claude/skills/rf-plugin/reference.md`, "Identity and SSO".
- The browser always asks, on `/native/confirm`, naming the app, the account and the organisation, and offers another account.
- The app's session ends no later than the browser's bound, and is refused where the browser's own sign-in would not satisfy an SSO rule.
- A session records the plugin and connection whose single sign-on made it. Somebody under an SSO rule who signed in before the upgrade signs in once more before connecting an app.
- "Choose an organisation" follows a `returnUrl`, and signing out through an OIDC issuer comes back to the page it was asked to.

## How to apply

- Mount `nativeAuthRouter` from `apps/web/src/api/routes/auth/native.ts` in `apps/web/src/api/routes/auth/index.ts`, before the `/:provider` router, with its rate limit on `/native/confirm` and `/native/redeem`, if the app rewrote that file. <!-- applies: edited apps/web/src/api/routes/auth/index.ts; done: apps/web/src/api/routes/auth/index.ts nativeAuthRouter -->
- Call `assertNativeSignInApps(units)` in `createApp` in `apps/web/src/api/index.ts`, if the app rewrote that function. <!-- applies: edited apps/web/src/api/index.ts; done: apps/web/src/api/index.ts assertNativeSignInApps -->
- Add the `/auth/native` and `/native/confirm` routes to `apps/web/src/ui/App.tsx`, as the kit's file has them, if the app rewrote its route table. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx NativeSignInLanding -->
- Follow `returnUrl` in `apps/web/src/ui/pages/SelectTenant.tsx`, as the kit's page does, if the app has its own page for choosing an organisation. <!-- applies: edited apps/web/src/ui/pages/SelectTenant.tsx; done: apps/web/src/ui/pages/SelectTenant.tsx safeReturnUrl -->

## Conflicts to expect

- `apps/web/src/api/routes/auth/index.ts` → one router and two rate limits added → keep both sides
- `apps/web/src/ui/App.tsx` → one page and two routes added → keep both sides
- `apps/web/src/ui/pages/SelectTenant.tsx` → both ways out follow `returnUrl` → keep both sides

## Verify

- `pnpm db:generate` then `pnpm db:migrate`: one new table and two nullable columns.
- `pnpm gate` passes.
