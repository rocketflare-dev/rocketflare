---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin package's typecheck errors now open on the package that owns each file.

- A package's `tsc` reaches into the sources of a plugin package it depends on. The plugins step opened the dependency's errors as the importer's `plugin-check` item. Once the dependency was fixed, no item held the importer's real error. Now each error goes to the item of the plugin package that owns the file. That package's own item is joined, or opened when it has none, and the importer opens no item for errors that are not its own.
- When `done` or `done --batch` closes a change to a plugin package, the app's plugin packages that depend on it typecheck again. Each importer's own errors in files no open item holds open a `plugin-check` item, and `done` names it. Errors in a file another open item holds are printed on that item.
- That re-check routes an importer's errors in another plugin package's files the same way, as the plugins step does. It used to keep only the importer's own errors, so an error the close left in the dependency's own file (a broken signature the importer's `tsc` reports there) was dropped. It now opens or joins an item of the package that owns the file.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
