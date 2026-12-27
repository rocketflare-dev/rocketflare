---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin add` refuses, before it writes anything, an id the app already uses for a plugin of its own.

- A plugin wired into the barrels by hand and not recorded in `.rocketflare.json` was not seen: a second entry was written and typecheck failed after it. The refusal lists the lines and says how to keep either plugin, or both.
- For a recorded plugin the app wrote itself, the refusal no longer advises `pnpm plugin upgrade`, which cannot move it.

## How to apply

- Nothing to do. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm plugin list` is unchanged.
