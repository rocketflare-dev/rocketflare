---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's plugins step no longer keeps the copy's `docs/plugins/<id>/` for a plugin it installs from its published package, nor opens edit items for those docs.

- The guidance step writes each plugin's docs as the copy had them, before the plugins step. For a published plugin, those were the copy's release's docs, stale beside the package `plugin add` installs, and each difference became a `plugin-edit` item to re-make on a package path that does not exist. The plugins step now drops them (its plan and commit say how many), and the plugin's divergence counts its code only. A plugin carried as the app's own (`--own`) keeps its docs.

## How to apply

- Nothing to do. The change is in the replant's scripts, which run from the kit checkout.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-plugins.test.ts` passes.
