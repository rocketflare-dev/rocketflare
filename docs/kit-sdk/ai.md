# `@rocketflare/kit-sdk/ai`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ai.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Agent tools and agents, as a plugin writes them.

**Functions:** [`agentCtx`](#agentctx) · [`anyTermTsquery`](#anytermtsquery) · [`candidatePoolSize`](#candidatepoolsize) · [`chatModelAvailable`](#chatmodelavailable) · [`defineChatContext`](#definechatcontext) · [`defineTool`](#definetool) · [`describeAiError`](#describeaierror) · [`fuseByRank`](#fusebyrank) · [`isolateName`](ai-2.md#isolatename) · [`isRetryableAiError`](ai-2.md#isretryableaierror) · [`jobAi`](ai-2.md#jobai) · [`listAgents`](ai-2.md#listagents) · [`listBindableAgents`](ai-2.md#listbindableagents) · [`recordUsage`](ai-2.md#recordusage) · [`sameApprovalState`](ai-2.md#sameapprovalstate) · [`toolCtx`](ai-3.md#toolctx) · [`toolInputSchema`](ai-3.md#toolinputschema) · [`unitAi`](ai-3.md#unitai)

**Constants:** [`APPROVAL_CARD_LIMITS`](#approval_card_limits)

**Classes:** [`AiError`](#aierror) · [`AiNotConfiguredError`](#ainotconfigurederror) · [`StructuredOutputError`](ai-2.md#structuredoutputerror)

**Interfaces:** [`AgentContext`](#agentcontext) · [`AgentCtx`](#agentctx-1) · [`AgentDecide`](#agentdecide) · [`AgentEvent`](#agentevent) · [`AgentInterruptAnswer`](#agentinterruptanswer) · [`AgentInterruptAsk`](#agentinterruptask) · [`AgentSummary`](#agentsummary) · [`ChatContextInput`](#chatcontextinput) · [`ChatMessage`](#chatmessage) · [`Decision`](#decision) · [`EgressGuard`](#egressguard) · [`FusedItem`](#fuseditem) · [`InterruptRequest`](ai-2.md#interruptrequest) · [`JobAi`](ai-2.md#jobai-1) · [`MapOptions`](ai-2.md#mapoptions) · [`McpToolAnnotations`](ai-2.md#mcptoolannotations) · [`ModelCallOptions`](ai-2.md#modelcalloptions) · [`OnceOptions`](ai-2.md#onceoptions) · [`PersonCtx`](ai-2.md#personctx) · [`PickOptions`](ai-2.md#pickoptions) · [`PickResult`](ai-2.md#pickresult) · [`SiftOptions`](ai-2.md#siftoptions) · [`SiftResult`](ai-2.md#siftresult) · [`StreamingToolCall`](ai-2.md#streamingtoolcall) · [`StructuredCallOptions`](ai-2.md#structuredcalloptions) · [`Tool`](ai-2.md#tool) · [`ToolApproval`](ai-2.md#toolapproval) · [`ToolCallInfo`](ai-3.md#toolcallinfo) · [`ToolCallToAuthorize`](ai-3.md#toolcalltoauthorize) · [`ToolCtx`](ai-3.md#toolctx-1) · [`ToolLoopCheckpoint`](ai-3.md#toolloopcheckpoint) · [`ToolLoopResult`](ai-3.md#toolloopresult) · [`ToolLoopStep`](ai-3.md#toolloopstep) · [`ToolMcpOptions`](ai-3.md#toolmcpoptions) · [`ToolRequester`](ai-3.md#toolrequester) · [`UnitAi`](ai-3.md#unitai-1) · [`UnitAiDeps`](ai-3.md#unitaideps) · [`UsageInput`](ai-3.md#usageinput)

**Types:** [`AgentToolContext`](#agenttoolcontext) · [`AiErrorCode`](#aierrorcode) · [`ApprovalCard`](#approvalcard) · [`ApprovalCardRow`](#approvalcardrow) · [`ApprovalCardState`](#approvalcardstate) · [`BindableAgent`](#bindableagent) · [`ChatContextTools`](#chatcontexttools) · [`ChatModelContext`](#chatmodelcontext) · [`DefinedTool`](#definedtool) · [`ImageBlock`](#imageblock) · [`ImageMediaType`](ai-2.md#imagemediatype) · [`McpToolScope`](ai-2.md#mcptoolscope) · [`ModelPrivacy`](ai-2.md#modelprivacy) · [`PluginAgent`](ai-2.md#pluginagent) · [`PluginStructuredOptions`](ai-2.md#pluginstructuredoptions) · [`PluginToolLoopOptions`](ai-2.md#plugintoolloopoptions) · [`StopReason`](ai-2.md#stopreason) · [`ToolApprovalCard`](ai-3.md#toolapprovalcard) · [`ToolAuthorization`](ai-3.md#toolauthorization) · [`ToolLoopExhaustion`](ai-3.md#toolloopexhaustion) · [`ToolSurface`](ai-3.md#toolsurface)

## AgentContext

interface. Declared in `packages/kit-agents/src/definition.ts`.

What `run()` receives.

```ts
interface AgentContext<Input = unknown>
```

- `db: Database`
- `cfg: AppConfig`
- `env: AgentRunEnv`
  - `JOBS_QUEUE?: JobsQueue | null`
- `platform: Pick<Platform, 'ai' | 'storage' | 'jobs'>` — The run's capabilities an agent reaches.
- `units: readonly CoreUnit[]` — The app's units (`kit.units`).
- `contracts: KitContracts` — The app's contracts (`kit.contracts`), beside `units`.
- `logger: Logger`
- `tracer: Tracer`
- `tenantId: string`
- `runId: string`
- `userId: string | null` — Who asked (attached to usage and the trace); null for a system-triggered run.
- `actor?: Actor` — Who the run acts as.
- `subject: RunSubject | null` — The record the run is about (`{ type, id }`), set when it was started; null for none.
- `actAs?: { readonly userId: string; readonly triggerKey: string } | null` — The person the run acts as on integrations (`AgentEventTrigger.actAs`); null for none.
- `input: Input` — Validated against `meta.inputSchema` at enqueue AND before `run()`.
- `emit(event: AgentEvent): Promise<void>` — Append a durable progress event (+ realtime nudge).
- `nudge(entity: string, id?: string): void` — Tell this organisation's open screens that one of THIS unit's entities changed — `entity.changed { entity, id }`, sent at once (the step awaits it before it ends).
- `checkCancelled(): Promise<void>` — Throws `AgentCancelledError` when the run was asked to stop — call between model turns.
- `signal: AbortSignal` — Aborts the moment a cancel is requested (polled every few seconds while the attempt runs).
- `chat: { client: ChatClient; model: string; maxOutputTokens: number }` — The resolved (traced) client for `meta.promptKey` and the model/max_tokens to pass it.
- `tools: Tool[]` — The built-in tools, tenant-scoped to this run (`tools/`: `search_knowledge` over everything indexed in the knowledge base, `get_document` to read one in full or by window).
- `checkpoint: { load(): Promise<ToolLoopCheckpoint | null> save(checkpoint: ToolLoopCheckpoint): Promise<void> }` — The tool loop's resume point for THIS run.
- `journal: ToolLoopJournal` — The tool loop's journal (`agent_run_turns`) — hand it to `runToolLoop` as `journal`.
  - `open(key: string): Promise<ToolLoopRecord>` — Open one loop's record.
  - `onEvent?: (event: ToolLoopEvent) => void | Promise<void>` — The run's default timeline for a loop that passes no `onEvent` of its own.
  - `requesterUrls?: ReadonlySet<string>` — The URLs the person who requested the run wrote in its input (`requesterUrlsForRun`).
  - `questions?: ReadonlyMap<string, ToolQuestionAnswer>` — The answers to what tools' services asked in this run, by the model's `toolCallId`.
- `admission: ToolLoopAdmission` — The run's judgement of a tool loop — hand it to `runToolLoop` as `admission`, which REQUIRES it.
- `once<T>(key: string, fn: () => Promise<T>, options?: OnceOptions): Promise<T>` — Run `fn` at most once per `key` across every attempt of this run, replaying its recorded result afterwards.
- `committed(value: unknown): Promise<void>` — Record what this run has durably done, past its point of no return — the record it saved, the booking it made — so a run that fails or is cancelled later still says what was kept.
- `spawn<Output = unknown>(key: string, agentKey: AgentKey, input: unknown): Promise<Output>` — Start another agent as a CHILD run — its own instance and attempts, `parent_run_id` = this run — and resolve with its output.
- `interrupt(ask: AgentInterruptAsk): Promise<AgentInterruptAnswer>` — Ask a person, and suspend the run until they answer.
- `steering(): Promise<AgentSteeringNote[]>` — Notes a person has sent to this run and that this run has not seen yet — delivered **exactly once** across every attempt (`agent_run_effects`, keyed by the note's event id), so a step retry never replays them.
- `artifact(input: AgentArtifactInput): Promise<AgentArtifact>` — Record something the run PRODUCED that a person opens — a draft, a table, the document it wrote.
- `approvals: ReadonlyMap<string, ToolApproval>` — Answers to this run's gated TOOL calls, keyed by `toolCallId` — hand it to `runToolLoop` as `approvals`.
- `decide: AgentDecide` — Ask typed questions about a state and get probabilities back — `ctx.decide(key, { state, questions })`, or the shapes `ctx.decide.sift(key, …)` (the same yes/no of every item, one decision) and `ctx.decide.pick(key, …)` (one item, or none).
- `prompt(vars?: Record<string, string | undefined>, promptKey?: RegistryPromptKey): Promise<string>` — `resolvePrompt(meta.promptKey, vars)` with `appName`/`tenantName` pre-filled.
- `step( key: string, label: string, status: 'running' | 'done' | 'error', detail?: string ): Promise<void>` — Shortcut for a `step` event.
- `scope(prefix: string): AgentContext<Input>` — This context with every keyed primitive — `once`, `decide`, `interrupt`, `artifact`, `step` — namespaced under `prefix`, so the same code can run for many items without their keys colliding.
- `map<T, R>( key: string, items: readonly T[], fn: (item: T, ctx: AgentContext<Input>) => Promise<R>, options?: MapOptions<T> ): Promise<R[]>` — Run `fn` over `items`, a few at a time (`fanout.ts`).
- `recordUsage(call: MeteredCall): Promise<void>` — Ledger a model call that did NOT go through `ctx.chat.client` or `ctx.decide` — a client of the agent's own.

## agentCtx

function.

Adapt the runtime's `AgentContext`.

```ts
function agentCtx<Input>( ctx: AgentContext<Input>, options: AgentCtxOptions = {} ): AgentCtx<Input>
```

## AgentCtx

interface.

What a plugin's `run(ctx)` is handed.

```ts
interface AgentCtx<Input = unknown>
```

- `db: Database` — The database; filter every query by `tenantId`.
- `config: PluginConfig` — The app's typed config.
- `env: PluginBindings` — The Worker's bindings, for a binding of the unit's own.
- `logger: AgentContext['logger']` — The run's structured logger.
- `tenantId: string` — The organisation the run belongs to.
- `runId: string` — This run's id (`agent_runs.id`).
- `userId: string | null` — Who asked; null for a system-triggered run.
- `actor: Actor` — Who the run acts as.
- `subject: RunSubject | null` — The record the run is about (`{ type, id }`), named when it was started; null for none.
- `input: Input` — Already validated against the agent's own `inputSchema`, twice.
- `integrations: ContextIntegrations` — The integrations this run may call by itself (`ctx.integrations.client({ integration })`), as the run's own actor.
- `nudge(entity: string, id?: string): void` — Refresh this organisation's screens of one of YOUR entities — `entity.changed { entity, id }`, sent at once.
- `tools: Tool[]` — The built-in knowledge tools plus every installed plugin's, bound to this run's scope.
- `storage(): StorageService` — R2 (the `FILES` bucket), or a 503 `storage_not_configured` — the same service every other context's `storage()` returns.
- `emit: TenantEmit` — Emit a declared plugin event in the run's organisation.
- `ingestDocument(input: Omit<PluginIngestTextInput, 'tenantId'>): Promise<PluginIngestResult>` — Index text in this organisation's knowledge base.
- `prompt(vars?: Record<string, string | undefined>): Promise<string>` — The system prompt for this agent's `promptKey`, with `appName`/`tenantName` filled in.
- `step( key: string, label: string, status: 'running' | 'done' | 'error', detail?: string ): Promise<void>` — A durable timeline row.
- `checkCancelled(): Promise<void>` — Throws when the run was asked to stop.
- `signal: AbortSignal` — Aborts when the run is asked to stop.
- `once<T>(key: string, fn: () => Promise<T>, options?: { inputs?: unknown }): Promise<T>` — Run `fn` at most once per `key` across every attempt, replaying its recorded result after.
- `committed(value: unknown): Promise<void>` — Record what this run has durably done, so a run that fails or is cancelled later still says what was kept.
- `spawn<Output = unknown>(key: string, agentKey: AgentKey, input: unknown): Promise<Output>` — Start another agent (a kit one or a plugin's) as a CHILD run and resolve with its output.
- `toolLoop(options: PluginToolLoopOptions): Promise<ToolLoopResult>` — The agentic loop, with this run's client, model, ceiling, approval plumbing and journal already bound.
- `structured<T>(options: PluginStructuredOptions<T>): Promise<T>` — One forced tool call, zod-validated, one retry with the issues fed back.
- `decide: AgentDecide` — Typed questions answered with probabilities.
- `interrupt(ask: AgentInterruptAsk): Promise<AgentInterruptAnswer>` — Ask the person a question and park the run until they answer — `approval`, `choice`, `input` or `form`.
- `readonly chatModel: { readonly provider: AiProvider; readonly model: string }` — The provider and model this run resolved to (per-agent `agent_models` assignment applied) — what `recordUsage` needs to ledger a `structured` call's `onUsage`.

## AgentDecide

interface. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

`ctx.decide` — callable, with the two shapes as properties.

```ts
interface AgentDecide
```

- `(key: string, request: DecisionRequest, options?: ModelCallOptions): Promise<Decision>`
- `sift<T>(key: string, options: SiftOptions<T>): Promise<SiftResult<T>>`
- `pick<T>(key: string, options: PickOptions<T>): Promise<PickResult<T>>`

## AgentEvent

interface. Declared in `packages/kit-agents/src/definition.ts`.

Emitted by the run into `agent_run_events` (and nudged to viewers).

```ts
interface AgentEvent
```

- `type: AgentRunEventType`
- `data: unknown`

## AgentInterruptAnswer

interface. Declared in `packages/kit-agents/src/definition.ts`.

The answer.

```ts
interface AgentInterruptAnswer
```

- `interruptId: string`
- `status: 'resolved' | 'cancelled'`
- `payload: unknown` — Validated against `interruptPayloadSchema(spec)` at the route — parse it with the same schema.
- `resolvedByUserId: string | null`

## AgentInterruptAsk

interface. Declared in `packages/kit-agents/src/definition.ts`.

What an agent asks a person through AgentContext.interrupt.

```ts
interface AgentInterruptAsk
```

- `key: string` — **Yours, and it must be stable across attempts.** A resumed or retried `execute` step re-enters `run()` from the TOP and reaches this call again; `(run_id, key)` is what makes the second call find the ANSWER rather than opening a second question.
- `spec: AgentInterruptSpec` — What is being asked, in the shape the panel needs to draw it.
- `toolCallId?: string` — The tool call this ask gates, when it gates one.

## AgentSummary

interface.

One registered agent, as a catalogue lists it.

```ts
interface AgentSummary
```

- `key: string`
- `title: string`
- `description: string`

## AgentToolContext

type.

What a unit's `tools(ctx)` builder is handed.

```ts
type AgentToolContext = CoreAgentToolContext
```

Members of `AgentToolContext` (`packages/kit-ai/src/tool-loop/internal/context.ts`):

- `db: Database`
- `cfg: AppConfig`
- `env: object` — The invocation's bindings, handed through untouched to a plugin's tools (`toolCtx(ctx).env`).
- `platform: Pick<Platform, 'ai' | 'storage'> & { readonly converter?: Platform['converter'] }` — What the kit's tools run on.
- `scope: AccessScope` — What this run may READ — the tenant AND the requesting person's groups.
- `can?: (action: Actions, subject: Subjects) => boolean` — The requester's CASL grant, from their current membership.
- `maxDocumentChars?: number` — Ceiling on one `get_document` window, in characters — the CALLER's budget, not the tool's.
- `requesterUrls?: ReadonlySet<string>` — URLs the requester wrote (`./requester-urls.ts`).
- `features?: readonly string[]` — The reader's effective feature flags, when the caller already has them (chat: the request's `auth.features`).
- `requester?: ToolRequester` — The person behind the call (`ToolRequester`); absent for a run nobody started, and for a run whose requester was since removed or blocked — whose `scope.domains` then opens no unit.
- `actAs?: { readonly userId: string; readonly triggerKey: string }` — The person an event-started run acts AS on integrations (the run's `actAsUserId`), with the key their consent is recorded under (the agent's key).
- `unitsOff?: ReadonlySet<string>` — For work nobody requested (a system run).
- `unitId?: string` — The unit whose `tools(ctx)` builder this context was handed to — stamped by `pluginTools`, so `toolCtx(ctx).unitRole` is the requester's role in THAT unit.
- `units: readonly ToolSourceUnit[]` — The app's units (`kit.units`), as the caller holds them.
- `contracts: KitContracts` — The app's contracts (`kit.contracts`), held beside `units`.
- `actor: Actor` — Who the tools act for.

## AiError

class. Declared in `packages/kit-ai/src/models/internal/errors.ts`.

```ts
class AiError extends Error
```

- `constructor( public readonly code: AiErrorCode, public readonly provider: AiProvider, message: string, public readonly status?: number, options?: { cause?: unknown } )`

## AiErrorCode

type. Declared in `packages/kit-ai/src/models/internal/errors.ts`.

```ts
type AiErrorCode = 'auth' | 'rate_limit' | 'invalid_request' | 'unavailable' | 'unknown'
```

## AiNotConfiguredError

class. Declared in `packages/kit-ai/src/models/internal/errors.ts`.

503 `ai_not_configured`.

```ts
class AiNotConfiguredError extends ServiceUnavailableError
```

- `constructor( scope: 'chat' | 'embeddings' = 'chat', readonly reason?: AiNotConfiguredReason )`

## anyTermTsquery

function. Declared in `packages/kit-ai/src/knowledge/internal/fusion.ts`.

The lexical half's query.

```ts
function anyTermTsquery(query: string): string | null
```

## APPROVAL_CARD_LIMITS

const. Declared in `packages/kit-contracts/src/ai/internal/approval-card.ts`.

What one card may hold, in characters unless it says otherwise.

```ts
const APPROVAL_CARD_LIMITS = Object.freeze(…)
```

## ApprovalCard

type. Declared in `packages/kit-contracts/src/ai/internal/approval-card.ts`.

```ts
type ApprovalCard = z.infer<typeof approvalCardSchema>
```

## ApprovalCardRow

type. Declared in `packages/kit-contracts/src/ai/internal/approval-card.ts`.

```ts
type ApprovalCardRow = z.infer<typeof approvalCardRowSchema>
```

## ApprovalCardState

type. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

Plain JSON, and dates.

```ts
type ApprovalCardState = | string | number | boolean | null | Date | readonly ApprovalCardState[] | { readonly [key: string]: ApprovalCardState | undefined }
```

## BindableAgent

type. Declared in `packages/kit-contracts/src/registry/agents.ts`.

```ts
type BindableAgent = z.infer<Registered['bindableAgentSchema']>
```

## candidatePoolSize

function. Declared in `packages/kit-ai/src/knowledge/internal/fusion.ts`.

"Retrieve wide, fuse narrow".

```ts
function candidatePoolSize(limit: number): number
```

## ChatContextInput

interface.

One kind of thing a chat may be about, as its unit writes it (`defineChatContext`).

```ts
interface ChatContextInput< Ref extends ZodType<Record<string, unknown>>, Hint extends ZodType<Record<string, unknown>>, >
```

- `kind: string` — `<unit id>.<name>`, lower-case.
- `ref: Ref` — What names the thing.
- `hint?: Hint` — What the person is looking at in it (a selected row), sent with each message.
- `open( me: PersonCtx, ref: z.output<Ref>, hint: z.output<Hint> | undefined ): Promise<ChatContextAnswer>` — What the chat is about now, for the person who asks.
- `guard?: ChatContextDefinition['guard']` — Who may use it, checked before `open`.
- `feature?: string` — The feature flag it is behind.
- `tools?: ChatContextTools` — The tools its assistant has.
- `readOnly?: boolean` — Only questions.
- `instructions?: string` — What the assistant is here for, in the unit's fixed words; never data.
- `maxTurns?: number` — Model turns one reply may take, 1 to 20 (chat's own is 6).

## ChatContextTools

type. Declared in `packages/kit-ai/src/tool-loop/internal/context.ts`.

The tools a chat about something offers.

```ts
type ChatContextTools = 'all' | readonly string[]
```

## ChatMessage

interface. Declared in `packages/kit-ai/src/models/types.ts`.

```ts
interface ChatMessage
```

- `role: 'user' | 'assistant'`
- `content: string | ContentBlock[]`

## chatModelAvailable

function.

Would a chat model resolve for this prompt key and tenant? Answers the same question `resolveChat` will, without building a client, so a plugin's route or UI can say "no model" up front instead of failing inside a run.

```ts
async function chatModelAvailable( ctx: Pick<PluginContext, 'db' | 'config'> & { platform: Pick<PluginPlatform, 'ai'> }, tenantId: string, promptKey: string ): Promise<boolean>
```

## ChatModelContext

type.

What `chatModelAvailable` reads of its context.

```ts
type ChatModelContext = Pick<PluginContext, 'db' | 'config' | 'env'> & Partial<Pick<PluginContext, 'platform'>>
```

From [`PluginContext`](types.md#plugincontext), only `db`, `config`, `env`.

## Decision

interface. Declared in `packages/kit-agents/src/runtime/internal/decisions.ts`.

What `ctx.decide(...)` resolves to.

```ts
interface Decision
```

- `decisionId: string`
- `answers: DecisionAnswers`
- `provider: string`
- `method: DecisionMethod`
- `model: string`
- `replayed: boolean` — True when this attempt read a recorded answer rather than asking.

## defineChatContext

function.

One kind of thing a chat on a page may be about, for `chatContexts` on a domain or a plugin.

```ts
function defineChatContext< Ref extends ZodType<Record<string, unknown>>, Hint extends ZodType<Record<string, unknown>> = ZodType<Record<string, unknown>>, >(input: ChatContextInput<Ref, Hint>): ChatContextDefinition
```

## DefinedTool

type.

A tool as defineTool takes it.

```ts
type DefinedTool<Input> = Tool<Input> & { egress: boolean }
```

Members of [`Tool`](ai-2.md#tool).

Also:

- `egress: boolean`

## defineTool

function.

Declare a tool.

```ts
function defineTool<Input>(tool: DefinedTool<Input>): Tool<Input>
```

## describeAiError

function. Declared in `packages/kit-ai/src/models/internal/errors.ts`.

The actionable sentence for a person, derived from the code — never the vendor body.

```ts
function describeAiError(err: AiError): string
```

## EgressGuard

interface. Declared in `packages/kit-ai/src/tool-loop/internal/egress-guard.ts`.

A source rule on an egress tool that requests a URL.

```ts
interface EgressGuard
```

- `urlInput: string` — The input field holding the URL the handler requests (`'url'`).
- `urlFrom: readonly string[]` — Where that URL may come from without a person's approval.

## fuseByRank

function. Declared in `packages/kit-ai/src/knowledge/internal/fusion.ts`.

Reciprocal Rank Fusion of two ordered candidate lists (best first).

```ts
function fuseByRank<T>( dense: T[], lexical: T[], keyOf: (item: T) => string, k = RRF_K ): FusedItem<T>[]
```

## FusedItem

interface. Declared in `packages/kit-ai/src/knowledge/internal/fusion.ts`.

```ts
interface FusedItem<T>
```

- `item: T`
- `score: number`
- `rank: number`
- `denseRank: number | null`
- `lexicalRank: number | null`

## ImageBlock

type. Declared in `packages/kit-ai/src/models/types.ts`.

An image a person's turn carries, for a model that reads images.

```ts
type ImageBlock = | { type: 'image'; mediaType: ImageMediaType; data: string } | { type: 'image'; url: string }
```
