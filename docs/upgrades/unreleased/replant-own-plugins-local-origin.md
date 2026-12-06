---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's inventory now recognises the app's own plugins in a clone whose origin is a local path.

- An app-owned plugin records the app's repository URL. `pluginOrigin` (`scripts/replant/classify.mjs`) reads a plugin as the app's when that repository is one of the copy's remotes. A scratch clone of the copy has its origin set to the copy's local path, so every own plugin read as "external" and "not compared".
- `copyRepoKeys` follows a remote that is a local path (an absolute or relative path, or `file://`) to that repository's own remotes, up to three levels. The inventory then finds the app's repository.
- The "not compared" advice and the rf-replant skill say what to do when no remote names the app's repository: add its URL as a fetch-only remote, or carry the plugin with `plugins --own <id>`.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-plugins.test.ts` passes.
