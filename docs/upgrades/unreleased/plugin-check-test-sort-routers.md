---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check`'s `test-sort` warning now knows every path a plugin serves, its `apiPrefixes` included, and decides whether a route is scaffold by the file its router is declared in.

- Before, only `/api/<id>` and `/api/hooks/<id>` were the plugin's own, so a test driving a route under an `apiPrefixes` entry (`/cubejs-api`) was always sorted engine, whatever served it.
- Now `mountTable` (`packages/kit-tools/src/plugins/plugin-sort.mjs`) reads the plugin's `mounts` / `publicMounts` tuples written as a literal path and a router name, follows the name to the plugin file it is imported from, and takes that file's class. The longest prefix wins, so an engine router mounted under `/api/<id>/query` is engine while `/api/<id>` stays scaffold.
- A prefix no literal tuple mounts (`/api/<id>`, `/api/hooks/<id>`, an `apiPrefixes` entry) is scaffold by default, as before.
- Warnings only; the exit code is unchanged.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-sort.mjs` and `packages/kit-tools/src/plugins/plugin-sort.d.mts`.

## Conflicts to expect

None expected: the files are kit tooling a copy does not edit.

## Verify

`pnpm plugin check` gives no `test-sort` warning for an engine test that requests a route whose router the engine's index mounts from an engine file.
