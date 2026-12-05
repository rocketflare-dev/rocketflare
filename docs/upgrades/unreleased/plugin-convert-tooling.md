---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` writes a plugin's assembly (`server.ts`, `ui.ts`) itself, records no hashes, bumps the major everywhere and writes `release.json`; `plugin remove` and `plugin export` handle a converted package without hand edits.

- `pnpm plugin convert` turns a `scaffold.mounts` plugin around: it writes `apps/web/src/plugins/<id>/server.ts` (`withRoutes`) and `ui.ts` (`withPages`), moves the slots that name the mount (`mounts`, `publicMounts`, `extensions`; `routes`, `nav`, `settingsTabs`, `homeLinks`, `homeCards`, `header`) out of the engine, splitting an array that mixes engine entries, renames the engine's units `<id>Engine` / `<id>UiEngine`, deletes `api/mount.ts` (re-exports) and folds `ui/routes.ts` into `ui.ts`, declares `scaffold.assembly` (the CLI entry too) and points the barrels at the assembly. A half it cannot move safely is left as it was, with an `assembly` item giving the reason; an engine test that reads an assembled slot is flagged.
- `pnpm plugin convert` rewrites an engine's `unscopedAllowlist` key (`src/plugins/<id>/…`) to the file's place in the package, and `--apply` writes the package's `release.json`.
- `pnpm plugin export <dir>` lists no file under the package's `docs/upgrades/` in `release.json`: the notes are read from a release, never installed, so `plugin add` no longer lays them into `packages/plugin-<id>/docs/`, and editing a note no longer changes the release digest. A release that already lists them installs as before.
- `pnpm plugin convert` records no per-member `hashes` in the package's `plugin.json`, and makes the package the next major of the tree's version (`--version X.Y.Z` names another) in `package.json`, `plugin.json` and the surface record alike.
- `pnpm plugin export <dir>` records `hashes` only where `plugin.json` already has them (or with `--hashes`), and, for a package installed in the checkout, sets its surface record's `source.version` to the package's version.
- `pnpm plugin remove` on a plugin package with no lock row (one `plugin convert` made in place) counts a scaffold file equal to the package's own `scaffold/` copy as the package's, so it no longer needs `--force-app-owned`, and it drops the surface from `.rocketflare.local.json` too, so `plugin check` passes after it.
- The README `plugin convert` writes says a package's tests run in an app on request (`TEST_SEALED_PACKAGES=plugin-<id> pnpm test`).

## How to apply

- Nothing to do in an app. A plugin repository re-runs `pnpm plugin export plugins/<id>` before its next release, so its `release.json` drops the notes.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
