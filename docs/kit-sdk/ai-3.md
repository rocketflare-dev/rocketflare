# `@rocketflare/kit-sdk/ai`, part 3

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ai.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Agent tools and agents, as a plugin writes them.

The contents are in [`@rocketflare/kit-sdk/ai`](ai.md).

## Tool

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

A tool the model may call.

```ts
interface Tool<Input = unknown>
```

- `name: string`
- `description: string`
- `label?: string | { bivarianceHack(input: NoInfer<Input>): string }['bivarianceHack']` — What the kit chat shows a person while this tool runs (`'Looking up a customer'`), in place of the wire name.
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
- `asksInRuns?: true` — In an agent run it asks a person before every call, as requiresApproval does, though in chat it does not.
- `ownContextCheck?: string` — In a chat on a page (`defineChatContext`), the kit refuses a call that acts and names another record than the open one in a field the context's ref has too (`leadId`).
- `approvalMessage?: string` — The question a person is asked.
- `approvalCard?( input: Input, call?: Pick<ToolCallInfo, 'context' | 'thread'> ): Promise<ToolApprovalCard> | ToolApprovalCard` — **What the person reads before they approve this call in chat**, worked out here from the parsed input.
- `alwaysAllowWarning?: string` — On an integration's tool.
- `allowEdits?: boolean` — May the approver change the arguments before approving? The route re-validates the edit.
- `onReject?: 'cancel_run' | 'tell_model'` — What a rejection does.
- `surfaces?: readonly ToolSurface[]` — Where the tool is offered.
- `isFailure?: (text: string) => boolean` — Does this answer say the call failed? Asked after a call a person approved in chat, so its card never says "done" over a failure.
- `failureType?: (text: string) => string | null` — What kind of failure this answer says it was, for the tool's span (`error.type`).
- `cards?(result: string, input: Input): readonly UnitChatCard[]` — **Cards for the chat** (`UnitChatCard`).
- `mcp?: ToolMcpOptions` — How the tool reads to an MCP client.
- `remoteMcp?: { readonly serverId: string; readonly slug: string }` — **A remote MCP server's tool**, offered here by `kit:integrations`.
- `ownChoice?: { readonly integrationId: string /** The AI tool connection's server; null for an integration the code declares. */ readonly mcpServerId: string | null readonly toolName: string /** The tool's {@link Tool.alwaysAllowWarning}: show it before that answer is taken. */ readonly warning?: string }` — Set only by `kit:integrations`, when a call would use the requester's own account.
- `service?: string` — The connected service this tool acts in, by the name a person knows it by ("Google").
- `cardText?: string` — What the tool's card takes its one sentence from.
- `longText?: { readonly text: string; readonly description: string }` — Set where Tool.description holds only the opening of a service's own words.
- `onlyWithoutCards?: true` — The tool is of no use where there are cards, because `load_tools` does what it does.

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
type ToolApprovalCard = ApprovalCard & { /** * What the card does not print and the approval depends on: a version, the ids affected. Plain * JSON or dates: a `Set`, a `Map`, an instance, `NaN` or `undefined` in a list is refused, for * two of those would compare equal. Only its digest is kept, to be compared on Approve; nobody * is shown it. */ state?: ApprovalCardState }
```

Members of [`ApprovalCard`](ai.md#approvalcard).

Also:

- `state?: ApprovalCardState` — What the card does not print and the approval depends on.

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

- `surface?: ToolSurface` — Where the call came from, always the kit's own word.
- `toolCallId?: string` — The model's id for this call; absent only when a handler is run outside a loop.
- `idempotencyKey?: string` — Stable across every attempt of the run — the same call re-run after a crash carries the same key.
- `approvedState?: ApprovalCardState` — The `state` of the card the person approved this call by (Tool.approvalCard), as JSON (a date is its ISO string).
- `canAsk?: true` — The kit can put a service's question to a person from this call.
- `answered?: { readonly choice: string; readonly resume: unknown }` — The person's answer to the question this call stopped at, and what the handler left with it.
- `context?: ChatContextRef` — What the chat this call was made in is about, for a chat on a page (`defineChatContext`).
- `thread?: string` — Which conversation or connection this call belongs to.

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

## ToolCardsOption

type. Declared in `packages/kit-ai/src/tool-loop/tool-cards.ts`.

How a loop sends many tools (`toolCards` on `runToolLoop`, `runStreamingChat` and what calls them).

```ts
type ToolCardsOption = | false | { /** Tools of a service that are sent in full on every turn, by the name the model calls. */ readonly always?: readonly string[] /** Tools an earlier reply of the same conversation used, newest first: sent at once, up to a limit. */ readonly used?: readonly string[] }
```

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

## ToolLoopExhaustion

type. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

Why a loop under a AgentPolicy ran out of road.

```ts
type ToolLoopExhaustion = | 'max_turns' | 'no_tool_call' | 'max_tool_calls' | 'max_duration' | 'repeated_failures'
```

## ToolLoopResult

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

```ts
interface ToolLoopResult
```

- `terminalInput: unknown | null` — The terminal tool's validated input, or null if the loop ended without one.
- `terminalTool: string | null`
- `turns: number`
- `stopReason: StopReason | ToolLoopExhaustion | 'interrupt'`
- `usage: TokenUsage`
- `messages: ChatMessage[]` — The full transcript (seed + assistant/tool turns); also what `onCheckpoint` persists.
- `interrupts?: InterruptRequest[]` — Set only with `stopReason: 'interrupt'` and `onInterrupt` answering `'return'`.
- `salvaged?: boolean` — The loop ran out (`stopReason` says how) and `terminalInput` came from the policy's ONE forced call to the terminal tool, not from a turn of the loop.

## ToolLoopStep

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

```ts
interface ToolLoopStep
```

- `turn: number`
- `toolNames: string[]`
- `terminal: boolean`
- `served?: boolean` — The turn came from the journal — an earlier attempt paid for it; nothing was billed now.

## ToolMcpOptions

interface. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

A tool's MCP presentation; see Tool.mcp.

```ts
interface ToolMcpOptions
```

- `title?: string` — A human title for the client's tool list.
- `annotations?: McpToolAnnotations` — Merged over the defaults derived from `sideEffects`.
- `outputSchema?: ZodType<unknown>` — The shape of the JSON the handler answers, when it is stable enough to promise.
- `scope?: McpToolScope` — Overrides the scope derived from `sideEffects`.
- `withoutApproval?: string` — **Offers a tool with an approval gate on MCP, where the kit asks nobody**.

## ToolRequester

interface. Declared in `packages/kit-core/src/permissions/internal/member-ability.ts`.

Who is behind a tool call, as the caller already knows it.

```ts
interface ToolRequester
```

- `userId: string`
- `role: MembershipRole | null` — The TENANT role.
- `isAdmin: boolean` — Admin-level in the TENANT (owner, admin, support or a global admin).
- `groups: readonly GroupRef[]`
- `domainRoles?: DomainRoles` — Per-unit roles raised by domain grants; absent or `{}` = the tenant role everywhere.
- `domains?: readonly string[]` — The units this person may open (`AuthContext.domains`) — present only when some installed unit is closed to them, restricted to groups or turned off.

## ToolSurface

type. Declared in `packages/kit-ai/src/tool-loop/agent-loop.ts`.

```ts
type ToolSurface = (typeof TOOL_SURFACES)[number]
```

## unitAi

function.

`ctx.ai` for a context bound to one organisation (a route's, an event handler's).

```ts
function unitAi(deps: UnitAiDeps, tenantId: string): UnitAi
```

## UnitAi

interface.

`ctx.ai` on a route, an event handler and (with a `tenantId`) a job.

```ts
interface UnitAi
```

- `structured<S extends ZodType>(options: StructuredCallOptions<S>): Promise<z.infer<S>>` — One structured model call, parsed by `schema` (`z.infer<S>`), in THIS context's organisation.

## UnitAiDeps

interface.

What a context's `ai` is built from.

```ts
interface UnitAiDeps
```

- `db: Database`
- `config: PluginConfig`
- `platform: Pick<PluginPlatform, 'ai'>`
- `units: PluginContext['units']`
- `tracer?: Tracer` — The invocation's tracer (a request's, a job's); the no-op when it has none.
- `actor?: Actor`
- `unitId?: string` — A route's answering unit (`unitId`).

## UsageInput

interface. Declared in `packages/kit-ai/src/spend/usage.ts`.

```ts
interface UsageInput
```

- `tenantId: string`
- `userId?: string | null`
- `feature: string`
- `provider: AiProvider`
- `model: string`
- `usage: TokenUsage`
- `costMicrocents?: number | null`
- `agentRunId?: string | null` — The agent run this call was billed to — set by the run's meter, never by an agent.
- `domain?: string` — The unit the spend belongs to (an agent run's `domain`, a unit's `streamChat`); `core` when absent.
- `unitCall?: boolean` — A unit's one-shot model call (`ctx.ai.structured`).
