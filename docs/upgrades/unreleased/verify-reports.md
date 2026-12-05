---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:verify` reports the package files an app edited and the files an upgrade held, and exits 0; only `--strict`, which the kit repository's gate passes, exits 1 on a difference.

- A package file that differs from the release is `edited`, `removed` or `added`; a file `.rocketflare.lock.json` `held` names is `held`, listed apart with its `base` and `reason`.
- Exit codes: 0 clean or differences reported, 1 differences under `--strict`, 2 cannot verify.
- Dependency drift is a line in the report, never a difference.
- The report names no command to take a package: it says `pnpm kit:upgrade` merges each edited file, and names `TEST_KIT_PACKAGES=<ids> pnpm test` for the edited packages' own tests.
- `--json` report format 2: difference kinds `changed`, `missing`, `extra` are now `edited`, `removed`, `added`, plus `held`; the report gains `held` and `strict`.
- `pnpm gate` runs `pnpm kit:verify --strict` in the kit repository (`.rocketflare.json` `app: null`) and `pnpm kit:verify` in an app.

## How to apply

- A runner that read `kit:verify`'s exit 1 as "an edited package" reads `status: 'differences'` from `--json` instead.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/verify.test.ts` passes.
- `pnpm kit:verify` exits 0 in an app with an edited kit package file, and names it.
