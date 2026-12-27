# `@rocketflare/kit-testkit/integration`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/integration.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`@testkit/integration` — the host's test harness, as a DECLARED entry.

The contents are in [`@rocketflare/kit-testkit/integration`](integration.md).

## RunAgentOptions

interface. Declared in `packages/kit-testkit/src/internal/agent-runs.ts`.

```ts
interface RunAgentOptions
```

- `agents?: AgentDirectory` — The agents to run against.
  - `keys(): readonly string[]` — Every installed agent key, in the registry's order (core first, then each unit's).
  - `get(agentKey: string): Def | undefined` — The agent's definition; `undefined` for a key no installed unit declares.
  - `unitOf(agentKey: string): string` — The unit that owns an agent.
- `tenantId: string`
- `agentKey: string`
- `input: unknown`
- `userId?: string | null` — Who the run is for; its tools answer what this person may read.
- `subject?: RunSubject | null` — The record the run is about (`{ type: '<unit id>:<name>', id }`); none by default.
- `announce?: boolean` — Announce the settle as the Workflow's `finish` does (`kit.agent-run.settled`).

## runCron

function. Declared in `packages/kit-testkit/src/fixtures/entry-points.ts`.

One cron tick through the real dispatcher; a report per task it ran.

```ts
async function runCron( cron: string, env: TestEnv, ctx: WaitUntil, scope?: CronScope | CronTable ): Promise<TaskReport[]>
```

## runQueuedJobs

function. Declared in `packages/kit-testkit/src/internal/events.ts`.

`runQueuedJobs(env, db, type)` — run the queued jobs of one `type` (`integrations.inbox`, a plugin's own) through the real consumer and say whether each acked or would be retried.

```ts
async function runQueuedJobs( env: TestEnv, _db: Database, type: string ): Promise<{ payload: unknown; outcome: EventDelivery['outcome'] }[]>
```

## SCHEDULED_TASKS

const. Declared in `packages/kit-testkit/src/fixtures/entry-points.ts`.

The merged cron table — the kit's tasks, then every installed plugin's and domain's — derived from the app's units on every read, as the dispatcher derives it on every tick.

```ts
const SCHEDULED_TASKS: Readonly<Record<string, readonly ScheduledTask[]>>
```

## ScheduledTask

type. Declared in `packages/kit-core/src/jobs/internal/scheduled.ts`.

A cron task.

```ts
type ScheduledTask = PerTenantScheduledTask | AllTenantsScheduledTask
```

## scriptPlatformChat

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Script the PLATFORM chat model — the `AI` binding's stub — so a request resolves a real chat client through the real seam (`resolveChat` → `platformChat` → the Workers AI adapter) and no module needs `vi.mock`.

```ts
function scriptPlatformChat( env: { AI?: unknown }, script: PlatformChatTurn[] | ((call: PlatformChatCall, index: number) => PlatformChatTurn) ): PlatformChatCall[]
```

## SESSION_COOKIE_NAME

const. Declared in `packages/kit-core/src/identity/sessions/cookies.ts`.

The login cookie.

```ts
const SESSION_COOKIE_NAME = '__Host-session'
```

## sessionCookieHeader

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

`{ Cookie }` header for a token from `createTestSession`.

```ts
function sessionCookieHeader(token: string): Record<string, string>
```

## setupTestDatabase

function. Declared in `packages/kit-testkit/src/fixtures/db.ts`.

Shared pooled handle for fixtures/assertions (max 5 connections per fork).

```ts
function setupTestDatabase(): Database
```

## stubFetch

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

Stub `fetch` from a route table.

```ts
function stubFetch(routes: RouteTable = {})
```

## stubHealthFetch

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

Stub `fetch` so `/api/health` answers with the given app info; everything else 404s.

```ts
function stubHealthFetch(info: Record<string, unknown> = {})
```

## stubs

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Typed access to the in-memory stubs behind a `createTestEnv()` env.

```ts
function stubs(env: TestEnv)
```

## stubSessionFetch

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

Layer a `/auth/session` answer over whatever `fetch` the test already installed.

```ts
function stubSessionFetch(session: SessionResponse | null)
```

## TaskReport

interface. Declared in `packages/kit-core/src/jobs/internal/scheduled.ts`.

```ts
interface TaskReport
```

- `cron: string`
- `task: string`
- `status: 'ok' | 'failed'`
- `durationMs: number`
- `error?: unknown`

## tenantRoleKeys

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

The roles of the organisation's own people in the matrix in force, highest rank first.

```ts
function tenantRoleKeys(): RegisteredRole[]
```

## testDatabaseUrl

function. Declared in `packages/kit-testkit/src/fixtures/db.ts`.

```ts
function testDatabaseUrl(): string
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

## testKitUi

function. Declared in `packages/kit-testkit/src/kit-ui.ts`.

```ts
function testKitUi< const U extends readonly KitUiUnit[] = readonly [], const A extends AppQueryKeys = Record<never, never>, >(overrides: Partial<KitUiInput<U, A>> = {}): KitUi<U, MergedQueryKeys<A, U>>
```

## TestMcpConnection

interface. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

```ts
interface TestMcpConnection
```

- `grant: McpGrantRow`
- `accessToken: string`
- `refreshToken: string`
- `path: string` — The path the grant is for.

## TestSeed

interface. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

Plain, JSON-serialisable — vitest's `provide()` requires it.

```ts
interface TestSeed
```

- `user: { id: string; email: string; name: string }`
- `tenant: { id: string; name: string; slug: string }`
- `role: RegisteredRole` — `owner` membership of `user` in `tenant`.
- `apiKey: string` — Plaintext API key for `tenant`, created by `user`.
- `sessionToken: string` — Cookie value (raw session token) for `user`, selected tenant = `tenant`.

## TestUploadFile

interface. Declared in `packages/kit-testkit/src/internal/uploads.ts`.

```ts
interface TestUploadFile
```

- `bytes: BufferSource | string`
- `name: string`
- `type: string`

## TestVisitor

interface. Declared in `packages/kit-testkit/src/fixtures/visitors.ts`.

```ts
interface TestVisitor
```

- `user: User`
- `tenantId: string`
- `host: string`
- `headers: { Cookie: string }` — The `Cookie` header alone, for a request the test builds itself.
- `request(path: string, init?: RequestInit, options?: RequestOptions): Promise<Response>` — `path` on their host, as their browser sends it.

## ToolCalledInChat

interface. Declared in `packages/kit-testkit/src/fixtures/chat-tool.ts`.

```ts
interface ToolCalledInChat
```

- `readonly conversationId: string`
- `readonly text: string` — What the model read of the call.
- `readonly frames: KitAguiEvent[]`
- `readonly modelCalls: PlatformChatCall[]` — What the model was sent; `modelCalls[0].tools` is what it was offered.
- `readonly asked: ChatApproval | null` — The ask as its card reads it, `card` the tool's own; null when nobody was asked.
- `answer(status: 'resolved' | 'cancelled'): Promise<Response>` — Approve what was shown, or cancel it, as the card does.

## toolJson

function. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

The text of a tool result with the untrusted-data notice line removed, parsed as JSON.

```ts
function toolJson<T = unknown>(result: unknown): T
```

## unauthorizedResponse

const. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

```ts
const unauthorizedResponse = () => …
```

## uniqueId

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

Unique suffix for parallel-safe fixtures, and SLUG-SAFE.

```ts
function uniqueId(): string
```

## visitorAs

function. Declared in `packages/kit-testkit/src/fixtures/visitors.ts`.

```ts
async function visitorAs(db: KitDatabase, options: VisitorOptions): Promise<TestVisitor>
```

## VisitorOptions

interface. Declared in `packages/kit-testkit/src/fixtures/visitors.ts`.

```ts
interface VisitorOptions
```

- `role: RegisteredRole | (string & {})` — An external role, registered in the app and offered by an installed plugin.
- `tenantId: string`
- `host: string` — The site host they are signed in on, as its hosts var names it.
- `attrs?: Readonly<Record<string, unknown>>` — What `visitor.attrs` holds for this person, instead of what the plugin's own `personAttributes` would answer.
- `user?: Partial<NewUser>`
- `units?: readonly CoreUnit[]` — The units of the app under test, when it is not the app's own (`createApp(units)`).

## waitOnExecutionContext

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Await everything passed to `waitUntil`, including promises enqueued while draining.

```ts
async function waitOnExecutionContext(ctx: TestExecutionContext): Promise<void>
```

## withAppRoleMatrix

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

Run this plugin package's test file under the app's composed matrix instead of the kit's default.

```ts
function withAppRoleMatrix(): void
```

## withKitDefaultRoles

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

Run this file's tests under the kit's default cells (kitDefaultRoleMatrix).

```ts
function withKitDefaultRoles(): void
```

## withRoleMatrix

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

Run this file's tests under `matrix` (a value, or a function read when the file starts).

```ts
function withRoleMatrix(matrix: RoleMatrix<string> | (() => RoleMatrix<string>)): void
```
