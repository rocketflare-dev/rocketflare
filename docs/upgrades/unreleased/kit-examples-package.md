---
breaking: false
migrations: []
areas: [api, ui, shared, cli, docs]
touches_surfaces:
  - example-hr
  - example-sales
  - example-agents
  - example-agent-summarize-text
  - example-agent-research-topic
  - example-agent-triage-research
requires_surfaces: []
manual: false
exports:
  - row: kit-evals/.#agentHarness
    change: compatible
  - row: kit-sdk/./plugin-types#UiPlugin
    change: compatible
  - row: kit-testkit/./fixtures/cli#CommandTestOptions
    change: compatible
---

## What changed

The kit's examples move into a package, `@rocketflare/kit-examples`, that no app wires; `pnpm examples add <id> --apply` copies one in as the app's own domain, and the three example agents become one domain, `example-agents`.

- `packages/kit-examples` holds `example-hr`, `example-sales` and `example-agents`; `pnpm examples list` shows which the app added, `pnpm examples remove <id> --apply` takes one out.
- The example agents' keys are now `example-agents.summarize-text`, `example-agents.research-topic` and `example-agents.triage-research`. The app's agent registry, run forms, output views, `packages/shared/src/ai/example-agents.ts` and the seed's `exampleAgents` ship empty.
- A domain or a plugin gives its agents' output views through `UiPlugin.agentOutputs`; `AgentOutput` and `AgentOutputProps` come from `@rocketflare/kit-sdk/ui-wiring`, and `Markdown`, `Citation` and `useCitationSources` from `@rocketflare/kit-sdk/ui-kit`.
- `kit:upgrade` never deletes a file under an example's paths in `packages/kit-tools/kit.json`: a kept `example-hr` or `example-sales` is the app's own domain.
- Home's starter agent is the first registered agent the user can start.
- A document an agent ingests through the SDK (`source` `agent:<key>`) is trusted as `agent`, no longer `integration`.
- `agentHarness(key, agents?)` takes the agents as an optional second argument; `commandTestContext`'s `contracts` is optional.
- `pnpm map start --app`: the setup ticket is the rename only.

## How to apply

- This release drops the kit's example agents from the app (their untouched files deleted, their lists emptied): to keep them, add them back as a domain with `pnpm examples add example-agents --apply`, and take the step it prints for the seed's `exampleAgents` (the demo's recorded runs). Their old runs, prompt overrides and model choices are rows in `agent_runs`, `agent_run_events`, `prompt_overrides` and `agent_models` under the keys `summarize-text`, `research-topic` and `triage-research`: no code reads them now, so delete them or leave them. <!-- applies: exists apps/web/src/api/services/agents/examples/; done: apps/web/src/app.ts exampleAgents -->
- In `apps/web/src/api/services/agents/registry.ts`, delete any `CORE_AGENTS` or `AGENT_PROMPTS` entry for `summarize-text`, `research-topic` or `triage-research`, and its import from `./examples/`; do the same for the keys in `packages/shared/src/ai/example-agents.ts`, `apps/web/src/ui/pages/agents/forms/index.ts` and `apps/web/src/ui/pages/agents/outputs/index.ts`. <!-- applies: edited apps/web/src/api/services/agents/registry.ts -->
- Import `AgentOutput` and `AgentOutputProps` from `@rocketflare/kit-sdk/ui-wiring` in the app's own output views: `apps/web/src/ui/pages/agents/outputs/types.ts` is gone. <!-- applies: grep apps/web/src/ui/pages/agents/** from '\./types' -->
- In `apps/web/src/ui/pages/agents/outputs/index.ts`, import `AgentOutput` and `AgentOutputProps` from `@rocketflare/kit-sdk/ui-wiring` instead of `./types`, which the upgrade deletes: an app that edited this file (removing the example agents does) gets the kit's version only as a suggestion, and its typecheck fails until then. <!-- applies: edited apps/web/src/ui/pages/agents/outputs/index.ts; done: apps/web/src/ui/pages/agents/outputs/index.ts kit-(sdk/ui-wiring|ui/components/agents/outputs/types) -->
- Code of the app's that imports an example agent's schema (`summarizeTextInputSchema`, `RESEARCH_TOPIC_MAX_CHARS`, `TRIAGE_ROUTES` and the like) from `@rocketflare/shared/ai/agents` or `@rocketflare/shared/ai/example-agents` imports it from `@rocketflare/shared/example-agents/index` once `pnpm examples add example-agents --apply` has copied it, or keeps its own copy. <!-- applies: grep ** (summarizeText|researchTopic|triageResearch|researchCitation)(Input|Output)?Schema|SUMMARIZE_TEXT_MAX_CHARS|RESEARCH_TOPIC_MAX_|TRIAGE_RESEARCH_MAX_CHARS|TRIAGE_ROUTES -->
- A kept `example-hr` or `example-sales` stays as it is, the app's own domain, with no migration. The package's copy keeps its routes thin (the checks are in `leave-actions.ts` and `lead-actions.ts`); compare with `packages/kit-examples/src/example-hr/` and `packages/kit-examples/src/example-sales/` to take that over. One file of a kept `example-sales` is not kept: `apps/web/tests/ui/example-sales-chat-card.test.tsx`, which the upgrade deletes when the app left it untouched; the package's version is `packages/kit-examples/tests/example-sales/ui/chat-card.test.tsx`. <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/api/services/agents/registry.ts`, `apps/web/src/ui/pages/agents/forms/index.ts`, `apps/web/src/ui/pages/agents/outputs/index.ts`, `packages/shared/src/ai/example-agents.ts`, `apps/web/scripts/seed.ts` → the example agents' entries and imports removed, the lists empty → keep the app's own entries, drop the three example keys.

## Verify

- `pnpm examples list` shows each example as the app intends: added, or not added.
- `pnpm gate` passes.
