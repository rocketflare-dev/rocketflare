---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin may bring an app of its own, such as a phone app, in a folder of `apps/` named for the plugin.

- `pnpm plugin add`, `upgrade` and `remove` treat `apps/<id>/` as they do the plugin's other scaffold: the app edits it, and an upgrade merges.
- An install or upgrade refuses when the app already has a folder of that name, and `remove` never takes one the plugin did not bring.
- That app may import its own plugin's subpaths, as the plugin's other scaffold may.
- `web`, `cli` and `evals` are no longer plugin ids: they are the kit's app folders.

## How to apply

- Rename a plugin of the app's own whose id is `web`, `cli` or `evals`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm plugin list` names every installed plugin as before.
- `pnpm gate` passes.
