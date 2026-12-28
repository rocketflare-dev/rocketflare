---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin list --available` marks a deprecated plugin and leaves out a retired one as soon as the plugin repository says so, without waiting for a plugin release.

- `pnpm plugin add <id>` warns about a deprecated plugin. A retired one is added only with its version, `<id>@X.Y.Z`

## How to apply

Nothing.

## Conflicts to expect

None.

## Verify

- `pnpm plugin list --available` shows `global-search` under "Deprecated" and no `connectors`
