---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The upgrader now treats `docs/design/**` as app-owned, preserving an app's design record during kit upgrades; `/rf-start` also documents that these are the only app-specific files allowed before `/rf-adapt`.

- `APP_OWNED_GLOBS` classifies direct and nested paths under `docs/design/` as app-owned.
- The upgrade planner leaves these files untouched, including when a kit release removes a matching path.
- `/rf-start` restricts pre-rename app-specific files to `docs/design/` and explains their app-owned classification.

## How to apply

- Keep app-specific design files under `docs/design/`; no migration or manual upgrade step is required.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
