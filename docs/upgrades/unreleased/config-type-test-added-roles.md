---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit-only `config-type.test.ts` no longer fails `pnpm typecheck` in the kit repository when a role is added to `APP_ROLES` as `docs/ROLES.md` §5 shows.

- It pinned `OIDC_ROLE_MAP`'s value to `'admin' | 'member'`, which an added role widens.
- Now the member is pinned to `IdpAppRole` (the app's mappable roles), and the kit's own default set, the built-in roles less `owner` and `support`, is pinned separately to `'admin' | 'member'`.
- A copy has no kit-only tests, so nothing changes there.

## How to apply

Nothing to apply in a copy: the file is kit-only and the rename removes it.

## Conflicts to expect

None expected.

## Verify

In the kit repository, add a role to `APP_ROLES` in `packages/shared/src/units.ts` and run `pnpm typecheck`: it passes.
