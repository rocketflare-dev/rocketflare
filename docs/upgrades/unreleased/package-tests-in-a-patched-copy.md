---
breaking: false
migrations: []
areas: [tests, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Four of kit-tools' own tests asserted facts about the kit repository, so they failed in an app that patched or ejected kit-tools. Each now reads the app's own facts or has moved to the kit-only tests. `kit:verify` also names each patched package and how many files its patch adds.

- `packages/kit-tools/tests/config/gate.test.ts`: the test-ports case reads the checkout's `apps/web/docker-compose.test.yml` and `.env.test` and holds only that they agree. The case expected :5433 / :4433. The kit's defaults are pinned in a kit-only test now.
- `packages/kit-tools/tests/config/replanted.test.ts`: the role phase's reading over the checkout now expects the checkout's own `replanted.legacyRole`, which is none unless the app was replanted. It expected none.
- `packages/kit-tools/tests/config/units-lib.test.ts`: the case "names every top-level module of a domain root in `KIT_ROOT_NAMES`" is kit-only now. A copy's `apps/web/src/` also holds the app's own code, such as the `apps/web/src/<slug>/` folder a replant writes.
- `packages/kit-tools/tests/config/verify.test.ts`: the "over this checkout" count adds the files a saved patch adds and subtracts the ones it deletes. Before, a patch that added a file to a package failed the count by one. A new case shows a file a patch adds is counted and checked against the patch.
- `kit:verify` (`packages/kit-tools/src/upgrade/verify-lib.mjs`): it already checked a file a patch adds against the patch. The check is unchanged. A clean report now prints one line per patched package, for example `kit-core: patched, the release plus patches/kit-core.patch (328 files, 1 file of them added by it)`, and the JSON report's patched packages carry `added`.

## How to apply

- Take the kit packages as released. An app that patched or ejected kit-tools has its own copies of the four test files. Take the kit's versions, or make the same changes by hand.
- A test the app wrote in a patched or ejected package's `tests/` that reads the repository should read the app's facts in the same way: ports from the compose file, `replanted` from `.rocketflare.json`, file counts as the patches leave them.

## Conflicts to expect

- `packages/kit-tools/tests/config/{gate,replanted,units-lib,verify}.test.ts` in an app that patched kit-tools → the patch may not apply over the new text → take the kit's file and keep the app's own cases.

## Verify

- `pnpm kit:verify` is clean, with one line per patched package.
- `pnpm gate` passes, including in an app that patches kit-tools, kit-core or kit-agents (their tests join the gate).
