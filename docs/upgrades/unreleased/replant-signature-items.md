---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The import rewriter no longer calls a name "the copy's own" when 1.0 has it, and it no longer stays silent when the copy's callers depend on the copy's form of a kit name.

- The copy added a name to a kit module, and 1.0 now exports a name of its own under it. `FakeChatClient` and `replayRun` are examples: the copy added them to the 0.x test module, and 1.0's test kit ships its own. The rewriter used to report "the copy's own: move it". It now leaves a `signature` item (`import-signature` in the loop) that names 1.0's entry, because 1.0's signature may differ.
- The copy's barrel re-exported a kit name from another kit module, as `AgentToolContext` was from the plugin seam. That name now follows its kit module to the 1.0 entry and leaves no item.
- The copy changed a kit declaration's signature: a parameter, or an options type its head names. Each own file that imports the name now gets a `signature` item naming 1.0's entry. The edit item for the kit file may still close as obsolete. Before, nothing pointed at the callers, as with kit-evals' `agentHarness` and `chatHarness`'s `inspect`.
- Outside the web app (`apps/evals`, `apps/cli`), the rewriter imports the test kit by its package name, `@rocketflare/kit-testkit/<entry>`. Only the web app has the `@testkit/` alias.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-rewrite.test.ts` passes.
