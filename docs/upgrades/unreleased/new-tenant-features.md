---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A new organisation's `onTenantCreated` hooks now receive that organisation's own features, on every path that creates one, instead of an empty list or the creator's other organisation's features.

- Before: sign-up, an admin approving an access request into a new organisation and IdP-managed tenancy handed the hooks `platformFeatures(db, cfg)`, which resolved with no tenant and so always answered `[]`; a hook that seeds rows for a feature never saw it. Self-serve "create organisation" handed the hooks `auth.features`, the features of the organisation the creator had selected.
- Now `createTenantForUser` takes `config: AppConfig | null` instead of `features`, and once the tenant has committed resolves `newTenantFeatures(db, cfg, units, tenantId)` (`services/features.ts`): the deployment's flags (`FEATURES_ENABLED`, each unit's `deploymentFeatures`, the platform rollout state) resolved for the new tenant. `null` is for a script with no deployment config (the seed); the hooks then get `[]`, as before.
- `platformFeatures` is removed. `reconcileIdpClaims(db, user, claims, logger, units, cfg, realtime?)` takes the config where it took `features`. `createTenantAs`'s `auth` no longer needs `features`.
- Behaviour an app could notice: a hook gated on a feature now runs its gated work for a new organisation when the deployment has that feature, where it did nothing before.

## How to apply

- Take `packages/kit-core/src/org/internal/tenant-creation.ts`, `apps/web/src/api/services/{features,auth,admin,tenant-admin,idp-tenancy}.ts`, `packages/kit-core/src/identity/sign-in/oauth-sign-in.ts`, `apps/web/scripts/seed.ts` and the new `packages/kit-core/tests/api/security/tenant-creation-features.test.ts`.
- Each call of `createTenantForUser` in the copy's own code replaces `features: …` with `config: cfg` (the deployment's `AppConfig`), or `config: null` in a script that has none. A call of `reconcileIdpClaims` passes `cfg` where it passed the features.
- A copy that worked around the empty list (a hook reading the features itself, or a lazy repair added only because creation seeded nothing) can drop the workaround; keep any lazy repair path the hook needs anyway.

## Conflicts to expect

`packages/kit-core/src/identity/admission.ts` and `admin.ts` → `features: await platformFeatures(db, cfg)` becomes `config: cfg` and the `platformFeatures` import goes → keep the copy's other arguments.

## Verify

- `pnpm test api packages/kit-core/tests/api/security/tenant-creation-features.test.ts` passes.
- `pnpm typecheck` passes: a call still passing `features` fails to compile.
