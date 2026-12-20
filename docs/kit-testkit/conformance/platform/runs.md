# `@rocketflare/kit-testkit/conformance/platform/runs`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/runs.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the durable-runs capability (`Platform.runs`, a `RunEngine`, and the `Step` its body is handed).

**Constants:** [`describeRuns`](#describeruns)

**Interfaces:** [`RunsImplementation`](#runsimplementation) · [`RunsInstance`](#runsinstance)

**Types:** [`RunBody`](#runbody)

## describeRuns

const.

```ts
const describeRuns = conformance(…)
```

## RunBody

type.

A durable run's body, as the suite writes them.

```ts
type RunBody = (params: unknown, step: Step) => Promise<unknown>
```

## RunsImplementation

interface.

What a runtime hands the runs suite.

```ts
interface RunsImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(body: RunBody): RunsInstance` — A fresh engine (no instances) running `body` for every instance it creates.
- `createBatching?(body: RunBody): RunsInstance` — Kit-only, optional.

## RunsInstance

interface.

A fresh engine whose every instance runs one body, and the probes the interface hides.

```ts
interface RunsInstance
```

- `readonly runs: RunEngine`
  - `create(options: { id: string; params: Params }): Promise<{ id: string }>`
  - `createBatch?(batch: { id: string; params: Params }[]): Promise<{ id: string }[]>` — Kit-only, optional.
  - `get(id: string): Promise<RunInstance>`
- `settled(id: string): Promise<void>` — Resolves once the instance has nothing in flight.
- `evict(id: string): Promise<void>` — The runtime loses the instance's current invocation (an eviction, a crash) and resumes it from what it recorded.
