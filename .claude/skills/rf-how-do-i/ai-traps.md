# Traps for a slice with AI in it

Contents: [A decision](#a-decision) · [Reasoning](#reasoning) · [Volume](#volume) ·
[Starting an agent](#starting-an-agent) · [Facts about their records](#facts-about-their-records)

Agents: `.claude/rules/kit/agents.md`. Tools: `.claude/rules/kit/tools.md`.

## A decision

"Is this relevant?", "which team?", "which of these records is the customer?" is `ctx.decide` (`noul`,
`choice`, `score`, `.sift`, `.pick`), not a prompt. Their code branches on the answer and its `confidence`, a
threshold they can test. Copy `packages/kit-examples/src/example-agents/web/server/triage-research.ts`.

- The decision key must be stable across attempts: a reused key with different questions fails the run.
- Freeze the items behind `ctx.once` first.
- Which engine answers (Jev, Clef or the chat model) is in the run's decision record as `method`. A threshold
  tuned on one does not hold on another, and the chat model's (`llm_self_report`) is uncalibrated.

## Reasoning

Ask which steps need careful thought (a judgement, a plan, a hard extraction) and which are routine. Set
`meta.modelCall: { reasoning: 'standard' }` on the agent, and `reasoning: 'deep'` or `'light'` on one call,
which wins there. Never a vendor's own field. Deeper costs more.

## Volume

Ask how many cases a day, and whether two may run at once for one organisation.

- **`exclusive: true`** only when two runs would step on each other. Only a non-exclusive agent can be
  batched (`rocketflare agents run <key> --batch cases.jsonl`). Past `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` the
  answer is a 429, not a queue.
- **Fan out inside a run with `ctx.map`, never `Promise.all` over `ctx`**: two items sharing a key get each
  other's answer, silently. Return ids and scalars from an item.
- **A budget before it ships**: `meta.budget` on the agent, `defineDomain({ budget })` on the domain,
  `AGENT_TENANT_DAILY_COST_USD` in both tomls.
- Calls through `ctx` already record their usage. `ctx.recordUsage` is only for a client they built: anywhere
  else it counts twice.
- `/rf-agent-replay` proves a threshold change against past runs.

## Starting an agent

Never a job that calls `startAgentRun`, and never a route that runs the agent inline. Ask what starts it:

| What starts it | How |
|---|---|
| **an event alone** | the unit that owns X declares the event and emits it after the row is stored; the agent has `triggers: [eventTrigger('<id>.<thing>.<happened>', { where?, input })]` |
| **an event, with an agent a person picked** | the agent opts in with `bindable: [eventBinding(event, { input })]`; the subject's own `eventHandlers` entry reads the STORED choice and calls `eventCtx(ctx).startBoundAgent(key)`. **Never take the agent key from a visitor's submission** |
| **a button on a record** | the domain's own route calls `ctx.startAgentRun({ agentKey, input, subject })`. Never import `enqueueRun` |

Event payloads are ids and what subscribers need; never log one. Models: `example-hr` emits
`example-hr.leave.approved` and `example-sales` handles it; `packages/plugin-example-feature/src/events/`.

## Facts about their records

"The knowledge base should know facts about my customers" is an **entity type**, not an extraction job, a
prompt or a column the model fills in: the unit's `knowledgeEntityTypes`. **Read
`.claude/rules/kit/knowledge-facts.md` first**: it says which keys earn their place, how each is declared and
described, and how to tell whether they work. Settle with them:

- **Three to six questions** people ask of their documents, each with a real document that answers it. Those
  are the keys
- **Which things the facts are about**, and which of those the app already has rows for
- **What a change should do.** A fact never writes a domain column: applying one is their own
  approval-gated action
- **Turning it on**: set `KNOWLEDGE_TENANT_DAILY_COST_USD` in both tomls first (one model call per section of
  every changed document), then the flag, and per organisation Settings → Facts (`SETUP.md` §2.5)
