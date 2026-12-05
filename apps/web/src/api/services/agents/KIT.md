# The app's agents

This folder holds the app's own agents, which the app owns and edits. The runtime that executes
them, every `ctx` primitive and the rules for writing an agent's `run()` are kit code, in
`@rocketflare/kit-agents`: read `packages/kit-agents/README.md`, then
`packages/kit-agents/src/runtime/README.md`. How agents work and their known gaps:
`docs/CONCEPTS.md` §9.

| File | What |
|---|---|
| `registry.ts` | **The app's list, not kit code.** `AGENTS: Record<AgentKey, AgentDefinition>` (`CORE_AGENTS`, the examples, plus every installed unit's agents), `AGENT_PROMPTS` (the examples' prompts) and `agentDirectory = createAgentDirectory(AGENTS, unitOfAgent)`. No kit file imports it (`apps/web/tests/config/agent-directory.test.ts`): a route, a script, `apps/web/src/kit.ts` (into the agents unit, `createKitAgentsUnit(agentDirectory, AGENT_PROMPTS)`) or the app's `apps/web/src/plugins/api/index.ts` (the plugin API members that need no context) hands `agentDirectory` in |
| `examples/summarize-text.ts` | single-call: exclusive, one terminal tool through `callStructuredTool`, an optional `ingestText` when `input.index` |
| `examples/research-topic.ts` | agentic: `runToolLoop` over `[...ctx.tools, submit_answer]` with `resume` / `onCheckpoint`, `journal: ctx.journal` AND `admission: ctx.admission`, `ctx.checkCancelled()` in `onStep` and `signal: ctx.signal`, each `onEvent` an event row; `seen` is rebuilt from the FINAL transcript (`rehydrateSeen(loop.messages)`), because a journal-served result emits no event. Ending without the terminal call is salvaged by `meta.policy` (`onExhaustion: 'final-answer'`); citations are filtered to the ids the tools returned, so a hallucinated id is dropped |
| `examples/triage-research.ts` | decisions, and the one NON-exclusive (batchable) example: one `search_knowledge` frozen by `ctx.once('triage:search')`, `ctx.decide.sift('relevant', …)`, `ctx.decide('answerable', …)`, then CODE routes: low confidence runs `research-topic`'s body on its own prompt, P(yes) < 0.5 answers "not covered" with no model call, else one forced answer under `ctx.once('triage:answer', fn, { replay: 'rerun' })` |

The three examples are demo content: an app keeps, edits or deletes them (`pnpm examples`). Their
forms and outputs are `apps/web/src/ui/pages/agents/forms/` and `apps/web/src/ui/pages/agents/outputs/`.

## Adding an agent

1. Its key in `CORE_AGENT_KEYS` and its input and output schemas, both in
   `packages/shared/src/ai/example-agents.ts` (a domain's agent: in the domain's contracts).
2. `examples/<key>.ts`: its definition and its prompt, with types from
   `@rocketflare/kit-agents/definition`.
3. An entry in `CORE_AGENTS` and one in `AGENT_PROMPTS` in `registry.ts` (`docs/ADAPTING.md` §3).
   No migration. (`AGENT_KEYS` / `AGENTS` are those plus every installed plugin's and domain's.)

A plugin adds its agents through `ServerPlugin.agents`, a domain through its unit; neither edits
this folder.

## Rules

- **Kit code never imports `registry.ts`.** A kit service takes `agents: AgentDirectory` and its
  caller passes `agentDirectory` on; a test hands in `agentDirectory` or a hand-built directory
  (`createAgentDirectory`, `packages/kit-testkit/src/internal/agent-directory.ts`).
- **Write an agent by the runtime's rules:** side effects behind `ctx.once`, stable ask keys, every
  loop with `admission: ctx.admission` and a resumable one with `journal: ctx.journal`, usage left
  to the meter, and a `meta.version` bump when a top-level key moves
  (`packages/kit-agents/src/runtime/README.md`).
- **Routes enqueue, never run:** never call an agent's `run()` from a route.
- **Model options are declared, never implied:** an agent whose data must not be kept by the
  provider or the traces declares `meta.modelCall: { privacy: 'strict' }` (and `requireConfigured:
  true` to refuse the platform's own model); a single loop, structured call or decision passes the
  same fields itself. Strict refuses Workers AI and deletes the run's journal at settle, so the run
  cannot be replayed from it (`docs/CONCEPTS.md` §9, "Per-call model options").
