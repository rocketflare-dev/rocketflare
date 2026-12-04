---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade` takes `--rehearse <path|url>` to rehearse an unpublished release.

- `--rehearse <path|url>` (upgrade only) reads the releases from another repository through a mirror of its own: the recorded `repo` is never rewritten, the plan says `(rehearsal)`, and the stamp's history entry carries `rehearsal: <source>`. Without it, the upgrader reads only the recorded `repo`, as before.

## How to apply

Take `packages/kit-tools/bin/plugin.mjs` (`parseArgs`, `cmdUpgrade`, `main`). Nothing to run.

## Conflicts to expect

None.

## Verify

`pnpm plugin upgrade <id> --to <branch> --rehearse <path to a checkout of the plugin's repository>` prints a plan marked `(rehearsal)` and leaves the recorded `repo` unchanged.
