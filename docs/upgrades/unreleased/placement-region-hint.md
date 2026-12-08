---
breaking: false
migrations: []
areas: [config, provisioning, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

`pnpm provision neon` now writes `[placement] region = "<provider>:<region>"`, the Neon project's region, into both tomls in place of `mode = "smart"`, so requests are placed from the first one.

- Smart Placement decides only after steady traffic from several locations and may never decide; a low-traffic app's requests then run nearest the user, far from the database.
- `patchToml` takes `placementRegion`; a `host` the app wrote, or a toml with no `[placement]` block, is left alone.
- A Neon region whose provider is not `aws`, `gcp` or `azure` leaves `[placement]` as it is, with a warning.
- `docs/DEPLOY.md` ("Topology") says which setting is used, how to check it and when to write it by hand.

## How to apply

- Take the release.
- Run `pnpm provision neon`: it changes one line in each of `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`. Or edit both by hand: under `[placement]`, replace `mode = "smart"` with `region = "aws:<region>"`, the region of the database (for Neon `aws-eu-west-2`, write `aws:eu-west-2`). `mode` and `region` exclude each other.
- With a database that is not Neon's, write the hint by hand for its cloud region, in both tomls.
- Commit both tomls and deploy each environment.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/patch-toml.test.ts` passes.
- After the deploy, a response to a request made far from the database carries `cf-placement: remote-<colo>`.
- `pnpm gate` passes.
