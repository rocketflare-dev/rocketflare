---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The decision behind 1.0 is recorded in `docs/CONCEPTS.md` §13: kit packages in `packages/kit-*` (vendored source the app may edit, which an upgrade merges), and a scaffold (the routes, pages and assembly files) that the app owns. It also fixes four words the kit's documents now use one way:

- **example**: demo content an app deletes or replaces (the example domains, agents and CLI commands, `example-feature`, a plugin's sample data).
- **scaffold**: files copied into the app that the app owns and edits (the kit's routes and pages, and a plugin's).
- **surface**: only a replaceable part listed in `.rocketflare.json` that the upgrader ports or skips.
- **public API**: the names a kit package exports (`docs/KIT-API.md`).

`docs/ADAPTING.md` §0 gains a short paragraph on examples and scaffold. Kit guidance that called a route "an example", or the plugin API "the surface", now says scaffold or plugin API. No code, identifier, file name or manifest key changed.

## How to apply

Nothing to run. The kit's documents and guidance files are replaced whole on upgrade. If your own guidance (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`) calls the kit's routes and pages "examples", you may change the word to "scaffold" so it matches.

## Conflicts to expect

None: the changed files are kit guidance, replaced whole. `docs/ADAPTING.md` is scaffold like them: replaced while you have not changed it.

## Verify

- `grep -n "D45" docs/CONCEPTS.md` finds the decision in §13.
