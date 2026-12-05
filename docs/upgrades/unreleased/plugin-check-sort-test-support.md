---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` now sorts a test-support file (under a plugin's tests tree, defining no test) by the tests that import it, never by its folder alone.

- Before, a support file was judged as a test: under `scaffold.tests` it was flagged for requesting no route, and in the engine's tree its imports went unchecked, so a scaffold test could reach engine internals through a fixtures file with no warning.
- Now a support file is scaffold when only scaffold tests reach it (directly or through other support files) and engine when any engine test does; one no test imports (a fixture read from disk) keeps its glob's class. It is never flagged for requesting nothing. A scaffold support file imports the engine only through `entries`, as any scaffold file; an engine one may not import the scaffold.
- An engine test that depends on a support file placed under `scaffold.tests` is warned (`test-sort`): that file moves with the scaffold.
- Warnings only; the exit code is unchanged. A plugin whose scaffold tests reached the engine through a support file sees that as a new `scaffold-imports-engine` warning on the support file.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-sort.mjs` (`isTestSupport`, `testSupportClasses`, `sortProblems`).

## Conflicts to expect

None expected: the file is kit tooling a copy does not edit.

## Verify

In a sorted plugin, a support file under `tests/api/routes/support/` used only by scaffold tests, requesting nothing and importing only another support file, gives no warning; the same file importing a service past `entries` gives one `scaffold-imports-engine`.
