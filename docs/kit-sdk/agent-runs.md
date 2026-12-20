# `@rocketflare/kit-sdk/agent-runs`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/agent-runs.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`startAgentRun` — how a plugin starts an agent run from somewhere with no HTTP request.

**Functions:** [`agentRunStarter`](#agentrunstarter) · [`eventBinding`](#eventbinding) · [`eventTrigger`](#eventtrigger) · [`settleAgentRun`](#settleagentrun)

**Interfaces:** [`AgentRunSettler`](#agentrunsettler) · [`StartAgentRunInput`](#startagentruninput) · [`StartedAgentRun`](#startedagentrun)

**Types:** [`StartAgentRun`](#startagentrun)

## AgentRunSettler

interface.

What `settleAgentRun` is handed.

```ts
interface AgentRunSettler
```

- `settleAgentRun(runId: string): Promise<AgentRunStatus>`

## agentRunStarter

function.

Build `startAgentRun` for one background context.

```ts
function agentRunStarter({ db, config, logger, platform, units, contracts, actor, }: PluginContext): StartAgentRun
```

## eventBinding

function.

Declare an OPT-IN.

```ts
function eventBinding<E extends EventName, Input = unknown>( event: E, spec: Omit<AgentEventBinding<E, Input>, 'event'> ): AgentEventBinding<E, Input>
```

## eventTrigger

function.

Declare an AUTOMATIC start in an agent definition.

```ts
function eventTrigger<E extends EventName, Input = unknown>( event: E, spec: Omit<AgentEventTrigger<E, Input>, 'event'> ): AgentEventTrigger<E, Input>
```

## settleAgentRun

function.

Settle one of this organisation's runs against the run engine NOW, rather than at the hourly sweep.

```ts
function settleAgentRun(ctx: AgentRunSettler, runId: string): Promise<AgentRunStatus>
```

## StartAgentRun

type.

```ts
type StartAgentRun = (input: StartAgentRunInput) => Promise<StartedAgentRun>
```

## StartAgentRunInput

interface.

```ts
interface StartAgentRunInput
```

- `agentKey: AgentKey` — A core agent's key or one an installed plugin declared in its `SharedPlugin.agentKeys`.
- `tenantId: string` — The organisation the run belongs to — from the job's payload, never ambient.
- `input: unknown` — Validated against the agent's `inputSchema` here, and again before `run()`.
- `idempotencyKey?: string` — At most one run EVER per (tenant, agent, key).
- `concurrencyKey?: string` — At most one ACTIVE run per (tenant, agent, key) — the exclusive slot, narrowed.
- `triggeredBy?: string | null` — The user the run is on behalf of — `agent_runs.requested_by_user_id`, and the requester whose CURRENT access the run's tools are scoped to.
- `subject?: RunSubject | null` — The record the run is about (`{ type: '<unit id>:<name>', id }`) — stored on the run, listed by (`?subjectType=&subjectId=`) and nudged on each state change to the people who may see the run.

## StartedAgentRun

interface.

```ts
interface StartedAgentRun
```

- `runId: string`
- `status: AgentRunStatus` — `queued` for a new run; whatever the existing run's status is when `deduplicated`.
- `deduplicated: boolean` — The run already existed — the same `idempotencyKey`, or an active run holding the exclusive slot — and `runId` is THAT run.
