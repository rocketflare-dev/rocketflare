---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Two porting steps of earlier releases are asked again, because the upgrade report wrongly listed them as not applicable to an app that had left the kit's own line in its tomls.

- They are 1.16.1's on `[placement] mode = "smart"` and 1.15.1's on `NO_INDEX = "true"`. 1.16.0's on `TENANT_SCOPE_MODE = "off"` was asked again in 1.17.0

## How to apply

- Where a toml's `[placement]` says `mode = "smart"` and the app has one database region, replace the line with `region = "<provider>:<region>"`, that region, in both tomls: queue jobs and cron ticks may otherwise run far from the database. `docs/DEPLOY.md` names the values. <!-- applies: present apps/web/wrangler*.toml ^mode\s*=\s*"smart" -->
- `NO_INDEX = "true"` covers what the Worker answers, not the page shell and the static files. To keep those out of search too, add `X-Robots-Tag: noindex, nofollow` under `/*` in `apps/web/src/ui/public/_headers`. That file serves every deployment, production included. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes
