---
breaking: false
migrations: []
areas: [config, provisioning, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

`pnpm provision neon` now writes `[placement] region = "aws:<region>"`, the Neon project's region, into both tomls in place of `mode = "smart"`, so requests are placed from the first one.

- Smart Placement decides only after steady traffic from several locations and may never decide; a low-traffic app's requests then run nearest the user, far from the database.
- `patchToml` takes `placementRegion`; a `host` the app wrote, or a toml with no `[placement]` block, is left alone.
- A Neon project that is not on AWS leaves `[placement]` as it is, with a warning: Neon's Azure ids are not Azure's region names.
- `docs/DEPLOY.md` ("Topology") says which setting is used, how to check it and when to write it by hand.

## How to apply

- Take the release.
- An app that is already provisioned edits both tomls by hand: in `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, under `[placement]`, replace `mode = "smart"` with `region = "aws:<region>"`, the region of the database (for Neon `aws-eu-west-2`, write `aws:eu-west-2`; `gcp:` and `azure:` take those clouds' own region names). `mode` and `region` exclude each other. Do not run `pnpm provision neon` for this alone: the phase also checks, and can reset, the database passwords.
- An app not yet provisioned does nothing: its first `pnpm provision` writes the line.
- Commit both tomls and deploy each environment.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/patch-toml.test.ts` passes.
- After the deploy, a response to a request made far from the database carries `cf-placement: remote-<colo>`.
- `pnpm gate` passes.
