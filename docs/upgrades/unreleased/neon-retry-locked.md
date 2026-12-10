---
breaking: false
migrations: []
areas: [provisioning]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision neon` now waits and retries a Neon write refused with 423 "running conflicting operations", seen on a password reset just after the staging branch was created, instead of failing the phase.

- `packages/kit-tools/src/provision/neon.ts`: `NeonClient.request` retries a POST, PATCH or DELETE that Neon answers 423, after waits of 2, 4, 8, 15 and 30 seconds, then throws the 423. A read and every other error throw at once.

## How to apply

- Take the release: `pnpm kit:upgrade` merges `packages/kit-tools/src/provision/neon.ts`.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/provision-neon.test.ts` passes.
- `pnpm gate` passes.
