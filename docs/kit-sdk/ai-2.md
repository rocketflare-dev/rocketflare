# `@rocketflare/kit-sdk/ai`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ai.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Agent tools and agents, as a plugin writes them.

The contents are in [`@rocketflare/kit-sdk/ai`](ai.md).

## McpToolAnnotations

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

MCP's tool annotations — hints a client shows its person; never a security boundary.

```ts
interface McpToolAnnotations
```

- `readOnlyHint?: boolean`
- `destructiveHint?: boolean`
- `idempotentHint?: boolean`
- `openWorldHint?: boolean`

## McpToolScope

type. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

The OAuth scope an MCP call needs.

```ts
type McpToolScope = 'mcp:read' | 'mcp:write'
```

## ModelCallOptions

interface. Declared in `packages/kit-contracts/src/ai/config.ts`.

Per-call model options, accepted by the tool loop, a structured call, `ctx.decide`, an agent's `meta.modelCall` and a unit's `ctx.ai.structured`.

```ts
interface ModelCallOptions
```

- `privacy?: ModelPrivacy`
- `requireConfigured?: boolean`
- `temperature?: number`
- `reasoning?: 'off' | ReasoningLevel`

## ModelPrivacy

type. Declared in `packages/kit-contracts/src/ai/config.ts`.

How private one model call is.

```ts
type ModelPrivacy = 'standard' | 'strict'
```

## OnceOptions

interface. Declared in `packages/kit-agents/src/definition.ts`.

How a replay treats one `ctx.once` — see AgentContext.once.

```ts
interface OnceOptions
```

- `replay?: 'serve' | 'rerun' | 'inner'` — `'serve'` (default) — hand back the recording; `'rerun'` — a live replay calls `fn` again (a pure model call); `'inner'` — every replay calls `fn` again and serves what is recorded INSIDE it.
- `inputs?: unknown` — What makes THIS call different from another with the same label — the query, the item id.

## PersonCtx

interface. Declared in `packages/kit-sdk/src/person.ts`.

The signed-in person, their organisation, and what a service does for them.

```ts
interface PersonCtx extends PluginContext, PluginAuth
```

- `readonly scope: AccessScope` — Tenant-wide visibility scope — hand it to a predicate, never to a query as a tenant id.
- `readonly groups: readonly GroupRef[]` — The reader's groups in this organisation, each with the name of the TYPE it belongs to.
- `readonly visibility: RequestVisibility` — Read and write who may see one of this plugin's own rows — see `RequestVisibility`.
- `guard(action: Actions, subject: Subjects): void` — 403 unless this role may `action` the `subject`.
- `can(action: Actions, subject: Subjects): boolean` — The same question without throwing — for branching, e.g. "may they also see the archived ones".
- `hasFeature(name: string): boolean` — `true` when this deployment ships the feature AND this organisation has it.
- `page<T>( items: T[], total: number, query: PaginationQuery ): { items: T[]; pagination: PaginationMeta }` — `{ items, pagination }` — the one list shape every consumer parses.
- `defer(fn: () => Promise<unknown>): void` — Run something that may outlive the response (an email, an audit write, a nudge).
- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Hand work to `JOBS_QUEUE`.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>` — `enqueue` for several jobs in one send.
- `nudge(entity: string, id?: string): void` — Tell this organisation's open tabs that a family of rows moved.
- `storage(): StorageService` — R2, or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `emit: TenantEmit` — Emit a declared plugin event in THIS organisation.
- `durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, key?: string): Stub` — A per-tenant Durable Object stub.
- `startAgentRun( input: Omit<StartAgentRunInput, 'tenantId' | 'triggeredBy'> ): Promise<StartedAgentRun>` — Start an agent run AS the signed-in person, in this organisation.
- `answerAgentRun( runId: string, answer: { interruptId: string; status: 'resolved' | 'cancelled'; payload?: unknown } ): Promise<AgentRunInterrupt>` — Answer an ask on a run of THIS unit's own agent, as the signed-in person.
- `cancelAgentRun(runId: string): Promise<AgentRun>` — Cancel a run of THIS unit's own agent, as the signed-in person, under the unit's own route guard, as `answerAgentRun`.
- `settleAgentRun(runId: string): Promise<AgentRunStatus>` — Settle one of this organisation's runs against the run engine now (`settleAgentRun` in `./agent-runs`, which says what settles).
- `readonly ai: UnitAi` — One structured model call in this organisation, on this unit's own prompt, as the signed-in person.
- `notFound(message?: string, code?: string): never` — Throw a 404 in the error envelope.
- `badRequest(message?: string, code?: string, details?: unknown): never` — Throw a 400 in the error envelope, `details` carried as is.
- `forbidden(message?: string, code?: string): never` — Throw a 403 in the error envelope.
- `unauthorized(message?: string): never` — Throw a 401 in the error envelope.
- `conflict(message?: string, code?: string, details?: unknown): never` — Throw a 409 in the error envelope, `details` carried as is.
- `unavailable(message?: string, code?: string): never` — Throw a 503 in the error envelope.
- `readonly realtime: Realtime` — The realtime handle, for a plugin service that takes `realtime?` the way core services do.

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`PluginAuth`](auth.md#pluginauth).

## PickOptions

interface. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

```ts
interface PickOptions<T> extends ModelCallOptions
```

- `items: readonly T[]`
- `instructions: string | string[]`
- `idOf?: (item: T, index: number) => string` — A stable id per item (an option id: `[A-Za-z0-9_.-]{1,64}`); defaults to the index.
- `describe: (item: T) => string` — The description the engine reads for each item — it never sees the id.
- `none?: string` — What `none` means, in your words.
- `context?: unknown`

Inherited from [`ModelCallOptions`](#modelcalloptions).

## PickResult

interface. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

```ts
interface PickResult<T>
```

- `item: T | null`
- `p: number` — The chosen option's probability (of `none` when nothing was picked).
- `confidence: number`
- `decision: Decision`

## PluginAgent

type.

A plugin's agent, as `ServerPlugin.agents` takes it.

```ts
type PluginAgent<Input = unknown, Output = unknown> = AgentDefinition<Input, Output>
```

Members of `AgentDefinition` (`packages/kit-agents/src/definition.ts`):

- `run(ctx: AgentContext<Input>): Promise<Output>`

Inherited from `AgentEntry` (`packages/kit-agents/src/definition.ts`):

- `meta: AgentMeta<Input, Output>`
  - `key: AgentKey` — The agent's key, unique among the app's agents.
  - `title: string` — The name a person sees in the agent list and on a run.
  - `description: string` — One line saying what the agent does, shown under its title.
  - `inputSchema: z.ZodType<Input, unknown>` — Validates a run's input at the route and again before `run()`.
  - `outputSchema: z.ZodType<Output, unknown>` — Validates what `run()` returns before the run persists it as its output.
  - `promptKey: z.infer<typeof promptKeySchema>` — Registry prompt (and `agent_models` assignment key) the agent runs with.
  - `exclusive: boolean` — True.
  - `approvers?: z.infer<typeof agentApproversSchema>` — Who may answer this agent's interrupts.
  - `feature?: FeatureName` — A feature flag this agent ships behind (a rollout switch, `CONCEPTS §15`).
  - `startedBy?: 'unit'` — `'unit'` means only its unit's code starts this agent (`RequestCtx.startAgentRun` from its own unit or one that `dependsOn` it, a job's or a trigger's start), as a domain's page starts its own agents.
  - `budget?: AgentBudget` — What ONE run of this agent may spend (`maxTokens` / `maxCostUsd`), overriding `AGENT_RUN_MAX_TOKENS` / `AGENT_RUN_MAX_COST_USD`, and what all its runs may spend per day or hold at once (`dailyCostUsd` / `maxActiveRuns`).
  - `policy?: AgentPolicy` — How far ONE run's tool loop may go, and what happens when it runs out.
  - `version?: number` — The agent's version, `1` when absent.
  - `pinned?: boolean` — True keys `ctx.once` calls by their order, not their data.
  - `onVersionChange?: AgentVersionChangePolicy` — What a run does when it resumes (a retry, or an answered ask) under a different AgentMeta.version than the one it recorded.
  - `hitl?: AgentHitl` — Human-in-the-loop timing for this agent's asks.
  - `maxAutonomy?: MaxAutonomy` — The highest autonomy tier this agent's tool loops may compute to — a guard against a later tool change raising it unnoticed.
  - `modelCall?: ModelCallOptions` — Model options for every model call of every run of this agent.
- `triggers?: readonly AgentEventTrigger<EventName, Input>[]` — Plugin events that START this agent on their own — `eventTrigger(event, { where?, input })` from `@rocketflare/kit-sdk/agent-runs`.
- `bindable?: readonly AgentEventBinding<EventName, Input>[]` — Plugin events this agent OPTS IN to being started by when a subject names it — an editor pointing a form block at it.

## PluginStructuredOptions

type.

`callStructuredTool` minus what the runtime supplies.

```ts
type PluginStructuredOptions<T> = Omit< CallStructuredToolOptions<T>, 'model' | 'maxTokens' > & { maxTokens?: number }
```

Members of `CallStructuredToolOptions` (`packages/kit-ai/src/tool-loop/agent-loop.ts`), without `model`, `maxTokens`:

- `system: SystemPrompt`
- `messages: ChatMessage[]`
- `tool: { name: string; description: string; schema: ZodType<T> }`
- `signal?: AbortSignal`
- `cache?: boolean` — Breakpoint on the system prefix — only worth it if this prompt re-runs (default off).
- `onUsage?: (usage: TokenUsage) => void` — Usage tap (the sum of both attempts when a retry happens).

Inherited from [`ModelCallOptions`](#modelcalloptions).

Also:

- `maxTokens?: number`

## PluginToolLoopOptions

type.

`runToolLoop` minus what the runtime supplies.

```ts
type PluginToolLoopOptions = Omit< RunToolLoopOptions, 'model' | 'maxTokens' | 'approvals' | 'runApproved' | 'journal' | 'admission' > & { maxTokens?: number }
```

Members of `RunToolLoopOptions` (`packages/kit-ai/src/tool-loop/agent-loop.ts`), without `model`, `maxTokens`, `approvals`, `runApproved`, `journal`, `admission`:

- `system: SystemPrompt`
- `messages: ChatMessage[]` — Seed conversation — usually one user message.
- `tools: Tool[]` — Read tools (with handlers) PLUS the terminal tool (no handler).
- `maxTurns?: number` — Hard cap on model turns (live agents pass `cfg.AGENT_MAX_TURNS`).
- `onStep?: (step: ToolLoopStep) => void | Promise<void>` — Called once per turn (before tools run) so callers can stream live progress.
- `onEvent?: (event: ToolLoopEvent) => void | Promise<void>` — Fine-grained transcript.
- `resume?: ToolLoopCheckpoint` — Pick up a previous attempt instead of replaying it.
- `onCheckpoint?: (checkpoint: ToolLoopCheckpoint) => void | Promise<void>` — Awaited at the end of each turn, after that turn's messages are appended.
- `signal?: AbortSignal`
- `onInterrupt?: (requests: InterruptRequest[]) => Promise<'throw' | 'return'>` — Called with the open gates before the loop stops for them.
- `beforeTurn?: (turn: number) => Promise<ChatMessage[] | undefined>` — Awaited at the top of every turn, BEFORE the model is called.
- `policy?: AgentPolicy` — The run's limits and what running out means (`AgentMeta.policy`) — pass the agent's `meta.policy`.
- `onExhausted?: (reason: ToolLoopExhaustion) => void | Promise<void>` — Awaited once before the `'final-answer'` salvage call, so a caller can show it is recovering.
- `authorizeTool?: (call: ToolCallToAuthorize) => ToolAuthorization | Promise<ToolAuthorization>` — Decide, before anything else happens to it, whether a tool call may run at all — a deny by POLICY, where `requiresApproval` asks a PERSON.
- `key?: string` — This loop's name in the journal, stable across attempts.

Inherited from [`ModelCallOptions`](#modelcalloptions).

Also:

- `maxTokens?: number`

## recordUsage

function. Declared in `packages/kit-ai/src/spend/usage.ts`.

Returns the cost it froze onto the row (null when the model has no price).

```ts
async function recordUsage(db: AiSpendDatabase, input: UsageInput): Promise<number | null>
```

## SiftOptions

interface. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

```ts
interface SiftOptions<T> extends ModelCallOptions
```

- `items: readonly T[]`
- `instructions: string | string[]` — The yes/no asked of EVERY item — complete in itself; the item is `` `items[i]` `` in the state.
- `criteria?: { true: string; false: string }`
- `describe?: (item: T) => unknown` — Shown to the engine instead of the raw item (keep it small: the state is billed per token).
- `context?: unknown` — Shared context every item is judged against (the question being researched, the customer…).
- `threshold?: number` — Keep an item when P(yes) ≥ this.

Inherited from [`ModelCallOptions`](#modelcalloptions).

## SiftResult

interface. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

```ts
interface SiftResult<T>
```

- `kept: T[]`
- `p: number[]` — P(yes) per item, in input order.
- `decision: Decision`

## StopReason

type. Declared in `packages/kit-ai/src/models/types.ts`.

```ts
type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | 'unknown'
```

## StreamingToolCall

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

```ts
interface StreamingToolCall
```

- `id: string`
- `name: string`
- `input: unknown`
- `result?: string`
- `isError?: boolean`

## StructuredCallOptions

interface.

What `ctx.ai.structured` takes.

```ts
interface StructuredCallOptions<S extends ZodType> extends ModelCallOptions
```

- `promptKey: string` — A key THIS unit registered in its `prompts`.
- `vars?: Record<string, string | undefined>` — `{{variables}}` for the prompt, over the defaults `appName` and `tenantName`.
- `input: string` — What the model reads as the person's turn.
- `images?: readonly ImageBlock[]` — Images the model reads after `input`.
- `schema: S` — The answer's shape.
- `feature: string` — The `ai_usage` label.
- `model?: string` — A model id of the resolved provider, in place of the one the chain picked.
- `maxTokens?: number` — Output tokens for one call; default the resolved ceiling (`AGENT_MAX_OUTPUT_TOKENS`).

Inherited from [`ModelCallOptions`](#modelcalloptions).

## StructuredOutputError

class. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

```ts
class StructuredOutputError extends Error
```

- `constructor( message: string, public readonly issues?: unknown )`

## Tool

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

A tool the model may call.

```ts
interface Tool<Input = unknown>
```

- `name: string`
- `description: string`
- `label?: string` — What the kit chat shows a person while this tool runs (`'Looking up a customer'`), in place of the wire name.
- `promptHint?: string` — One sentence for the model about when to use this tool, appended to the system prompt on the turns this tool is offered (chat and agent runs) and on no other — so an app need not rewrite the `chat` prompt to explain its tools.
- `schema: ZodType<Input>` — zod schema for the input — validated before `handler` runs and rendered to JSON Schema for the model.
- `handler?(input: Input, call?: ToolCallInfo): Promise<string>` — Method syntax on purpose.
- `sideEffects?: boolean` — The handler changes something outside the run — sends, writes, charges.
- `egress: boolean` — **Can this tool send your data outside your organisation — by email, a webhook, a web request, or by publishing a page?** `true` for a handler that emails, calls a webhook, fetches a URL, calls a remote MCP tool, or writes something another organisation or the public can see (a published page).
- `readsContent?: boolean` — The tool returns this organisation's text for the model to read — a document, a message, a record's free text.
- `egressGuard?: EgressGuard` — **A source rule on an egress tool that requests a URL** (`fetch_page`).
- `egressAccepted?: string` — **A recorded acceptance of this tool's egress**, naming who receives it and why that is acceptable (`'the query goes to the organisation's contracted search provider'`).
- `durable?: boolean` — The handler is safe to run again with the same ToolCallInfo.idempotencyKey — the system it writes to deduplicates on it.
- `requiresApproval?: boolean` — Gate this call on a person.
- `requiresApprovalWhen?(input: Input): boolean` — Gate only the calls that matter (`input => input.recipients.length > 10`), overriding Tool.requiresApproval.
- `approvalMessage?: string` — The question a person is asked.
- `approvalCard?(input: Input): Promise<ToolApprovalCard> | ToolApprovalCard` — **What the person reads before they approve this call in chat**, worked out here from the parsed input.
- `allowEdits?: boolean` — May the approver change the arguments before approving? The route re-validates the edit.
- `onReject?: 'cancel_run' | 'tell_model'` — What a rejection does.
- `surfaces?: readonly ToolSurface[]` — Where the tool is offered.
- `cards?(result: string, input: Input): readonly UnitChatCard[]` — **Cards for the chat** (`UnitChatCard`).
- `mcp?: ToolMcpOptions` — How the tool reads to an MCP client.
- `remoteMcp?: { readonly serverId: string; readonly slug: string }` — **A remote MCP server's tool**, offered here by `kit:integrations`.

## ToolApproval

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

An answered gate, as the loop consumes it — keyed by `toolCallId` in RunToolLoopOptions.approvals, built by the runtime from the resolved rows.

```ts
interface ToolApproval
```

- `interruptId: string`
- `status: 'resolved' | 'cancelled'` — AG-UI's own vocabulary.
- `input?: unknown` — Replaces the model's arguments when the approver edited them (`allowEdits`); re-validated server-side.
- `note?: string`
- `onReject: 'cancel_run' | 'tell_model'` — What this rejection means — `rejectionFor(spec)`, resolved once by the runtime.
- `approvedCall: { name: string; input: unknown } | null` — The call the person was shown (`spec.tool`).
- `approvedByUserId?: string | null` — Who answered — what the audit record names as the approver.

## ToolApprovalCard

type. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

What Tool.approvalCard returns.

```ts
type ToolApprovalCard = ApprovalCard & { /** * What the card does not print and the approval depends on: a version, the ids affected. Any JSON. * Only its digest is kept, to be compared on Approve; nobody is shown it. */ state?: unknown }
```

Members of [`ApprovalCard`](ai.md#approvalcard).

Also:

- `state?: unknown` — What the card does not print and the approval depends on.

## ToolAuthorization

type. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

`true` / `{ allow: true }` runs the call; `false` / `{ allow: false, reason }` refuses it.

```ts
type ToolAuthorization = boolean | { allow: boolean; reason?: string }
```

## ToolCallInfo

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

What a handler is told about the call it is answering.

```ts
interface ToolCallInfo
```

- `toolCallId?: string` — The model's id for this call; absent only when a handler is run outside a loop.
- `idempotencyKey?: string` — Stable across every attempt of the run — the same call re-run after a crash carries the same key.

## ToolCallToAuthorize

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

What RunToolLoopOptions.authorizeTool is asked about.

```ts
interface ToolCallToAuthorize
```

- `name: string`
- `input: unknown`
- `toolUseId: string`
- `turn: number`

## toolCtx

function.

Adapt the runtime's tool context.

```ts
function toolCtx(ctx: AgentToolContext): ToolCtx
```

## ToolCtx

interface.

What `ServerPlugin.tools(ctx)` is handed, spelled as the plugin surface rather than as the runtime's internal shape.

```ts
interface ToolCtx
```

- `db: Database`
- `config: PluginConfig`
- `env: PluginBindings`
- `platform: Pick<PluginPlatform, 'ai' | 'storage' | 'converter'>` — The capabilities a tool runs on, the run's own.
- `scope: AccessScope`
- `tenantId: string` — The run's tenant — `scope.tenantId`, surfaced because every query needs it.
- `can: AbilityCheck` — Does the requester hold this CASL grant now? Offer a tool that writes only when they hold your subject's manage (`ctx.can('manage', MY_SUBJECT)`) — never decide that from `scope.bypass`, which is the row-visibility flag and is true for roles your grants treat as read-only.
- `maxDocumentChars?: number` — The CALLER's budget for one document window, in characters.
- `requesterUrls: ReadonlySet<string>` — The http(s) URLs the person behind this call wrote themselves, normalised with `new URL()` and no fragment.
- `storage(): StorageService` — R2 (the `FILES` bucket), or a 503 `storage_not_configured` — the same service every other context's `storage()` returns.
- `features(): Promise<readonly string[]>` — The feature keys the run's organisation has — what `ctx.features(tenantId)` answers in a job.
- `requester: ToolRequester | null` — The person behind this call — their role, the admin-level flag (owner, admin, support or a global admin) and their groups with each group's TYPE name — or `null` for a run nobody started.
- `unitRole: MembershipRole | null` — The requester's role inside the unit whose `tools(ctx)` builder this is — their tenant role, raised by a domain grant one of their groups holds here.
- `isUnitAdmin: boolean` — Admin-level inside this unit (a global admin always is); `false` with no requester.
- `units: PluginContext['units']` — The app's units, as the run was handed them.
- `actor: Actor` — Who the tools act for.
- `integrations: ContextIntegrations` — The integrations the requester's call may use (`./integrations`).
- `asPerson(): PersonCtx` — The person who asked, as a route's service takes them.

## toolInputSchema

function. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

JSON Schema (draft-07, `$schema` stripped) for a tool input.

```ts
function toolInputSchema(schema: ZodType): JsonSchema
```

## ToolLoopCheckpoint

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

Everything a later attempt needs to carry on where this one stopped.

```ts
interface ToolLoopCheckpoint
```

- `messages: ChatMessage[]` — The transcript as of the end of a turn — the seed plus every assistant/tool turn since.
- `turns: number` — Turns spent across ALL attempts, so `maxTurns` is a run budget rather than a per-attempt one.
- `usage: TokenUsage` — Tokens billed across all attempts (see `runtime.ts` on why this cannot double-count).
- `activeMs?: number` — Milliseconds of active loop time across all attempts — what `policy.maxDurationSeconds` counts.
