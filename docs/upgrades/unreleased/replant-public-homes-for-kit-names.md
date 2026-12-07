---
breaking: false
migrations: []
areas: [cli, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`plugin convert` and the replant's import rewriter now point a kit name at a public entry that exports it, and see a changed signature behind a kit barrel.

- `plugin convert` re-pointed a name that the SDK declares again under its own name (`AgentToolContext`, `export type AgentToolContext = …` in `@rocketflare/kit-sdk/ai`) to the kit module a plugin may not import, then left its own rewrite as `not-allowed`. It now takes the same name from a kit-sdk entry when no allowed entry exports that declaration.
- The rewriter's `signature` item missed a kit declaration whose signature the copy changed when the copy's code imports it through a kit barrel that re-exports it (the evals' `agentHarness` through `kit/index.ts`). It now compares the file the barrel takes the name from, and names that file.
- A name the copy added to a kit module and used there (a helper of its edit to that module, such as `isAppPath` or `toolResultLabel`) no longer gets "move it to an app file". The item says to re-make it with the edit in the package file 1.0 keeps the module as, exported, and to import it from that module's public entry (its candidate).
- `loop.md` says so.

## How to apply

- Take `packages/kit-tools`. The replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
- `pnpm test kit-only apps/web/tests/kit-only/replant-rewrite.test.ts` passes.
