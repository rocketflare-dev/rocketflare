---
breaking: false
migrations: []
areas: [provisioning]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

When Neon does not store passwords (412), the password `pnpm provision` resets now reaches the deployed Worker or Hyperdrive, as a `--rotate` does, where before the deployed app kept the dead one.

- `packages/kit-tools/src/provision/neon.ts`: `branchPassword` decides read or reset and says whether the password changed; `bin/provision.ts` syncs every environment it reset.
- The same holds when another phase (`cloudflare`, `migrate`, `github`, `secrets`, `deploy`) resolves Neon quietly: it still warns, and still syncs.
- `/rf-provision`'s reference says so.

## How to apply

- Take the release: `pnpm kit:upgrade` merges `packages/kit-tools/bin/provision.ts` and `packages/kit-tools/src/provision/neon.ts`.
- If the app's Neon project does not store passwords and a deployed environment's database requests fail since an earlier `pnpm provision` run, run `pnpm provision neon --rotate` once: it resets both passwords and pushes them to the Worker or Hyperdrive.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/provision-neon.test.ts` passes.
- `pnpm gate` passes.
