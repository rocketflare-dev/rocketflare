---
breaking: false
migrations: []
areas: [plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`docs/plugin-api.md` and `.claude/rules/kit/plugin-ui.md` disagreed on `@rocketflare/shared`. The first said a plugin never imports it. The second listed it among a plugin UI entry's allowed runtime imports. Both now give the rule the code applies. An app-owned plugin package may depend on the app's `@rocketflare/shared`, because the package-boundary lint allows it. A published plugin never does, because its contracts are its own `contracts` entry.

## How to apply

- Nothing to change in code. An app that edited `.claude/rules/kit/plugin-ui.md` takes the new wording by hand.

## Conflicts to expect

- None.

## Verify

- `node packages/kit-tools/bin/plugin-api-doc.mjs --check` passes.
