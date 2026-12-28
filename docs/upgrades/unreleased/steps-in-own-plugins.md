---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The upgrade report now also searches an app's own plugin packages (`packages/plugin-*`) when a porting step depends on what the app's code calls.

- Until now such a step read "not applicable" when only one of those packages held the code
- Only the report changes. It may list more steps for an app with plugin packages of its own, and none for any other app
- A plugin installed from a release is not searched this way: its publisher makes the change. A package is the app's own when `.rocketflare.json` marks it `appOwned`, or when it has neither a record there nor a `release.json`

## How to apply

- An app with its own plugin packages may have been told "not applicable" by earlier upgrades about code in those packages. The steps most likely to matter are 1.15.1's and 1.17.0's on `allTenants: true` cron tasks, which must skip the organisations in `ctx.tenantsOff`, and 1.17.0's on queries of `tenant_users`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes
