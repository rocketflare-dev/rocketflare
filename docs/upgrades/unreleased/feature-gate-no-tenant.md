---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A feature-gated mount answers a session with no organisation 403 `no_tenant` (or `pending_approval`), as every other tenant route does, instead of 404 `feature_disabled`.

- A session with no organisation resolves no features, so `requireFeature` used to answer it 404 `feature_disabled`, and a client that routes on `no_tenant` saw a missing surface instead. Found in the field.
- An environment-gated feature this deployment does not ship (not in `FEATURES_ENABLED`, nor a unit's `deploymentFeatures`) still answers 404 for everyone, so a dark surface stays dark.
- `withAuthAndDb` and `requireFeature` build the refusal in one place (`noTenantError`, kit-internal).

## How to apply

- Take `packages/kit-core` (the sealed package carries the change).
- A client or test that expected 404 `feature_disabled` from a gated mount for a user with no organisation now gets 403 `no_tenant`; handle it as for any other tenant route.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-core/tests/api/feature-gate-no-tenant.test.ts` passes.
