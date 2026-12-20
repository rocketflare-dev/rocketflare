# The app's agents

The app's own agents and its agent list (`registry.ts`). Writing an agent (`run()`, its `meta`, its
model options, when to bump its version): `.claude/rules/kit/agents.md`, which loads with this folder.
The runtime is kit code: `packages/kit-agents/README.md`. The three `examples/` are demo content
(`pnpm examples`): `research-topic.ts` is the model for an agentic loop, `triage-research.ts` for
decisions.

## Adding an agent

1. Its key in `CORE_AGENT_KEYS` and its input and output schemas in
   `packages/shared/src/ai/example-agents.ts` (a domain's agent: in the domain's contracts).
2. Its definition and prompt in a file here, typed from `@rocketflare/kit-agents/definition`.
3. An entry in `CORE_AGENTS` and one in `AGENT_PROMPTS` in `registry.ts`. No migration.

A plugin adds its agents through `ServerPlugin.agents`, a domain through its unit; neither edits
this folder.

Routes enqueue, never run: never call an agent's `run()` from a route.
