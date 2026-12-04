---
breaking: true
migrations: []
areas: [ui, docs]
touches_surfaces: [feature-agents]
requires_surfaces: []
manual: true
---

## What changed

The UI assembly carries the app's contracts, handed in by `ui/kit.ts`, and the kit's agent, feature-flag and realtime readers parse with the slice they read through `useContracts()`.

- `createKitUi` takes a required `contracts` (`UiContracts`, the app's agent, feature and realtime slices) and the assembly carries it as `kitUi.contracts`. `ui/kit.ts` passes `contracts` from `@rocketflare/shared/contracts`. New in `ui/lib/kit-ui.tsx`: `useContracts()`, which throws `KitUiMissingError` with no provider, as `useKitUi()` does.
- `WebSocketProvider` takes `invalidationsFor` from `useContracts().realtime`, so `access.changed` still invalidates every unit's `realtimeRoots`.
- `hooks/useAgents.ts` parses every response with `useContracts().agents`. The `…QueryOptions` factories take the contracts as their first argument: `agentsQueryOptions(contracts)`, `agentRunsQueryOptions(contracts, filters)`, `agentRunRowQueryOptions(contracts, id)`, `agentRunQueryOptions(contracts, id)`. The exported constant `agentRunsResponseSchema` is now a function, `agentRunsResponseSchema(contracts)`.
- `hooks/useFeatureFlags.ts` parses with `useContracts().features`; `featureFlagsQueryOptions(contracts)` takes them.
- `RunsTable`'s agent filter lists `useContracts().agents.AGENT_KEYS`.
- Every other kit UI file names its types and generic schemas from `@rocketflare/shared/kit/<module>` (`kit/agents`, `kit/permissions`, `kit/features`, `kit/realtime`) instead of the composers. They are the same types. Pages may keep importing the composers.
- Tests: `testKitUi()` carries the kit's own contracts (no unit's agent, flag or realtime root); pass `contracts` for a block that parses one. Rationale: `docs/CONCEPTS.md` §20.

## How to apply

- Take the kit's `packages/kit-ui/src/kit-ui.tsx`, `ui/components/WebSocketProvider.tsx`, `ui/components/agents/RunsTable.tsx`, `ui/hooks/useAgents.ts` and `ui/hooks/useFeatureFlags.ts`, and the import-only changes in the kit's other `ui/components`, `ui/hooks`, `ui/lib` and `ui/stores` files.
- In `apps/web/src/ui/kit.ts`, import `contracts` from `@rocketflare/shared/contracts` and pass it to `createKitUi` as `contracts`.
- Where the copy's own code calls one of the `…QueryOptions` factories above, pass the contracts first: `useContracts()` in a component, or `kitUi.contracts` outside React. Where it reads `agentRunsResponseSchema`, call `agentRunsResponseSchema(contracts)`.
- A copy's own test that calls `createKitUi` passes `contracts` (`testKitUi().contracts`, or the app's). One that renders a reader outside `renderWithProviders` wraps it in `<KitUiProvider value={kitUi}>`.
- Take the kit's `packages/kit-testkit/src/kit-ui.ts`, `packages/kit-ui/tests/ui/kit-ui.test.tsx`, `packages/kit-ui/tests/ui/ui-contracts.test.tsx` and `packages/kit-ui/tests/ui/contracts-context.test.tsx`, `.claude/rules/kit/ui.md`, `apps/web/src/ui/CLAUDE.md`, `apps/web/src/ui/lib/CLAUDE.md`, `packages/shared/CLAUDE.md` and the `docs/CONCEPTS.md` §20 sentence.

## Conflicts to expect

- `apps/web/src/ui/kit.ts` → the copy's own quick links or settings tabs beside the new `contracts` line → keep them and add the line.
- `packages/kit-ui/src/hooks/useAgents.ts` → a copy that added a hook here keeps it and reads its schema from `useContracts().agents`.
- `packages/kit-ui/src/components/agents/RunsTable.tsx` → a copy that edited the filters keeps its edit and takes `AGENT_KEYS` from `useContracts()`.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/ui-contracts.test.tsx packages/kit-ui/tests/ui/contracts-context.test.tsx packages/kit-ui/tests/ui/kit-ui.test.tsx` passes.
- `pnpm dev`: `/agents` lists the app's agents, a plugin's and a domain's included, the runs filter offers them, and a run started there updates without a reload.
- `pnpm gate` passes.
