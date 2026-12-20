# `@rocketflare/kit-testkit/conformance/platform/jobs`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/jobs.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the jobs capability (`Platform.jobs`, a `ValidatedJobs`, and the `JobBatch` its consumer is handed).

**Constants:** [`describeJobs`](#describejobs)

**Interfaces:** [`JobsDelivery`](#jobsdelivery) · [`JobsImplementation`](#jobsimplementation) · [`JobsInstance`](#jobsinstance) · [`QueuedJob`](#queuedjob)

**Types:** [`JobOutcome`](#joboutcome) · [`JobsContracts`](#jobscontracts)

## describeJobs

const.

```ts
const describeJobs = conformance(…)
```

## JobOutcome

type.

How the consumer settled one delivered message, as the runtime recorded it.

```ts
type JobOutcome = { kind: 'ack' } | { kind: 'retry'; delaySeconds?: number }
```

## JobsContracts

type.

The contracts a producer validates against, as the interface names them.

```ts
type JobsContracts = ValidatedJobs['contracts']
```

## JobsDelivery

interface.

What was sent, handed to a consumer as this runtime delivers it (the first delivery).

```ts
interface JobsDelivery
```

- `readonly batch: JobBatch`
  - `readonly queue: string`
  - `readonly messages: readonly JobMessage<Body>[]`
  - `ackAll(): void`
- `outcome(messageId: string): JobOutcome | undefined` — How the consumer settled the message with this id; `undefined` while it has not.

## JobsImplementation

interface.

What a runtime hands the jobs suite.

```ts
interface JobsImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(contracts: JobsContracts): JobsInstance` — A fresh producer validating against `contracts`, over an empty queue.

## JobsInstance

interface.

A fresh producer over an empty queue, and the probes the interface does not expose.

```ts
interface JobsInstance
```

- `readonly jobs: ValidatedJobs`
  - `readonly contracts: JobContracts` — The contracts every send is validated against.
  - `send(body: JobEnvelope, options?: JobSendOptions): Promise<JobEnvelope>`
  - `sendBatch(messages: Iterable<JobSendRequest>, options?: JobSendOptions): Promise<JobEnvelope[]>`
- `queued(): readonly QueuedJob[]` — Every message on the queue (any order).
- `deliver(): JobsDelivery` — Everything queued so far as one batch, delivered to a consumer.

## QueuedJob

interface.

One message as it waits on the runtime's queue.

```ts
interface QueuedJob
```

- `body: unknown`
- `delaySeconds: number` — The delay the runtime will hold it for; `0` when none was asked.
