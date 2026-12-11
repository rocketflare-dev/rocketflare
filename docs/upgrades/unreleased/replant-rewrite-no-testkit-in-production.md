---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's import rewriter never points an app's production code at the test kit, even when the test kit is the only public entry that exports a name.

- Before, a production file importing a kit name that 1.x keeps kit-internal, but that a test-kit fixture re-exports, was rewritten to `@testkit/fixtures/…`. The Worker build does not resolve that alias, and a fixture must not ship. Now that import is kept as it was and opened as an `internal` item: it says to check whether the 1.x idiom makes the use obsolete, and names the kit-internal module and file the name lives in. Tests and evals still import the test kit.

## How to apply

- Nothing to do in an app. The replant tooling lives in the kit repository.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-rewrite.test.ts` passes in the kit repository.
