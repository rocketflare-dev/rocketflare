# `@rocketflare/kit-testkit/fixtures/bindings`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/bindings.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The Worker's bindings as an app test builds them.

**Functions:** [`createExecutionContext`](#createexecutioncontext) · [`createFakeWorkflowStep`](#createfakeworkflowstep) · [`createTestEnv`](#createtestenv) · [`stubs`](#stubs) · [`testRuns`](#testruns) · [`waitOnExecutionContext`](#waitonexecutioncontext) · [`workflowStepOf`](#workflowstepof)

**Classes:** [`FakeWebSocket`](#fakewebsocket) · [`HostedHubNamespace`](#hostedhubnamespace) · [`MemoryForwardableEmail`](#memoryforwardableemail) · [`MemoryR2Bucket`](#memoryr2bucket) · [`RecordingAi`](#recordingai) · [`RecordingSendEmail`](#recordingsendemail)

**Interfaces:** [`FakeWorkflowStepOptions`](#fakeworkflowstepoptions) · [`RecordedMessage`](#recordedmessage)

**Types:** [`TestEnv`](#testenv)

## createExecutionContext

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

```ts
function createExecutionContext(): TestExecutionContext
```

## createFakeWorkflowStep

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/cloudflare-workers.ts`.

```ts
function createFakeWorkflowStep(options: FakeWorkflowStepOptions = {})
```

## createTestEnv

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

A fresh env per call (KV and queue state are not shared between calls).

```ts
function createTestEnv(overrides: Partial<TestEnv> = {}): TestEnv
```

## FakeWebSocket

class. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

One end of a fake `WebSocketPair`.

```ts
class FakeWebSocket
```

- `readonly frames: string[]` — The text frames this end received, in order.
- `closeCode: number | null` — The close code; `null` while open.
- `peer: FakeWebSocket | null`
- `get open(): boolean`
- `send(data: string): void`
- `close(code = 1000, _reason = ''): void`
- `serializeAttachment(value: unknown): void`
- `deserializeAttachment(): unknown`

## FakeWorkflowStepOptions

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/cloudflare-workers.ts`.

```ts
interface FakeWorkflowStepOptions
```

- `events?: unknown[]` — Payloads handed to successive `waitForEvent` calls, in order.
- `onWait?: (wait: RecordedWait) => unknown | Promise<unknown>` — Called before each wait resolves — the test's stand-in for the resolve route, whose job in the real system is to flip `awaiting_input → running` BEFORE it wakes the instance.

## HostedHubNamespace

class. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

A `NOTIFICATIONS_HUB` namespace that HOSTS the app's real hub class.

```ts
class HostedHubNamespace
```

- `idFromName(name: string)`
- `jurisdiction(_jurisdiction: string)` — One host for every jurisdiction.
- `readonly sockets` — The sockets the hub object for `name` accepted, server ends, open or not.
- `get(id: { name: string })`

## MemoryForwardableEmail

class. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

The message Cloudflare Email Routing hands the Worker's `email` entry (`ForwardableEmailMessage`), built from an envelope and the raw RFC 822 text.

```ts
class MemoryForwardableEmail
```

- `readonly from: string`
- `readonly to: string`
- `readonly headers: Headers`
- `readonly raw: ReadableStream<Uint8Array>`
- `readonly rawSize: number`
- `readonly canBeForwarded`
- `rejected: string | null`
- `readonly forwarded: { rcptTo: string; headers: Record<string, string> }[]`
- `readonly replies: unknown[]`
- `constructor(init: InboundEmailInit)`
- `setReject(reason: string): void`
- `async forward(rcptTo: string, headers?: Headers): Promise<EmailSendResult>`
- `async reply(message: unknown): Promise<EmailSendResult>`

## MemoryR2Bucket

class. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Enough of R2Bucket for `storage.ts`.

```ts
class MemoryR2Bucket
```

- `readonly objects`
- `async put( key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob, options?: { httpMetadata?: R2HTTPMetadata | Headers customMetadata?: Record<string, string> onlyIf?: R2Conditional | Headers } ): Promise<R2Object | null>`
- `async get(key: string): Promise<R2ObjectBody | null>`
- `async head(key: string): Promise<R2Object | null>`
- `async delete(keys: string | string[]): Promise<void>`
- `async list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<R2Objects>` — Honours `cursor` and `limit` the way R2 does — the cursor is the LAST key of the page, and `truncated` says whether another page follows.

## RecordedMessage

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

```ts
interface RecordedMessage<T = unknown>
```

- `body: T`
- `options?: unknown`

## RecordingAi

class. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Stub `AI` binding.

```ts
class RecordingAi
```

- `readonly runs: RecordedAiRun[]`
- `readonly conversions: RecordedConversion[]`
- `convert: (doc: { name: string; blob: Blob }) => Promise<FakeConversion>`
- `async toMarkdown(doc: { name: string; blob: Blob }): Promise<FakeConversion>`
- `respond: (model: string, inputs: Record<string, unknown>) => unknown` — Default answers.
- `async run(model: string, inputs: Record<string, unknown>): Promise<unknown>`
- `clear(): void`

## RecordingSendEmail

class. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

The `EMAIL` `send_email` binding (`EMAIL_SENDER=cloudflare`).

```ts
class RecordingSendEmail implements SendEmail
```

- `readonly sent: EmailMessageBuilder[]`
- `failWith: Error | undefined`
- `send(message: EmailMessage): Promise<EmailSendResult>`
- `send(builder: EmailMessageBuilder): Promise<EmailSendResult>`
- `async send(message: EmailMessage | EmailMessageBuilder): Promise<EmailSendResult>`

## stubs

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Typed access to the in-memory stubs behind a `createTestEnv()` env.

```ts
function stubs(env: TestEnv)
```

## TestEnv

type. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Structurally `Cloudflare.Env` so it can be passed straight to `app.request`, `queue()` and `scheduled()`.

```ts
type TestEnv = RegisteredBindings & { DATABASE_URL: string [secret: string]: unknown }
```

Also:

- `DATABASE_URL: string`
- `[secret: string]: unknown`

## testRuns

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

The run engine the app builds over this env's `AGENT_RUN_WORKFLOW` (`null` without it).

```ts
function testRuns(env: TestEnv): RunEngine | null
```

## waitOnExecutionContext

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Await everything passed to `waitUntil`, including promises enqueued while draining.

```ts
async function waitOnExecutionContext(ctx: TestExecutionContext): Promise<void>
```

## workflowStepOf

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/cloudflare-workers.ts`.

The `WorkflowStep` Workflows hands `run()`, over one invocation of a served `RecordingRunEngine` instance (`./runs`).

```ts
function workflowStepOf(invocation: RunInvocation): WorkflowStep
```
