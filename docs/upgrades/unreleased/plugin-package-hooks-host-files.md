---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin package may declare `claudeHooks` and `hostFiles` as a tree plugin does: `plugin add`
seeds its host files where absent and merges its hooks into `.claude/settings.json`, `upgrade`
replaces the hooks and seeds only an entry the release adds, `remove` takes the hooks out and
leaves the host files.

- `from` is a path in the package (a `seed/` folder): never `src/`, `scaffold/`, `skills/`,
  `tests/` or a manifest, and it must match a file the package ships; a hook must run a script
  its declared skill ships. Anything else refuses `add` and `upgrade` (`manifest`).
- Seeds are rendered as the scaffold is (the app's names, its formatter); the surface records
  them under `hostFiles`, outside `paths`.
- A package file never imports `@/`, so only the scaffold imports `@/host/<id>/…`: the assembly
  hands the engine what it reads there.
- `pnpm plugin convert` leaves a `host-seed` item per `hostFiles` entry: the host holds only the
  seeded copies (the app's), so the author copies the seeds in from the plugin's repository.

## How to apply

- Nothing to do in an app. A plugin package of the app's own that seeds files or runs a Claude
  Code hook declares them in its `plugin.json` and ships the seeds and the hook script.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts` passes.
- `pnpm plugin check` exits 0.
