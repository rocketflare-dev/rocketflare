# `@rocketflare/kit-testkit/integration`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/integration.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`@testkit/integration` — the host's test harness, as a DECLARED entry.

**Functions:** [`aguiFrames`](#aguiframes) · [`aguiTypes`](#aguitypes) · [`appRoleMatrix`](#approlematrix) · [`bearerHeader`](#bearerheader) · [`callMcpTool`](#callmcptool) · [`cleanDatabase`](#cleandatabase) · [`confirmUploadRequest`](#confirmuploadrequest) · [`connectMcp`](#connectmcp) · [`createAgentRunWorkflow`](#createagentrunworkflow) · [`createExecutionContext`](#createexecutioncontext) · [`createFakeWorkflowStep`](#createfakeworkflowstep) · [`createTestApiKey`](#createtestapikey) · [`createTestEnv`](#createtestenv) · [`createTestGlobalAdmin`](#createtestglobaladmin) · [`createTestQueryClient`](#createtestqueryclient) · [`createTestSession`](#createtestsession) · [`createTestTenant`](#createtesttenant) · [`createTestTenantWithUser`](#createtesttenantwithuser) · [`createTestUser`](#createtestuser) · [`createUploadRequest`](#createuploadrequest) · [`customEvents`](#customevents) · [`deliverEvents`](#deliverevents) · [`directUpload`](#directupload) · [`enableMcp`](#enablemcp) · [`errorResponse`](#errorresponse) · [`json`](#json) · [`jsonResponse`](#jsonresponse) · [`kitDefaultRoleMatrix`](#kitdefaultrolematrix) · [`linkUserToTenant`](#linkusertotenant) · [`makeAgentRun`](#makeagentrun) · [`makeSession`](#makesession) · [`makeTenant`](#maketenant) · [`makeUploadTicket`](#makeuploadticket) · [`makeUser`](#makeuser) · [`markAppStale`](#markappstale) · [`mcpClient`](#mcpclient) · [`mcpTestEnv`](#mcptestenv) · [`paged`](#paged) · [`putUpload`](#putupload) · [`renderWithProviders`](#renderwithproviders) · [`request`](#request) · [`requestBody`](#requestbody) · [`resetAppVersion`](#resetappversion) · [`roleCan`](#rolecan) · [`roleThatCan`](#rolethatcan) · [`roleThatCannot`](#rolethatcannot) · [`roleWhere`](#rolewhere) · [`rulesFor`](#rulesfor) · [`runAgent`](#runagent) · [`runCron`](integration-2.md#runcron) · [`runQueuedJobs`](integration-2.md#runqueuedjobs) · [`scriptPlatformChat`](integration-2.md#scriptplatformchat) · [`sessionCookieHeader`](integration-2.md#sessioncookieheader) · [`setupTestDatabase`](integration-2.md#setuptestdatabase) · [`stubFetch`](integration-2.md#stubfetch) · [`stubHealthFetch`](integration-2.md#stubhealthfetch) · [`stubs`](integration-2.md#stubs) · [`stubSessionFetch`](integration-2.md#stubsessionfetch) · [`tenantRoleKeys`](integration-2.md#tenantrolekeys) · [`testDatabaseUrl`](integration-2.md#testdatabaseurl) · [`testKitUi`](integration-2.md#testkitui) · [`toolJson`](integration-2.md#tooljson) · [`uniqueId`](integration-2.md#uniqueid) · [`visitorAs`](integration-2.md#visitoras) · [`waitOnExecutionContext`](integration-2.md#waitonexecutioncontext) · [`withAppRoleMatrix`](integration-2.md#withapprolematrix) · [`withKitDefaultRoles`](integration-2.md#withkitdefaultroles) · [`withRoleMatrix`](integration-2.md#withrolematrix)

**Constants:** [`IDS`](#ids) · [`notFoundResponse`](#notfoundresponse) · [`SCHEDULED_TASKS`](integration-2.md#scheduled_tasks) · [`SESSION_COOKIE_NAME`](integration-2.md#session_cookie_name) · [`unauthorizedResponse`](integration-2.md#unauthorizedresponse)

**Classes:** [`InterruptDeclinedError`](#interruptdeclinederror)

**Interfaces:** [`CronScope`](#cronscope) · [`EventDelivery`](#eventdelivery) · [`FakeWorkflowStepOptions`](#fakeworkflowstepoptions) · [`McpToolCallResult`](#mcptoolcallresult) · [`PlatformChatCall`](#platformchatcall) · [`PlatformChatTurn`](#platformchatturn) · [`RecordedMessage`](#recordedmessage) · [`RequestOptions`](#requestoptions) · [`RunAgentOptions`](#runagentoptions) · [`TaskReport`](integration-2.md#taskreport) · [`TestMcpConnection`](integration-2.md#testmcpconnection) · [`TestSeed`](integration-2.md#testseed) · [`TestUploadFile`](integration-2.md#testuploadfile) · [`TestVisitor`](integration-2.md#testvisitor) · [`VisitorOptions`](integration-2.md#visitoroptions)

**Types:** [`RouteTable`](#routetable) · [`ScheduledTask`](integration-2.md#scheduledtask) · [`TestEnv`](integration-2.md#testenv)

## aguiFrames

function. Declared in `packages/kit-testkit/src/fixtures/ai.ts`.

Parse an AG-UI SSE body into the typed events it carried.

```ts
async function aguiFrames(res: Response): Promise<KitAguiEvent[]>
```

## aguiTypes

function. Declared in `packages/kit-testkit/src/fixtures/ai.ts`.

The event types of a run, in order — what a sequence assertion actually cares about.

```ts
function aguiTypes(events: KitAguiEvent[]): string[]
```

## appRoleMatrix

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

The matrix in force.

```ts
function appRoleMatrix(): RoleMatrix<string>
```

## bearerHeader

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

```ts
function bearerHeader(key: string): Record<string, string>
```

## callMcpTool

function. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

Call one tool over the REAL `/mcp` as `as` in `tenant`, the way a connected client would.

```ts
async function callMcpTool( db: McpDatabase, toolName: string, options: { as: string tenant: string args?: Record<string, unknown> scopes?: McpScope[] exposure?: UpdateMcpSettingsRequest['exposure'] exposedTools?: string[] env?: TestEnv } ): Promise<McpToolCallResult>
```

## cleanDatabase

function. Declared in `packages/kit-testkit/src/fixtures/db.ts`.

TRUNCATE every table in `public` (drizzle's bookkeeping lives in schema `drizzle`).

```ts
async function cleanDatabase(db: KitDatabase): Promise<void>
```

## confirmUploadRequest

function. Declared in `packages/kit-testkit/src/internal/uploads.ts`.

```ts
function confirmUploadRequest( env: TestEnv, headers: Record<string, string>, uploadId: string ): Promise<Response>
```

## connectMcp

function. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

A live connection for `userId` in `tenantId` — what a completed consent leaves behind.

```ts
async function connectMcp( db: McpDatabase, env: TestEnv, input: { tenantId: string userId: string scopes?: McpScope[] /** Pin the grant to `/mcp/t/<slug>` instead of `/mcp`. */ slug?: string clientId?: string expiresAt?: Date } ): Promise<TestMcpConnection>
```

## createAgentRunWorkflow

function. Declared in `packages/kit-platform-cloudflare/src/agent-run.ts`.

The Workflow class over the app's host.

```ts
function createAgentRunWorkflow<E extends RegisteredBindings>(host: EnvHost<E> & CoreHost)
```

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

## createTestApiKey

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

A tenant API key created by `userId` (who must be a member), carrying the app's prefix (its `APP_SLUG`, as `kit.config` loads it).

```ts
async function createTestApiKey( db: KitDatabase, tenantId: string, userId: string, overrides: Partial<Omit<NewApiKey, 'keyHash' | 'keyPrefix'>> = {} )
```

## createTestEnv

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

A fresh env per call (KV and queue state are not shared between calls).

```ts
function createTestEnv(overrides: Partial<TestEnv> = {}): TestEnv
```

## createTestGlobalAdmin

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

A platform staff account (`users.isGlobalAdmin`), the gate for `/api/admin/*`.

```ts
function createTestGlobalAdmin(db: KitDatabase, overrides: Partial<NewUser> = {})
```

## createTestQueryClient

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

A fresh client with retries off so failing queries settle immediately.

```ts
function createTestQueryClient()
```

## createTestSession

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

A cookie session for `userId` (optionally pinned to `tenantId`).

```ts
async function createTestSession( db: KitDatabase, userId: string, tenantId?: string | null, options: { expiresInDays?: number; ip?: string; userAgent?: string } = {} ): Promise<string>
```

## createTestTenant

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

```ts
async function createTestTenant(db: KitDatabase, overrides: Partial<NewTenant> = {})
```

## createTestTenantWithUser

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

Tenant + one member in one call (default `owner`).

```ts
async function createTestTenantWithUser( db: KitDatabase, role: RegisteredRole = 'owner', userOverrides: Partial<NewUser> = {}, tenantOverrides: Partial<NewTenant> = {} )
```

## createTestUser

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

```ts
async function createTestUser(db: KitDatabase, overrides: Partial<NewUser> = {})
```

## createUploadRequest

function. Declared in `packages/kit-testkit/src/internal/uploads.ts`.

```ts
function createUploadRequest( env: TestEnv, headers: Record<string, string>, target: string, file: TestUploadFile, fields?: Record<string, unknown> ): Promise<Response>
```

## CronScope

interface. Declared in `packages/kit-testkit/src/fixtures/entry-points.ts`.

What one `runCron` tick runs.

```ts
interface CronScope
```

- `unit?: string` — Only the tasks this unit (a plugin's or domain's id, or a kit unit's) registers under the expression.
- `tasks?: readonly string[]` — Only the tasks with these names; each must be registered under the expression, or it throws.
- `tenants?: readonly string[]` — Only these organisations.
- `registry?: CronTable` — A table to dispatch instead of the one derived from the units.

## customEvents

function. Declared in `packages/kit-testkit/src/fixtures/ai.ts`.

The kit CUSTOM events of a run, `name` → `value`, in order.

```ts
function customEvents(events: KitAguiEvent[]): { name: string; value: unknown }[]
```

## deliverEvents

function. Declared in `packages/kit-testkit/src/internal/events.ts`.

```ts
async function deliverEvents(env: TestEnv, _db: Database): Promise<EventDelivery[]>
```

## directUpload

function. Declared in `packages/kit-testkit/src/internal/uploads.ts`.

All three steps; answers the CONFIRM response (or the first step's, when it refused).

```ts
async function directUpload( env: TestEnv, headers: Record<string, string>, target: string, file: TestUploadFile, fields?: Record<string, unknown> ): Promise<Response>
```

## enableMcp

function. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

Turn MCP on for a tenant (plus any other settings), as an admin's PUT would.

```ts
async function enableMcp( db: McpDatabase, tenantId: string, userId: string, patch: UpdateMcpSettingsRequest = {} )
```

## errorResponse

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

```ts
function errorResponse(status: number, error = 'Error', code?: string)
```

## EventDelivery

interface. Declared in `packages/kit-testkit/src/internal/events.ts`.

```ts
interface EventDelivery
```

- `subscriber: string` — `handler:<plugin id>:<name>`, `app:<name>` or `trigger:<agent key>:<index>`.
- `eventId: string`
- `outcome: 'ack' | 'retry'` — `ack` — delivered, or refused for good; `retry` — the subscriber threw and would be retried.

## FakeWorkflowStepOptions

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/cloudflare-workers.ts`.

```ts
interface FakeWorkflowStepOptions
```

- `events?: unknown[]` — Payloads handed to successive `waitForEvent` calls, in order.
- `onWait?: (wait: RecordedWait) => unknown | Promise<unknown>` — Called before each wait resolves — the test's stand-in for the resolve route, whose job in the real system is to flip `awaiting_input → running` BEFORE it wakes the instance.

## IDS

const. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

```ts
const IDS = { … }
```

## InterruptDeclinedError

class. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

A person said no to something whose rejection means STOP (`onReject: 'cancel_run'` — the default for an `approval`).

```ts
class InterruptDeclinedError extends Error
```

- `constructor( public readonly interruptId: string, /** What the person typed when they declined, if anything. */ public readonly note?: string )`

## json

function. Declared in `packages/kit-testkit/src/fixtures/request.ts`.

```ts
async function json<T = unknown>(res: Response): Promise<T>
```

## jsonResponse

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

JSON `Response` helper for `vi.stubGlobal('fetch', …)`.

```ts
function jsonResponse(body: unknown, status = 200)
```

## kitDefaultRoleMatrix

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

The kit's default cells (`kitRoles`, read from kit-core, never from the app's matrix), with every role the app declares added as the kit adds one (a copy of the built-in role it is `like`).

```ts
function kitDefaultRoleMatrix(): RoleMatrix<string>
```

## linkUserToTenant

function. Declared in `packages/kit-testkit/src/fixtures/auth.ts`.

Membership row, at ANY role the app registers (`RegisteredRole`: the kit's four and its own).

```ts
async function linkUserToTenant( db: KitDatabase, userId: string, tenantId: string, role: RegisteredRole = 'member', invitedByUserId: string | null = null )
```

## makeAgentRun

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

An agent run as `GET /api/agents/runs/:id` answers it (`useAgentRun`'s data).

```ts
function makeAgentRun(overrides: Partial<AgentRunWithEvents> = {}): AgentRunWithEvents
```

## makeSession

function.

A signed-in owner of Acme by default, its permissions packed from the app's units.

```ts
function makeSession(overrides?: Partial<SessionResponse>)
```

## makeTenant

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

```ts
function makeTenant(overrides: Partial<TenantSummary> = {}): TenantSummary
```

## makeUploadTicket

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

An upload ticket as `POST /api/uploads` answers it (what `api.upload` reads before the `PUT`), parsed through the schema its route contract answers.

```ts
function makeUploadTicket( overrides: Partial<CreateUploadResponse> = {} ): CreateUploadResponse
```

## makeUser

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

```ts
function makeUser(overrides: Partial<User> = {}): User
```

## markAppStale

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

Mark this tab stale, as when the server answers with a newer build than the one the tab loaded (kit-ui's `api/app-version`, `docs/CONCEPTS.md` §7 "Deploy skew").

```ts
async function markAppStale(serverBuild = 'test-newer-build'): Promise<void>
```

## mcpClient

function. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

The SDK client over `request()` — the real app, a real JSON-RPC exchange in either era.

```ts
async function mcpClient( env: TestEnv, token: string, options: { path?: string; mode?: 'legacy' | 'auto' | { pin: string } } = {} ): Promise<Client>
```

## mcpTestEnv

function. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

A test env whose deployment ships the MCP server.

```ts
function mcpTestEnv(overrides: Record<string, unknown> = {}): TestEnv
```

## McpToolCallResult

interface. Declared in `packages/kit-testkit/src/fixtures/mcp.ts`.

What `callMcpTool` saw.

```ts
interface McpToolCallResult
```

- `listed: boolean` — The tool was in `tools/list` for this connection.
- `listing: Awaited<ReturnType<Client['listTools']>>['tools'][number] | null` — Its `tools/list` entry — name, title, annotations, schemas — when listed.
- `isError: boolean` — The call answered `isError` (a tool error — a limit, a refusal, an `ApiError`).
- `text: string | null` — The answer's text with the untrusted-data notice removed, or `null` when it was not listed.
- `json: unknown` — `text` parsed as JSON when it is JSON, else `null`.
- `structured: unknown` — `structuredContent`, when the tool declares an `outputSchema`.

## notFoundResponse

const. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

```ts
const notFoundResponse = () => …
```

## paged

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

`{ items, pagination }` for a one-page list response.

```ts
function paged<T>(items: T[], pageSize = 25)
```

## PlatformChatCall

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

What the platform model was asked, one entry per chat call.

```ts
interface PlatformChatCall
```

- `model: string`
- `messages: unknown[]`
- `tools: unknown[]`

## PlatformChatTurn

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

One model turn of scriptPlatformChat.

```ts
interface PlatformChatTurn
```

- `text?: string`
- `toolCalls?: Array<{ id?: string; name: string; input: unknown }>`
- `usage?: { inputTokens: number; outputTokens: number }`

## putUpload

function. Declared in `packages/kit-testkit/src/internal/uploads.ts`.

`PUT` to a ticket's URL with its headers (overridable, to test what the store refuses).

```ts
function putUpload( env: TestEnv, ticket: CreateUploadResponse, body: BufferSource | string, headers: Record<string, string> = ticket.headers ): Promise<Response>
```

## RecordedMessage

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

```ts
interface RecordedMessage<T = unknown>
```

- `body: T`
- `options?: unknown`

## renderWithProviders

function.

`renderWithProviders` mounts the same provider tree `App.tsx` does — the app's UI assembly → QueryClient → Auth → Ability → Router — so a plugin's page and nav item are exercised through the kit's REAL guards and the app it is installed in.

```ts
function renderWithProviders(ui: ReactElement, options?: ProviderOptions)
```

## request

function. Declared in `packages/kit-testkit/src/fixtures/request.ts`.

```ts
async function request( path: string, init: RequestInit = {}, options: RequestOptions = {} ): Promise<Response>
```

## requestBody

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

Body of the JSON request made to `"METHOD /path"`, or undefined if never called.

```ts
function requestBody(fetchMock: ReturnType<typeof vi.fn<FetchLike>>, key: string)
```

## RequestOptions

interface. Declared in `packages/kit-testkit/src/fixtures/request.ts`.

```ts
interface RequestOptions
```

- `env?: TestEnv` — Defaults to a fresh `createTestEnv()`.
- `app?: Hono<AppEnv>` — Another `Hono<AppEnv>` (e.g. a router under test) instead of the full app.
- `json?: unknown` — JSON body convenience — sets Content-Type and stringifies.

## resetAppVersion

function. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

Put the tab's build state back as a fresh page has it.

```ts
async function resetAppVersion(): Promise<void>
```

## roleCan

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

Whether `role` may `action` every `subject` record (an unconditional cell, `roleHolds`) in the matrix in force.

```ts
function roleCan(role: RegisteredRole, action: Actions, subject: CoreSubject): boolean
```

## roleThatCan

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

The highest-ranked role of the matrix in force that may `action` every `subject` record (an unconditional cell, `roleHolds`), or null when none may.

```ts
function roleThatCan(action: Actions, subject: CoreSubject): RegisteredRole | null
```

## roleThatCannot

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

The lowest-ranked role of the matrix in force that may NOT `action` a `subject` record it does not own (no unconditional cell), or null when every role may.

```ts
function roleThatCannot(action: Actions, subject: CoreSubject): RegisteredRole | null
```

## roleWhere

function. Declared in `packages/kit-testkit/src/fixtures/roles.ts`.

The highest-ranked role of the matrix in force whose compiled ability passes `test`, for a person of an organisation (by default the UI fixtures' `IDS.user` in `IDS.tenant`, so a record naming that person reads as theirs), or null when none does.

```ts
function roleWhere( test: (ability: AppAbility) => boolean, person: { readonly userId: string; readonly tenantId: string } = { userId: IDS.user, tenantId: IDS.tenant, } ): RegisteredRole | null
```

## RouteTable

type. Declared in `packages/kit-testkit/src/fixtures/ui.ts`.

`{ 'GET /api/members': handler }`; the method defaults to GET when omitted from the key.

```ts
type RouteTable = Record< string, Response | unknown | ((init: RequestInit | undefined, url: URL) => Response | unknown) >
```

## rulesFor

function.

Packed rules exactly as the server emits them for a role of the app's, for `IDS.user`.

```ts
function rulesFor( role: RegisteredRole | null, isGlobalAdmin?: boolean, features?: string[], userId?: string )
```

## runAgent

function. Declared in `packages/kit-testkit/src/internal/agent-runs.ts`.

```ts
async function runAgent(env: TestEnv, db: AgentsDatabase, options: RunAgentOptions)
```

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
