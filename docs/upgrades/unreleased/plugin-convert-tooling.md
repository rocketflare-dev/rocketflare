---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The plugin tooling needs less hand work after `pnpm plugin convert`: release notes stay out of a package's release, and the generated README says how a package's tests run in an app.

- `pnpm plugin export <dir>` lists no file under the package's `docs/upgrades/` in `release.json`: the notes are read from a release, never installed, so `plugin add` no longer lays them into `packages/plugin-<id>/docs/`, and editing a note no longer changes the release digest. A release that already lists them installs as before.
- The README `plugin convert` writes says a package's tests run in an app on request (`TEST_SEALED_PACKAGES=plugin-<id> pnpm test`).

## How to apply

- Nothing to do in an app. A plugin repository re-runs `pnpm plugin export plugins/<id>` before its next release, so its `release.json` drops the notes.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts` passes.
