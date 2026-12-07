---
breaking: false
migrations: []
areas: [plugins, scripts, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

A plugin package's release may now lay files only in the plugin's own folders and name only its own package, and the plans say what a release runs.

## What changed

- A plugin release's scaffold lands only under `apps/web/src/plugins/<id>/`, `apps/web/tests/plugins/<id>/` and `apps/cli/src/plugins/<id>/`. A release naming any other path (a workflow, a hook, a script, another unit's folder, a file the app already has) is refused by `plugin add`, `plugin upgrade`, `kit:verify` and the release builder.
- Its `package.json` name must be `@<scope>/plugin-<id>`, equal to its `release.json`'s, and no package or dependency the app already has. `scaffold.assembly` files must be plain paths the release ships in those folders. `plugin.json` may say `format: 1` (a newer one is refused), and no manifest string or path may hold a control character.
- `add` and `upgrade` plans say that a release is its author's code, show each `package.json` script pnpm will run, and list the third-party dependencies the package brings. `remove` lists git-ignored files it deletes with the package folder.
- A plugin installed from a release is still treated as installed, not the app's own, while its `.rocketflare.json` surface says so, even with its `release.json` and lock row both gone.
- The API comparison counts what a release's code imports, not only what its `uses` declares, and calls every member of a missing kit subpath missing.
- A later release may hold a `signatures/` folder beside its package (unlisted, never installed), and an export subpath this kit does not wire is a `plugin check` warning, not a failure.
- `plugin upgrade` of a plugin copied as files to its package major still refuses, now listing the files you changed since its release (diffs under `.upgrade/plugins/<id>/to-package/`), where each one lives in the package, and whether `db:generate` should emit anything.

## How to apply

Nothing to do. A plugin package installed before this change keeps working; a release that breaks one of the rules above is refused with the rule named.

## Conflicts to expect

None: the change is inside `packages/kit-tools`.

## Verify

`pnpm kit:verify` is clean, and `pnpm plugin check` passes for every installed plugin.
