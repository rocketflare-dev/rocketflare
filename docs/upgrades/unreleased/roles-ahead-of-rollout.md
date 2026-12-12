---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/roles#RoleContractOptions
    change: compatible
  - row: kit-contracts/./registry/roles#RoleContracts
    change: compatible
  - row: kit-contracts/./registry/features#FeatureEvaluationContext
    change: compatible
---

## What changed

An app can name the roles whose members see feature flags ahead of rollout (`aheadOfRollout` on its role contracts), and the kit's three member paths turn every flag the deployment ships on for them, below an organisation's override.

- kit-contracts `registry/roles`: `RoleContractOptions.aheadOfRollout?` (declared roles only; `support` is refused with a `RoleDeclarationError`), `RoleContracts.aheadOfRollout` (empty by default), and `runsAheadOfRolloutIn(roles, role)`.
- kit-contracts `registry/features`: `FeatureEvaluationContext.aheadOfRollout?`. `evaluateFlagIn` reads it after the environment gate and the organisation's override, before the state, the percentage and the default. Outside a cohort every answer is as before.
- kit-core: `resolveFeatures` passes `FeatureSubjectContext.aheadOfRollout` on; the cookie session and `tenantAuthContext` (API keys, MCP tokens) in the auth middleware, and `memberAbility`, compute it from the app's role contracts. A job's or an event's organisation-wide read does not.
- The kit names no cohort, so nothing changes until an app does.
- Docs: `docs/CONCEPTS.md` (§1 roles, §15 feature flags), `docs/ROLES.md` (§5, §7), `.claude/rules/kit/testing.md`, `packages/kit-core/src/permissions/README.md`.

## How to apply

- Nothing to do unless the app wants a cohort. To have one, pass `aheadOfRollout` in the third argument of `buildKitContracts` in `packages/shared/src/units.ts`, for example `buildKitContracts(CONTRACT_UNITS, APP_ROLES, { aheadOfRollout: ['reviewer', 'owner', 'admin'] })`. Name built-in or added roles; never `support`. A flag the deployment does not ship stays off for them, and an organisation's override still decides.
- An app test that expects an `off` flag absent for a role in its cohort now sees it on: ask `runsAheadOfRolloutIn(contracts.roles, role)` first, as kit-core's `feature-flags` and `auth-session` tests do.
- If the app added `aheadOfRollout` to kit-contracts' `registry/roles.ts` and `registry/features.ts`, and the computation to kit-core's `features/internal/resolve.ts`, `http/middleware/auth.ts` and `permissions/internal/member-ability.ts` (with the `feature-flags`, `auth-session` and `ahead-of-rollout` tests), take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the two packages go away. kit-sdk's `roles-that-can` test is the kit's own version, which already holds for an app that adds a role.

## Conflicts to expect

For an app that made the same edit, only where its imports were left unsorted: kit-core's `permissions/internal/member-ability.ts`, `tests/api/feature-flags.test.ts` and `tests/api/auth-session.test.ts` carry the same code with the `runsAheadOfRolloutIn` import in sorted order (and one line joined in `auth-session`). Take the kit's file for each, and check that `member-ability.ts` imports `runsAheadOfRolloutIn` once. An app that changed kit-sdk's `tests/config/roles-that-can.test.ts` for an added role conflicts there: take the kit's file.

## Verify

- `pnpm test config packages/kit-contracts/tests/config/ahead-of-rollout.test.ts` passes.
- `pnpm test api packages/kit-core/tests/api/roles-ahead-of-rollout.test.ts` passes.
- `pnpm gate` passes.
