---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` now reads a mount prefix written as a constant (`mounts: [[ISSUES_API_ROOT, router]]`), so a test requesting that path is sorted by where its router lives.

- Before, a `mounts` / `publicMounts` tuple whose prefix was not a string literal was skipped, and a test requesting the path was sorted by the default (`/api/<id>` and `/api/hooks/<id>` are scaffold).
- Now the prefix may be a `const` of the declaring file, or one imported from another file of the plugin (its shared contracts, an entry), followed through at most two imports or re-exports; a template literal or `+` of such constants counts too. A prefix it still cannot resolve (a call, a parameter) is skipped as before.
- Warnings only; the exit code is unchanged.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-sort.mjs` (`constantResolver`, `mountTable`).

## Conflicts to expect

None expected: the file is kit tooling a copy does not edit.

## Verify

A sorted plugin that mounts an engine router at `[QUERY_ROOT, queryRouter]` (with `QUERY_ROOT` imported from its shared contracts) gives no `test-sort` warning for an engine test that requests a path under `QUERY_ROOT`.
