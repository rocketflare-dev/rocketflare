# The app's agents

The app's own agents and its agent list (`registry.ts`). The runtime and the rules for an agent's
`run()` are kit code: `packages/kit-agents/README.md`, then
`packages/kit-agents/src/runtime/README.md`. The three `examples/` are demo content (`pnpm
examples`): `research-topic.ts` is the model for an agentic loop, `triage-research.ts` for
decisions.

## Adding an agent

1. Its key in `CORE_AGENT_KEYS` and its input and output schemas in
   `packages/shared/src/ai/example-agents.ts` (a domain's agent: in the domain's contracts).
2. Its definition and prompt in a file here, typed from `@rocketflare/kit-agents/definition`.
3. An entry in `CORE_AGENTS` and one in `AGENT_PROMPTS` in `registry.ts`. No migration.

A plugin adds its agents through `ServerPlugin.agents`, a domain through its unit; neither edits
this folder.

## Rules

- **Kit code never imports `registry.ts`.** A kit service takes `agents: AgentDirectory` and its
  caller passes `agentDirectory` on (`packages/kit-agents/tests/config/agent-directory.test.ts`).
- **Routes enqueue, never run:** never call an agent's `run()` from a route.
- **Model options are declared, never implied:** an agent whose data must not be kept by the
  provider or the traces declares `meta.modelCall: { privacy: 'strict' }` (and `requireConfigured:
  true` to refuse the platform's own model). Strict refuses Workers AI and deletes the run's
  journal at settle, so the run cannot be replayed (`docs/CONCEPTS.md` §9, "Per-call model
  options").
- **Reasoning is set by level, never by vendor field:** an agent that needs more (or less)
  thinking declares `meta.modelCall: { reasoning: 'deep' }` for every call, and one step sets its
  own on the call (`ctx.ai.structured(…, { reasoning: 'light' })`, a tool loop's or a decision's
  options), which wins for that call. `'off' | 'light' | 'standard' | 'deep' | 'max'`; each model
  maps it onto its own control, so never write `budget_tokens` or `reasoning_effort` yourself.
