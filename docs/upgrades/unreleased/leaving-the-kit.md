---
breaking: false
migrations: []
areas: [scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
replant: true
---

## What changed

An app that ejects every kit package has left the kit: the guard stops steering scaffold edits and the update check stops offering releases, by themselves.

- `pnpm kit:own --all eject --reason "…" --apply` (or ejecting the last sealed package) ends with one line saying the app has left the kit; `release` on any package brings steering and the update check back.
- The guard still refuses hand edits to generated files in such an app.
- `kit:verify` says "every kit package is ejected … this app has left the kit" instead of "clean, every sealed package is release …", and lists the ejected packages together.
- Package tests that only held in the kit now hold in an app that owns the package: kit-core's config test reads the app's name from `src/brand.ts`, and the guard's pin of the kit's route files is a kit-only test.

## How to apply

Nothing to port: 1.0 is the replant release, and a replanted app has the new behaviour.

## Conflicts to expect

None.

## Verify

- In an app with every package ejected, `pnpm kit:verify` prints "this app has left the kit" and exits 0.
- `pnpm gate` passes.
