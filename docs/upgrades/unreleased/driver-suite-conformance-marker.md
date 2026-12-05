---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The driver seam's 20 conformance tests moved into the test kit as suites marked `conformance('database:driver', …)`, and `tests/driver/` now runs them over the database the app hands in, under both drivers as before.

- New `packages/kit-testkit/src/conformance/index.ts` (`@testkit/conformance`): `conformance(contract, title, body)` returns a suite that runs `body` against whatever implementation is handed in, under `describe(title(implementation))`, and stamps each test's meta with the contract id (`contractOf(task)` reads it back). It is not a published plugin entry.
- New `packages/kit-testkit/src/conformance/database.ts` (`@testkit/conformance/database`): `describeDatabase`, `describeIdentitySeam` and `describeUnreachableDatabase`, each a function of a `DatabaseImplementation` (`driver`, `open`, `openUnreachable`, `migrate`, `env`, `config`, `platform`). The test bodies are the old ones, unchanged: same names, same count, same expectations.
- `apps/web/tests/driver/{driver,identity,unreachable}.test.ts` each call one suite with `databaseImplementation(process.env)` from the new `apps/web/tests/driver/implementation.ts` (`openDatabase` under the driver the environment selects; the unreachable database's per-driver address moved there from `unreachable.test.ts`).
- `apps/web/tests/config/driver-conformance.test.ts` scans the two suite files as well as `tests/driver/`, checks the implementation follows `DATABASE_DRIVER`, and keeps every `kitOnly` glob off the suite files. New `packages/kit-testkit/tests/config/conformance-marker.test.ts` proves the marker records its id and runs one suite over two implementations.
- `apps/web/tests/driver/CLAUDE.md`, `apps/web/src/db/CLAUDE.md`, `.claude/rules/kit/testing.md` and `docs/CONCEPTS.md` §4 say where the tests live now.

## How to apply

- Take the kit's `packages/kit-testkit/src/conformance/index.ts`, `packages/kit-testkit/src/conformance/database.ts`, `apps/web/tests/driver/implementation.ts`, `apps/web/tests/driver/{driver,identity,unreachable}.test.ts`, `apps/web/tests/config/driver-conformance.test.ts` and `packages/kit-testkit/tests/config/conformance-marker.test.ts`.
- If the copy added tests of its own to `tests/driver/driver.test.ts`, `identity.test.ts` or `unreachable.test.ts`, move them before taking the kit's files: into a new file in `apps/web/tests/driver/` that opens the database through `databaseImplementation(process.env).open()`, or into the matching suite in `packages/kit-testkit/src/conformance/database.ts` (written against the `database` argument). A test file of the copy's own in `tests/driver/` keeps running as before, under the same no-skip, no-branch rules.
- If the copy's `tests/driver/` tests read `process.env.DATABASE_DRIVER` or pick a per-driver URL at module level, move that into `implementation.ts` or keep it in the copy's own file: the guard allows setup, never a branching expectation.
- Take the kit's text in `apps/web/tests/driver/CLAUDE.md`, the "When you find a new divergence" steps in `apps/web/src/db/CLAUDE.md`, the `driver` project line in `.claude/rules/kit/testing.md`, and the §4 paragraph and Known gaps line in `docs/CONCEPTS.md`.

## Conflicts to expect

- `apps/web/tests/driver/driver.test.ts` → the copy's version has test bodies, the kit's a one-line call → move the copy's own tests out first (above), then take the kit's file.
- `apps/web/tests/config/driver-conformance.test.ts` → the copy may have widened its scan → keep the copy's additions beside the kit's `SUITES` list and the new implementation case.

## Verify

- `pnpm test driver` passes under `postgres`, and `GATE_SUITE_DRIVER=neon pnpm test driver` under `neon`, with the same test names as before the change (20 in the kit, plus the copy's own).
- `pnpm test config apps/web/tests/config/driver-conformance.test.ts packages/kit-testkit/tests/config/conformance-marker.test.ts` passes.
- `pnpm gate` passes.
