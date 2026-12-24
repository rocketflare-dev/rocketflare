# `@rocketflare/kit-sdk/ai`, part 3

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ai.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Agent tools and agents, as a plugin writes them.

The contents are in [`@rocketflare/kit-sdk/ai`](ai.md).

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
