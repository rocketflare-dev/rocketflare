---
breaking: false
migrations: []
areas: [config, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Merging a pull request no longer runs the whole gate a second time on `main` when the merged files are exactly those its own CI run passed.

- A passing `ci.yml` run keeps a record named after the git tree it checked, for 7 days; a push whose tree has one skips `pnpm gate` and still scans for secrets.
- Merge, squash and rebase all count, because the files are compared and not the commits.
- When `main` had moved, when no record can be read, and when the job is run again by hand, the gate runs as before.

## How to apply

- Give the `ci` job in `.github/workflows/deploy.yml` `actions: read` beside `contents: read`: `ci.yml` asks for it now, and a deploy that calls it without fails to start. <!-- applies: edited .github/workflows/deploy.yml -->

## Conflicts to expect

- `.github/workflows/ci.yml` → the gate step has a condition, with a step before it and one after → take the kit's file, and add the app's own steps back.

## Verify

- The `CI` run on `main` after the next merge says "the gate is not run again" in its summary.
- `pnpm gate` passes.
