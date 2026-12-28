# @rocketflare/kit-agents

Durable agent runs: what an agent is, the runtime, runs as people read and act on them, asks, budgets
above the engine, governance and the audit record, and the readers of AI traffic.

**Not here:** the model clients, the tool loop, prompts and `ctx.decide`'s engines (`kit-ai`); the
Workflow class and its binding (`kit-platform-cloudflare`); the app's agents and their list
(`apps/web/src/api/services/agents/`). Known gaps: `docs/CONCEPTS.md` §9.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`.

A plugin starts a run through its context (`ctx.startAgentRun`), not this package.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the standard files, and `definition` (what an agent is: the type every other module takes) |
| `internal/` | the package's database view |
| `runtime/` | executing a run: the Workflow step bodies and the primitives an agent's run() is handed (decide, spawn, fanout, journal, cancel, versions) |
| `runs/` | runs as people read and act on them: start, read, stream, settle, visibility, triggers, the timeline, stats, Home |
| `interrupts/` | asks: a run waiting for a person, who may answer, reminders and expiry |
| `budgets/` | budgets above the run (agent, domain, tenant) and the run’s own meter |
| `governance/` | the audit record, autonomy limits, the tool inventory, loop admission |
| `evals/` | reading AI traffic to improve it: traces, thumbs feedback, promotion to eval cases |

## How it works

The `agent_runs` row is the truth, the engine instance executes it, and the WebSocket is a nudge.
Before editing an area, read its guide:

- `src/runtime/README.md`: the durable body and the step bodies.
- `src/runs/README.md`: the run store, reading, starting, cancelling, streaming, visibility,
  follow-ups.

## Where a new thing goes

- **An agent:** not here. The app's, a domain's or a plugin's (`.claude/rules/kit/agents.md`)
- **A `ctx` primitive:** `runtime/`, wired into `AgentContext` in `definition.ts`, and answered by
  `runtime/internal/replay.ts` too
- **A way to read or act on runs:** `runs/`, as an entry point that asserts its own action and applies
  `runs/internal/visibility.ts`
- **A rule about asks:** `interrupts/`. **A budget level or cap:** `budgets/`; what every model call
  uses (the ledger, the chat caps) is kit-ai's `spend/`. **An audit row or a governance check:**
  `governance/`
- **A table:** the owning folder's `tables/`, re-exported from `schema.ts`
- **A cron:** on `unit.ts`, its body in the module of the concept it cleans

## Rules you must not break

- **Routes enqueue, never run:** never call an agent's `run()` from a route
- **A service never imports the app's agent list.** It takes `agents: AgentDirectory` and its caller
  passes it on
- **Access rules and the ability check live in the service**, never in the app's route
- **The audit record commits with what it records**, in the same transaction, and never through
  `waitUntil`. A tool call is recorded before its handler runs; if the row fails, the call does not run
- **Never build an open `ToolLoopAdmission`.** `governance/internal/loop-admission.ts` is the one place
  that constructs one
- **Every model call is metered by the runtime, never by the agent.** `meterChatClient` wraps the traced
  client, not the reverse, so a refused call opens no span
- A budget override or an autonomy limit only lowers what the code or config allows, never raises it
- An ask is answered by one compare-and-set on `pending`; a second answer is a 409. A refusal is
  `status: 'cancelled'`, never an `approved` boolean. `reason` is written only by `aguiReasonFor`, and
  the response schema is derived from `interruptPayloadSchema(spec)`
- What a tool's service asks before it acts (MCP elicitation) is a `choice` ask with `question_resume` set, answered by
  the same people as any other. That column is the service's own state: never send it to a client, a log or the model
- An ask always reaches somebody while the organisation has an admin
- **Traces need `read Trace`, which a member never holds**: a span carries other people's prompts. A
  person rates only an answer they may read
- **A tool reads as the run's requester**, with a scope built when the step executes. No requester
  means tenant-visible rows only, but every unit that is on, also one restricted to groups, and the
  organisation's integration accounts, shared with people or not; a requester who lost access
  means the run settles cancelled

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-agents/tests` (in an app: `pnpm test --kit kit-agents`)
- `pnpm --filter @rocketflare/kit-agents typecheck`
- Today's code of an agent over its past runs, read-only:
  `pnpm web agent:replay <agent> --tenant <slug>`
