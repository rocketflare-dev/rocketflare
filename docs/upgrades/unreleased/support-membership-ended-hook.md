---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./admin/admin-console#leaveSupportAs
    change: compatible
  - row: kit-core/./admin/admin-console#setGlobalAdminAs
    change: compatible
  - row: kit-core/./org/members#endSupportMemberships
    change: compatible
---

## What changed

A global admin's `support` row ending now runs every unit's `onMembershipEnded`, inside the transaction that deletes it, with `reason: 'member_removed'`. There are three such paths:

- Leaving support (`leaveSupportAs`), now one transaction: the row, the activity line, the session and the hooks. `actorUserId` is the admin.
- Global admin revoked (`setGlobalAdminAs`): one call per ended row. `actorUserId` is the revoking admin.
- The issuer's global-admin claim gone (the IdP sync, at sign-in or on a `person.suspended` event): no `actorUserId`.

A unit's throw rolls the ending back. The kit's MCP unit revokes any connection held on the row.

- `leaveSupportAs` and `setGlobalAdminAs` take an optional `units` in their deps; `endSupportMemberships` takes optional `units` and `bySync` in its input. Without `units`, no unit's hook runs for these rows.
- `leaveSupport` (kit-internal) takes one input object, `{ tenantId, admin, sessionId, actor, units, realtime? }`; `setGlobalAdmin` (kit-internal) requires `units`.

## How to apply

- If `apps/web/src/api/routes/admin.ts` is the kit's, `pnpm kit:upgrade` replaces it. If the app changed it, pass `units: unitsOf(c)` to `leaveSupportAs` and `setGlobalAdminAs`, as the block route does for `setUserBlockedAs`. <!-- applies: edited apps/web/src/api/routes/admin.ts -->
- Any other call the app makes to `leaveSupportAs`, `setGlobalAdminAs` or `endSupportMemberships`: pass the app's units (`unitsOf(c)`, `ctx.units`, `kit.units`). <!-- applies: grep **/*.ts* \b(leaveSupportAs|setGlobalAdminAs|endSupportMemberships)\( -->
- An app calling the kit-internal `leaveSupport` or `setGlobalAdmin`: move to the new input shape. <!-- applies: grep **/*.ts* \b(leaveSupport|setGlobalAdmin)\( -->

## Conflicts to expect

`apps/web/src/api/routes/admin.ts`, in an app that changed the two support routes.

## Verify

- `pnpm test --kit kit-testkit api packages/kit-testkit/tests/api/units-hooks-conformance.test.ts` passes (U4, the three support cases).
- `pnpm gate` passes.
