---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: [example-agent-summarize-text, example-agent-research-topic, example-agent-triage-research]
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./services/agents/kit-unit#createKitAgentsUnit
    change: compatible
---

## What changed

The example agents' prompts move out of the kit's prompt registry into each agent's own file, registered by the app's agent registry and carried into the prompt registry by the agents unit.

- `services/prompts.ts`: `CORE_PROMPT_REGISTRY` holds the kit's own seven prompts; `summarize-text`, `research-topic` and `triage-research` are gone from it.
- `services/agents/examples/<key>.ts` exports its prompt (`summarizeTextPrompt`, …), with the same key and text; `registry.ts` lists them in `AGENT_PROMPTS`.
- `createKitAgentsUnit(agents, prompts = {})` takes the app's agent prompts, and `src/kit.ts` passes `AGENT_PROMPTS`.
- The registry lists the three after the kit's seven (Settings → Prompts shows them in that order), still before every plugin's and domain's.
- `exampleAgentsUnit` (`packages/shared/src/ai/example-agents.ts`) declares `promptKeys`, so `RegistryPromptKey` still names the three.

## How to apply

- Take the kit's `services/prompts.ts`, `services/agents/kit-unit.ts` and `packages/kit-ai/tests/config/prompt-keys-registry.test.ts`.
- For each example agent the copy kept: take the kit's `examples/<key>.ts`, add its prompt to `AGENT_PROMPTS` in `registry.ts`, and add `promptKeys: CORE_AGENT_KEYS` to `exampleAgentsUnit`.
- A copy's own agent whose prompt it added to `CORE_PROMPT_REGISTRY`: move the entry beside the agent and list it in `AGENT_PROMPTS`.
- In `src/kit.ts`: `createKitAgentsUnit(agentDirectory, AGENT_PROMPTS)`.

## Conflicts to expect

- `packages/kit-ai/src/prompts/internal/registry.ts` → the copy removed an example agent's entry → take the kit's file.
- `apps/web/src/api/services/agents/registry.ts` → the copy's own agents → keep them, add `AGENT_PROMPTS`.

## Verify

- `pnpm test api packages/kit-ai/tests/api/ai-prompts.test.ts` passes, and Settings → Prompts lists the same prompts as before.
- `pnpm gate` passes.
