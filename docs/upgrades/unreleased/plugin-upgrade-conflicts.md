---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade <id> --apply` no longer stops with "Unexpected token" when a plugin package you edited conflicts with the release.

- The commands that read the source files wait while one holds conflict markers. The upgrade names those files and the commands to run once they are resolved, and exits 0.
- The migration it suggests has the plugin's version in its name, as the plugins' own notes do.

## How to apply

- Nothing to do. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm plugin list` is unchanged.
