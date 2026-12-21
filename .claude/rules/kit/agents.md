---
paths:
  - apps/web/src/api/services/agents/**
  - apps/web/src/*/server/**/*agent*
  - packages/plugin-*/src/agents/**
  - packages/kit-agents/src/runtime/**
---

# Writing an agent

An agent is a definition (`@rocketflare/kit-agents/definition`) with a `run(ctx)`. A domain or a plugin lists
its own in its `agents` slot; the app's list is `apps/web/src/api/services/agents/KIT.md`. Starting one from
a route, a job or an event: `.claude/rules/kit/plugin-server.md`. Its tools: `.claude/rules/kit/tools.md`.
Running today's code over past runs: `/rf-agent-replay`. Every `meta` field and `AgentCtx` member with its
type, without reading source: `grep -w AgentCtx docs/kit-sdk/llms.txt` gives its lines in `docs/kit-sdk/ai.md`.

## What `meta` declares

- `exclusive: true`: one active run per organisation, or per `concurrencyKey`
- `feature`: the agent is behind a flag. `startedBy: 'unit'`: only the unit's own code and its admins start
  it
- `approvers`: who answers its asks. `'requester'` is the default; use `'admin'` for an agent that touches
  money, customers or deletion
- `hitl`: how long an ask waits (`timeout`, capped at `AGENT_INTERRUPT_TIMEOUT`), its one reminder, and
  `onTimeout`. `expire` (the default) cancels the run; `reject` answers it as declined, and needs a `timeout`
  at least an hour below the cap, or the run is cancelled instead. An ask's `assignees` (people or groups) may
  see the run, and only they and the run's admins may answer it, not the requester
- `budget`: what its runs may spend (a domain's: `defineDomain({ budget })`). An admin may lower it, never
  raise it. Starting a run over an agent's, domain's or tenant's cap answers 429. Before each model call the
  run's, agent's, domain's and tenant's caps are checked in that order, and the first one reached fails the
  run (`agent_budget_exceeded`). `policy` bounds the turns and tool calls of one loop
- `maxAutonomy`: a ceiling on the tier computed from its tools. A loop above it fails before its first turn
- `modelCall`: options for every model call of the run. One call may set its own (`ctx.ai.structured(…, {
  reasoning: 'light' })`, a loop's or a decision's options)
  - `reasoning`: `'off' | 'light' | 'standard' | 'deep' | 'max'`. Each model maps the level to its own
    control: never write `budget_tokens` or `reasoning_effort`
  - `privacy: 'strict'`, for data the provider and the traces must not keep. It asks for no retention only
    where the provider takes a flag (OpenAI, OpenRouter): elsewhere, Anthropic included, the account's
    agreement decides. It refuses Workers AI, and deletes the run's journal at settle, so the run cannot
    be replayed. A call cannot loosen it
  - `requireConfigured: true`: only a model the organisation configured answers, else 503
  - `temperature`: dropped where the model takes none

## `run()`

**A step retry or a resume re-enters `run()` from the top.** Everything below follows from that.

- **A side effect goes through `ctx.once(key, fn)`.** It is at-least-once with a recorded result; return
  ids, not rows. A key is used once per attempt: in a loop, pass what differs as `{ inputs }`, never a
  counter. A pure model call inside one is `{ replay: 'rerun' }`
- **Index what a run made with `ctx.ingestDocument`**, inside `once`, with an `externalId`. Never build a
  `PluginContext` from the run to call `ingestDocument`: the method is bound to the run's organisation
- **A retry finishes the steps after a saved record.** A run that dies after the insert re-enters
  `run()`, finds its record and must still do what came after (index it, notify), never return
  "exists" early. Test it: interrupt the run after the save, run it again, assert the later steps ran
- **"The model failed" is not "nothing found".** Only an explicit answer means nothing found: a field in
  the forced tool's schema (`found: false`). A provider error, an answer that fails `structured`'s
  schema, or one that fails your own check (a required field missing) throws, and the run fails. The
  page then says the read failed and what was kept, in its own words: `run.error` is the kit's sentence
  for the log (`submit_answer: the model did not return valid input`), never shown to a person
- **Leave `maxTokens` at its default (4096) unless the answer needs more.** A structured answer cut off
  at the limit is asked once more at double it, then fails `cut off at maxTokens N`: raise it, never lower
  it to save money
- **Past the point of no return, call `ctx.committed(value)`** (ids and scalars) after the `once` that
  saved: a failed or cancelled run then carries it as `run.committed`, and the page reads that to say
  what was kept (null: nothing was), never a guess from `status`. One value per run; each call replaces
  it, so a retry recording it again keeps one
- **`ctx.interrupt({ key, spec })` parks the run**, perhaps for days and across a deploy. Derive `key`
  from an entity id, a step name or the question, never from a counter or a clock, or the run asks
  forever. Put what follows it behind `ctx.once`
- **A declined `approval` stops the run**; a declined `choice`, `input` or `form` is an answer the model is
  told (`rejectionFor`)
- **A loop passes `admission: ctx.admission`** (required) and `journal: ctx.journal`. At the top level it
  also passes `resume: await ctx.checkpoint.load()` and `onCheckpoint: ctx.checkpoint.save`; a scope
  has no checkpoint. Two loops in one scope each pass a `key`
- A recorded result served on a retry emits no event: rebuild state derived from tool results out of
  `loop.messages`
- **An approval gate is the loop's, never the handler's.** Pass `approvals: ctx.approvals` and
  `runApproved: ctx.once`, or the approved call runs twice. Deliver `ctx.steering()` notes through
  `beforeTurn`
- A loop's limits are `policy: meta.policy`, never a turn counter of your own
- **Fan out with `ctx.map`, never `Promise.all` over `ctx` calls**, whose keys collide. Freeze the item
  list with `once` first and return JSON. To run another agent's body inline use `withFanout`, not a
  scope: that body resumes from the run's checkpoint
- A child run is `ctx.spawn(key, …)`, and its spend counts against this run. "After this run, run that one"
  is an `eventTrigger` on `KIT_RUN_SETTLED_EVENT`, never code at the end of `run()`; a chain stops eight
  deep
- **Never record usage or a model call yourself**: the runtime writes both, and a second row double-counts.
  `ctx.recordUsage` is only for a client the agent built. Wrap work in `ctx.step`, and write your own
  `tool.start` / `tool.end` only for a handler you call directly or a loop given its own `onEvent`
- Pass `ctx.signal` to `runToolLoop` and to every `fetch`, and call `checkCancelled()` in a long loop of
  your own: nothing else stops it
- **`ctx.decide` answers "what is this?"; what follows is code** branching on the answer and its
  `confidence`, with the threshold a number in code. With no decision provider the chat model answers,
  and its confidence is uncalibrated. Freeze the items it judges first
- Tools are `[...ctx.tools, ...ownTools, terminalTool]`. Never query from a tenant id the model
  supplied. Declare a tool's effects: `.claude/rules/kit/tools.md`
- **Everything learned from outside comes through `ctx`**, or the run cannot be replayed. A query on
  `ctx.db` replays against today's data

## When to bump `meta.version`

Bump it when a run in flight across the deploy would read the wrong record: a top-level `ctx.once`,
`ctx.interrupt`, `ctx.decide` or `ctx.spawn` key renamed, removed or moved, or a decision asked about
different state. Not for a prompt edit, a new tool, or a fix that keeps the keys. A changed input schema must
still accept the inputs of runs in flight: each is parsed again on resume.

Then choose `onVersionChange`: `continue` (the default), `fail` or `rerun`. Keys that depend on order need
`pinned: true`, which forces `fail`. The recordings check
(`packages/kit-testkit/checks/api/agent-recordings.test.ts`) fails on a moved key at the same version.
Record a run with
`pnpm web agent:replay <agent> --tenant <slug> --run <id> --record tests/agent-recordings`, from a
development or seeded organisation only: **the file holds the input and the model's turns.**
