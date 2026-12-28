---
breaking: false
migrations: []
areas: [auth, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/roles#CONFINED_ROLE_SESSION_PATHS
    change: compatible
---

## What changed

In local development the quick login (`POST /auth/dev-login`) signs in a person whose role has `confinedTo`, or is `external`, instead of answering 403 `role_confined`.

- `CONFINED_ROLE_SESSION_PATHS` lists the path. The route is still 404 unless `APP_ENV` is `development`, so nothing changes in staging or production
- The session it gives is as confined as before

## How to apply

- If the app added `/auth/dev-login` to `CONFINED_ROLE_SESSION_PATHS`, drop that edit and take the kit's file. <!-- applies: edited packages/kit-contracts/src/registry/roles.ts -->

## Conflicts to expect

- `packages/kit-contracts/src/registry/roles.ts` → `CONFINED_ROLE_SESSION_PATHS` gains `/auth/dev-login` → keep the path once

## Verify

- `pnpm dev`, then the quick login of a person in a confined role signs them in
