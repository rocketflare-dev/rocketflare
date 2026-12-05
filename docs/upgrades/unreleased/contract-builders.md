---
breaking: false
migrations: []
areas: [shared, api, docs]
touches_surfaces: [example-agent-summarize-text, example-agent-research-topic, example-agent-triage-research]
requires_surfaces: []
manual: false
---

## What changed

The shared contracts' closed sets are now built by generic builders in `packages/shared/src/kit/` that import nothing app-owned, called by the five composers with the app's unit tuple, which `units.ts` also registers once for types.

- `packages/shared/src/kit/` holds the core job payloads and variants, the core flags and subjects, the realtime event schemas, and `buildJobSchemas`, `buildAgentContracts`, `buildFeatures`, `buildRealtime`, with `…From<U>` types and a `KitRegistry` (`registry.ts`).
- `jobs.ts`, `ai/agents.ts`, `features.ts`, `permissions.ts` and `realtime.ts` call the builders with `CONTRACT_UNITS` and export the same names; every union is unchanged.
- `CORE_AGENT_KEYS` moved to `packages/shared/src/ai/example-agents.ts` as a unit (`exampleAgentsUnit`); `ai/agents.ts` re-exports it.
- `agentKeySchema` is a refined `z.string()` (`Unknown agent`) instead of `z.enum`, so `AGENT_KEYS` may be empty; `AGENT_KEYS` is typed `readonly AgentKey[]`. Nothing derives JSON Schema from it.
- `packages/kit-core/src/jobs/internal/consumer.ts` gains `dispatchJobMessage(message, host)`, which takes the envelope schema and handler table as arguments; `processJobsBatch` is unchanged for callers.
- The shared package's `typecheck` also compiles `src/kit/` alone and against a fixture registry (`tsconfig.kit*.json`, `type-tests/`); `shared-imports.test.ts` adds the two import rules. Rationale: `docs/CONCEPTS.md` §12.

## How to apply

- Take the kit's `packages/shared/src/kit/` folder, `packages/shared/src/ai/example-agents.ts`, `packages/shared/type-tests/`, `packages/shared/tsconfig.kit.json` and `packages/shared/tsconfig.kit-fixture.json` as they are.
- Take the kit's `packages/shared/package.json` `typecheck` script, which runs `tsc` three times.
- Take the kit's `packages/shared/src/units.ts`: it keeps `SHARED_UNITS`, `sharedUnits` and `sharedDomainIds` and adds `CONTRACT_UNITS` and the `declare module './kit/registry'` block. If the copy deleted every example agent, delete `exampleAgentsUnit` from `CONTRACT_UNITS` and delete `ai/example-agents.ts` instead.
- Take the kit's `jobs.ts`, `features.ts`, `permissions.ts`, `realtime.ts` and the top of `ai/agents.ts` (through `export type AgentKey`) in `packages/shared/src/`. A copy that added its OWN job variant, core flag, core subject or realtime invalidation to one of those files moves that line into the matching `packages/shared/src/kit/` file (`CORE_JOB_VARIANTS` and its payload schema to `kit/jobs.ts`; `CORE_FEATURES` and `CORE_FEATURE_FLAGS` to `kit/features.ts`; `CORE_SUBJECTS` to `kit/permissions.ts`; the event type and its roots to `kit/realtime.ts`), or better, declares it on one of the copy's own domains (`jobs`, `features`, `subjects`, `realtimeRoots` in `packages/shared/src/<domain>/index.ts`).
- A copy that added its own agent key to `CORE_AGENT_KEYS` in `packages/shared/src/ai/agents.ts` moves that key into `CORE_AGENT_KEYS` in `packages/shared/src/ai/example-agents.ts`, or declares it as `agentKeys` on the domain that owns the agent.
- Take the kit's `packages/shared/src/plugins/types.ts`: `JobVariant` and `DeclaredBy` are now re-exported from `../kit/units`, and `FeatureDefinition` is imported from `../kit/features`.
- Take the kit's `packages/kit-core/src/jobs/internal/consumer.ts`. A copy that edited `processMessage` keeps its edit inside the `openSession` / `dropReason` / `finish` callbacks `processMessage` now passes to `dispatchJobMessage`.
- In `.rocketflare.json`, change each `packages/shared/src/ai/agents.ts#CORE_AGENT_KEYS` registry entry to `packages/shared/src/ai/example-agents.ts#CORE_AGENT_KEYS`, and add `"packages/shared/type-tests/**"` to `core` after `"packages/shared/*"`.
- Code that read the shape of `agentKeySchema` as an enum (`.options`, `.enum`) reads `AGENT_KEYS` instead; code that asserted the zod issue code `invalid_value` for an unknown agent key asserts the message `Unknown agent`.
- Take the kit's `apps/web/tests/config/shared-imports.test.ts` and `packages/kit-core/tests/config/jobs-dispatch.test.ts`.

## Conflicts to expect

- `packages/shared/src/{jobs,features,permissions,realtime}.ts` → their bodies moved into `src/kit/` → keep the kit's file and move the copy's own lines as the steps above say.
- `packages/shared/src/ai/agents.ts` → the head (keys and `agentKeySchema`) is three lines now → keep the copy's own schemas below it.

## Verify

- `pnpm --filter @rocketflare/shared typecheck` passes (three programs).
- `pnpm test config apps/web/tests/config/shared-imports.test.ts packages/kit-core/tests/config/jobs-dispatch.test.ts` passes.
- `pnpm gate` passes.
