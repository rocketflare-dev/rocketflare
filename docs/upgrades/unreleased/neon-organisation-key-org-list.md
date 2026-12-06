---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision` works with a Neon organisation API key that Neon refuses `GET /users/me/organizations` (403): it sends no `org_id`, and Neon infers the key's organisation.

- `packages/kit-tools/src/provision/neon.ts`: a 403 from that call resolves to no organisation; every other error still throws, as before.
- `NEON_ORG_ID`, and a key with one or several organisations, behave as before.

## How to apply

- Nothing: the file is a kit package file, and `pnpm kit:upgrade` takes it. A copy that patched the same call by hand takes the kit's version.

## Conflicts to expect

- `packages/kit-tools/src/provision/neon.ts` → a copy that caught the same 403 itself → take the kit's file.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/provision-neon.test.ts` passes.
