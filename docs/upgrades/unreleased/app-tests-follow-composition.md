---
breaking: true
migrations: []
areas: [tests, seed, examples, docs]
touches_surfaces: [example-agent-summarize-text]
requires_surfaces: []
manual: true
replant: true
---

## What changed

The app's own tests assert over the units the app composes, so a copy without chat, knowledge or both passes them.

- New public test kit entries: `@rocketflare/kit-testkit/fixtures/composition` (`composedUnits()`, `composes(unitId)`, read from the unit list the app hands the test kit) and `fixtures/bindings` (the Worker bindings' fakes: `createTestEnv`, `stubs`, `testRuns`, `MemoryR2Bucket`, the execution context).
- `conformance(id, title, body, { unit })`: a suite that names its unit runs only when the app composes it. Every route suite names its kit unit (`route:chat` is `kit:chat`, `route:documents` and `route:knowledge` are `kit:knowledge`). `whenComposed(unit, body)` gates one case (the database suite's retrieval case).
- The roles suite seeds and probes documents only when `kit:knowledge` is composed. The groups suite's delete case accepts a host whose `restrictTo` answers `false` (nothing a group controls is composed).
- `CoreUnit.platformReadTables`: a unit declares the tables every organisation may read; the knowledge unit declares `documents` and `chunks`, and `rls-coverage` holds the live policies to the composed units' declarations.
- App tests changed: `route-conformance` (its `answer` seed rates an agent run without chat; `restrictTo` answers `false` without knowledge), `rls-coverage`, `tool-egress` (the report's tools equal the tools the units offer), `example-sales/api/prompt-visibility` (a core prompt read from the list).
- `example-agent-summarize-text` requires `feature-knowledge` (it ingests its summary), so removing knowledge removes it too.
- The seed library's `runSeed` takes `composedUnits` (`kit.units`); `--demo` writes conversations and documents only when their units are composed.
- No file under `apps/` may import a kit-internal module (`@rocketflare/kit-*/…/internal/…`); the kit repository keeps a shrinking baseline of the app tests that still do.

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release. Replant onto 1.0. In an app test, read a unit's presence with `composes('kit:knowledge')` rather than assuming it; import `createTestEnv` and friends from `@rocketflare/kit-testkit/fixtures/bindings`. Pass `composedUnits: kit.units` to `runSeed` in `apps/web/scripts/seed.ts`.

## Conflicts to expect

None for a replanted copy. A copy that kept `example-agent-summarize-text` and removes `feature-knowledge` is asked to name the example in the same `pnpm examples remove` call.

## Verify

- `pnpm gate` passes.
- `pnpm examples remove feature-chat --apply`, then the migration it names: `pnpm gate` passes.
