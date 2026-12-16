---
breaking: false
migrations: []
areas: [ui, build, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` no longer lists a porting step as to do when a clean merge already carried its change into the app's file, a domain with its own shell imports `UpdateBanner` from kit-sdk, and the tiers step says "rewrote" only when it did.

- A step's condition may end `; done: <glob> <regex>`: once the tree the upgrade leaves matches, the step is done by the upgrade ("in place after the merge", `by: 'present'` in `report.json`), not a `porting-note` item.
- An `absent <glob> <regex>` step needs no `done:`: its own glob and regex are its done test, so a step that adds what the app lacked is done once a clean merge added it (1.8.0's `appBuildHeader` and `fsync=off` steps among them).
- `@rocketflare/kit-sdk/ui-kit` exports `UpdateBanner` and `useAppStale` (kit-ui's `components/shell/UpdateBanner` and `api/app-version`), so a domain or plugin that renders its own shell in place of `Layout` reaches them through a declared entry.

## How to apply

- Nothing is required for the porting steps: the upgrader that runs is the target release's, and it reads the earlier notes with the new rule.
- An app that rebuilt its shell without the kit's `Layout` and passes `UpdateBanner` into a domain as a prop: import `UpdateBanner` (or `useAppStale`) in the domain from `@rocketflare/kit-sdk/ui-kit` and drop the prop. <!-- applies: grep apps/web/src/** UpdateBanner -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
