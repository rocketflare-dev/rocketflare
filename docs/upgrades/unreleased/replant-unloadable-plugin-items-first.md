---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin item that leaves a package whose modules do not load is now served before any item whose `done` runs tests.

- An open `plugin-convert-left` left an `@/` import in a package's `src/`, and Vite's package-boundary transform threw for it. Every ui and api test then failed, so every earlier `done` that ran tests was refused. `next` and `next --all` now put such items before the first item whose `done` runs tests: a package edit, a role or route change, or a stylesheet. That covers a `plugin-convert-left` other than a self-path, a `plugin-rewrite`, and a plugin not converted or added yet. `next --all` says why.
- When a `done` or `done --batch` test run fails only because another open item's file does not load, the failure is attributed to that item. That is a transform error, or a module Vite could not load or resolve. It is recorded as `--tests-failing` would record it, naming the item and the file.
- It is attributed only when every failure is explained by a load error. A test that ran and failed (`FAIL file > test`, an assertion) never is, and a test file that failed to load is explained only when its own error names a file another open item holds. A run with an assertion failure beside the unloadable file was once wholly attributed to the other item; it is now refused as the change's own. `done --batch` attributes each failing test file to the decisions whose tests select it, not the whole run, so a `"tests-failing"` reason covers only the files it is attributed to.
- While another item is `doing` with uncommitted changes, `next --id <x>` now shows the item to read. It takes nothing, where it used to refuse.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
