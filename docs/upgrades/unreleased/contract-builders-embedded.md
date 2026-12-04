---
breaking: false
migrations: []
areas: [shared, docs]
touches_surfaces: [example-agent-summarize-text, example-agent-research-topic, example-agent-triage-research]
requires_surfaces: []
manual: false
---

## What changed

The shared contracts that embed an app's agent keys or feature keys are now built by the generic builders, so every shared file outside the unit lists, composers and their re-exports imports nothing app-owned.

- `buildAgentContracts(units)` (`packages/shared/src/kit/agents.ts`) also returns `agentInfoSchema`, `agentRunSchema` and every schema built on it, the run requests, bindable agents, stats and `agentRunTimelineSchema`; the run lifecycle, event schemas, `AgentMeta` and the stream constants are plain exports there.
- `buildFeatureContracts(units)` (`kit/features.ts`) returns the registry, every flag contract embedding `featureNameSchema`, and `evaluateFlag` / `evaluateFeatures` bound to it; the generic `evaluateFlagIn` / `evaluateFeaturesIn` take the registry as an argument, and `featureBucket` moved there.
- `roleSchema` and the packed-rule schemas moved to `kit/permissions.ts`; `kit/agent-timeline.ts` holds the timeline's entry schema.
- `ai/agents.ts`, `ai/agent-timeline.ts`, `features.ts` and `permissions.ts` are a builder call plus re-exports, with every name and type unchanged; `ai/agents.ts` also exports `agentRunTimelineSchema`.
- The example agents' input/output schemas moved to `ai/example-agents.ts`, beside their keys; `ai/agents.ts` re-exports them through `units.ts`.
- `src/kit/` exports the registered types (`AgentRun`, `AgentInfo`, `FeatureFlag`, `FeatureFlagEvaluation`…), and `shared-imports.test.ts` checks that no file outside the app side reaches a unit list. Rationale: `docs/CONCEPTS.md` §12.

## How to apply

- Take the kit's `packages/shared/src/kit/agents.ts`, `kit/agent-timeline.ts`, `kit/features.ts` and `kit/permissions.ts` as they are.
- Take the kit's `packages/shared/src/ai/agents.ts`, `ai/agent-timeline.ts`, `features.ts`, `permissions.ts`, `auth.ts`, `units.ts` and `plugins/api.ts` in `packages/shared/src/`.
- Move the example agents' schemas the copy kept (`summarizeText*`, `researchTopic*`, `researchCitation*`, `triageResearch*` and their `*_MAX_*` / `TRIAGE_ROUTES` constants) from the copy's old `packages/shared/src/ai/agents.ts` into `packages/shared/src/ai/example-agents.ts`, below `exampleAgentsUnit`, and delete from the `from '../units'` re-export in `ai/agents.ts` every name whose example agent the copy deleted.
- A copy that added its OWN agent's input/output schemas to `packages/shared/src/ai/agents.ts` moves them into `packages/shared/src/ai/example-agents.ts` and adds their names to the `from '../units'` re-export in `packages/shared/src/ai/agents.ts` (or declares the agent on one of its domains, `docs/ADAPTING.md` §3).
- A copy that edited a schema embedding `agentKeySchema` or `featureNameSchema` (a field added to `agentRunSchema`, `featureFlagSchema`…) makes the same edit inside `buildAgentContracts` in `packages/shared/src/kit/agents.ts` or `buildFeatureContracts` in `packages/shared/src/kit/features.ts`.
- A copy that edited `evaluateFlag` makes the edit in `evaluateFlagIn` in `packages/shared/src/kit/features.ts`.
- Take the kit's `packages/shared/type-tests/`, `apps/web/tests/config/shared-imports.test.ts`, `packages/shared/CLAUDE.md` and the `apps/web/src/api/services/agents/CLAUDE.md` "Adding an agent" line.

## Conflicts to expect

- `packages/shared/src/ai/agents.ts` → its body moved into `kit/agents.ts` and `ai/example-agents.ts` → keep the kit's file and move the copy's own schemas as the steps above say.
- `packages/shared/src/features.ts` → its body moved into `kit/features.ts` → keep the kit's file and move the copy's own edits into `kit/features.ts`.

## Verify

- `pnpm --filter @rocketflare/shared typecheck` passes (three programs).
- `pnpm test config apps/web/tests/config/shared-imports.test.ts packages/kit-core/tests/config/features.test.ts` passes.
- `pnpm gate` passes.
