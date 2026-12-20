---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./admin/admin-console#setTenantSuspendedAs
    change: compatible
  - row: kit-core/./admin/admin-console#setUserBlockedAs
    change: compatible
  - row: kit-core/./identity/sign-in/oauth-sign-in#OAuthCallbackDeps
    change: compatible
  - row: kit-core/./org/members#removeMember
    change: compatible
  - row: kit-core/./units/units#UnitHooks
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-testkit/./conformance/units-hooks#UnitHooksImplementation
    change: compatible
---

## What changed

A unit can queue work after a membership ends or an organisation's status changes, without being able to fail the act: a new `afterMembershipEnded` hook, and `onTenantStatusChanged` is handed the platform.

- `afterMembershipEnded(db, endings, after)` (`UnitHooks`, `ServerPlugin.hooks`): best-effort, after the transaction that ended memberships or set a block has committed (a member's removal or leaving, an admin's block, a provider's block, a provider's sync), once per act with every ending, each unit in its own try/catch. Never for a `support` row ending.
- `onTenantStatusChanged` gets a fifth argument, `after`, an `AfterCommitContext` (`{ platform, config, logger }`, exported from `@rocketflare/kit-sdk/plugin-types`).
- Each hook's `after.platform` stamps the hook's unit as the actor: a job it queues into an organisation the acting person is not in runs as the unit instead of being refused `enqueuer_lost_access`.
- An event subscriber's follow-on jobs carry the subscriber unit's system stamp, not kit-core's.
- `removeMember` and `setUserBlockedAs` take an optional `after`, `setTenantSuspendedAs` an optional `cfg`, and `OAuthCallbackDeps` an optional `platform`. Omitted, no `afterMembershipEnded` runs and `onTenantStatusChanged` is handed no `after`.
- The `units:hooks` conformance suite covers the new hook (U7) and takes an optional `config()`.

## How to apply

- In the app's edited `apps/web/src/api/routes/members.ts`, pass `after: { platform: platformOf(c), config: cfg, logger }` to `removeMember` (take `cfg` and `logger` from `withAuthAndDb(c)`). <!-- applies: edited apps/web/src/api/routes/members.ts; done: apps/web/src/api/routes/members.ts after: \{ platform: platformOf\(c\) -->
- In the app's edited `apps/web/src/api/routes/admin.ts`, pass `cfg` to `setTenantSuspendedAs`, and `after: { platform: platformOf(c), config: cfg, logger }` to `setUserBlockedAs`. <!-- applies: edited apps/web/src/api/routes/admin.ts; done: apps/web/src/api/routes/admin.ts const after = \{ platform: platformOf\(c\) -->
- In the app's edited `apps/web/src/api/routes/auth/oauth.ts`, pass `platform: platformOf(c)` to `finishOAuthSignIn`. <!-- applies: edited apps/web/src/api/routes/auth/oauth.ts; done: apps/web/src/api/routes/auth/oauth.ts platform: platformOf\(c\), -->
- An app that queues work from `onMembershipEnded` (inside the removal's transaction) can move it to `afterMembershipEnded`, where a queue failure no longer fails the removal. <!-- applies: grep apps/web/src/** onMembershipEnded -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
- `pnpm test --kit kit-testkit packages/kit-testkit/tests/api/units-hooks-conformance.test.ts` passes.
