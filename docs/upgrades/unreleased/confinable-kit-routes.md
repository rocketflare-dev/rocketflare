---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A confined role (`confinedTo`) may name the kit's per-person routes again: 1.5.0's first-request check refused `/api/notifications`, `docs/ROLES.md`'s own example, so an app confining a role to its inbox answered every request with a 500.

- `CONFINABLE_KIT_PREFIXES` (`@rocketflare/kit-contracts/registry/roles`): `/api/notifications` (the inbox) and `/api/me` (the person's profile and preferences), the kit routes that answer only the signed-in person's own rows. `unitsMiddleware` accepts a confined prefix under one of them as under an app unit; every other kit route stays refused.
- The kit's list, not the app's: an app cannot widen it, and a kit route joins it only when nothing under it answers another person's rows.
- `docs/ROLES.md`'s outsider is now a kit test (`packages/kit-core/tests/api/roles-confined-role.test.ts`).
- kit-core's `tests/api/roles-surfaces.test.ts` asserts the 403 `role_confined` a confined role gets from a run's requester and `memberCan`, where it expected an ability. An app that confines no role runs it over a fixture role confined to the inbox, so the case runs in every checkout.

## How to apply

- An app that edited `packages/kit-core/src/http/middleware/units.ts` to admit `/api/notifications` (a list of its own beside the check): take the kit's file (`pnpm kit:upgrade --held packages/kit-core/src/http/middleware/units.ts --resolved --reason "the kit admits its per-person routes"` if it was held). The role's `confinedTo` stays as it is.
- An app that dropped `/api/notifications` from a confined role's `confinedTo` to get past the check may put it back.
- An app that edited `packages/kit-core/tests/api/roles-surfaces.test.ts` to expect the refusal for its confined role: take the kit's file.

## Conflicts to expect

`packages/kit-core/src/http/middleware/units.ts` in an app that added its own list: keep the kit's file.

## Verify

- `pnpm test api packages/kit-core/tests/api/roles-confined-role.test.ts packages/kit-core/tests/api/roles-surfaces.test.ts` passes (with `TEST_KIT_PACKAGES=kit-core` in an app).
- `pnpm gate` passes.
