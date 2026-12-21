# `@rocketflare/kit-sdk/ui-runs`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ui-runs.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The RUN half of the UI kit — for a unit's page that shows one agent run live, the way the kit's own run page does.

**Functions:** [`RunCommitted`](#runcommitted) · [`runOwesAnswer`](#runowesanswer) · [`RunStatusBadge`](#runstatusbadge) · [`RunTimeline`](#runtimeline) · [`summariseCommitted`](#summarisecommitted) · [`useAgentRun`](#useagentrun) · [`useLiveRun`](#useliverun)

## RunCommitted

function. Declared in `packages/kit-ui/src/components/agents/RunCommitted.tsx`.

```ts
function RunCommitted({ value, status, }: { /** `run.committed`; renders nothing when null. */ value: unknown /** How the run ended: the heading says it. */ status: 'failed' | 'cancelled' })
```

## runOwesAnswer

function. Declared in `packages/kit-ui/src/hooks/useAgents.ts`.

Whether the SERVER still owes this run an answer — **narrower than `isRunActive`, on purpose**.

```ts
function runOwesAnswer(status: AgentRunStatus | undefined): boolean
```

## RunStatusBadge

function. Declared in `packages/kit-ui/src/components/agents/RunStatusBadge.tsx`.

```ts
function RunStatusBadge({ status }: { status: AgentRunStatus })
```

## RunTimeline

function. Declared in `packages/kit-ui/src/components/agents/timeline/RunTimeline.tsx`.

```ts
function RunTimeline({ events, settled = false, className = '', }: { events: readonly TimelineEvent[] /** The run has settled: work it left open is shown stopped, never spinning. */ settled?: boolean className?: string })
```

## summariseCommitted

function. Declared in `packages/kit-ui/src/components/agents/RunCommitted.tsx`.

Short lines for a committed value.

```ts
function summariseCommitted(value: unknown): string[]
```

## useAgentRun

function. Declared in `packages/kit-ui/src/hooks/useAgents.ts`.

```ts
function useAgentRun(id: string | undefined)
```

## useLiveRun

function. Declared in `packages/kit-ui/src/hooks/useLiveRun.ts`.

The stream as a CADENCE upgrade over the poll, and nothing else.

```ts
function useLiveRun(run: AgentRunWithEvents): boolean
```
