---
breaking: false
migrations: []
areas: [upgrade, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

An upgrade across 1.16.0 keeps an app's own `TENANT_SCOPE_MODE` line, so row-level security turns on only when the app turns it on.

- 1.16.0 made the line a comment in both tomls, and an app's unchanged `TENANT_SCOPE_MODE = "off"` merged into it without a conflict. In a multi-tenant app that turned row-level security on.
- The kit's own test of `pnpm map` runs in a throwaway repository: over an app with a `docs/design` it failed, and opened a build in the app.
- `docs/DEPLOY.md` says to pin `[placement] region` before an app moves to Hyperdrive: a job far from its database slowed to half its speed.

## How to apply

- If the app upgraded to 1.16.0 and had `TENANT_SCOPE_MODE = "off"` before, check that `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml` still have the line, and put it back in each until the app has followed `docs/RLS.md` "Turning it on in an app that has `off`". <!-- applies: absent apps/web/wrangler.toml ^TENANT_SCOPE_MODE\s*= -->
- If the app's `[placement]` says `mode = "smart"`, replace it with `region = "<provider>:<region>"`, the database's region, in both tomls: queue jobs and cron ticks may otherwise run far from the database. <!-- applies: grep apps/web/wrangler.toml ^mode\s*=\s*"smart" -->
- Delete `.rocketflare/build/` if the app never started a build: the kit's test may have opened it. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `git diff` of the upgrade does not turn a `TENANT_SCOPE_MODE` line of the app's into a comment.
- `pnpm gate` passes.
