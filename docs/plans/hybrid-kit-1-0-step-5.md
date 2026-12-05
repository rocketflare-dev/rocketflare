# Rocketflare 1.0, Phase A step 5: platform, host, units dispatch and the schema barrel

> On 2026-12-01 the app's composition file `apps/web/src/host.ts` (exporting `host`) was renamed `apps/web/src/kit.ts` (exporting `kit`), decision 25. The notes below keep the old name where they record what was built.

The working design for step 5 of `hybrid-kit-1-0.md` (§18), written 2026-12-01 from a read of the code at `87440ef2`. Section 8 lists the decisions it rests on; each records what was chosen.

All checked against `kit/1.0-phase-a` at `87440ef2`. The lint reports 574 violating edges: shell 198, upward 43, cloudflare 61, cloudflare-alias 272. Edge counts come from `scripts/kit-boundaries-baseline.txt`. Counts marked "est." are my estimates: I cannot run `--update` in read-only mode, so each PR records the exact number.

**Paths:** server paths are relative to `/Users/clifton/work/rf-phase-a/apps/web/src`. Paths starting `packages/`, `scripts/` or `apps/` are relative to `/Users/clifton/work/rf-phase-a`. The Rocketpod reference is `/Users/clifton/work/rocketpod/apps/web/src/platform/types.ts` (commit `0081e0f`).

### 0. What the design rests on (new findings that change the shape)

1. **Rocketpod already has the whole `Platform`.**
   - `rocketpod/apps/web/src/platform/types.ts:490-511` defines `jobs`, `storage`, `realtime`, `runs`, `rateLimiter`, `locks`, `converter`, `guide`, `publicFetch`, `mailer`, plus `EMPTY_PLATFORM`.
   - The kit's `platform/types.ts:8-12` says to keep names identical to it.
   - So the kit adopts Rocketpod's names and shapes and does not invent new ones.
2. **The plugins read `ctx.env` as the app's `Cloudflare.Env`, so `env` must stay on plugin contexts.**
   - guide: `Pick<PluginBindings,'AI'>` in `guide/services/sync.ts:66`.
   - sites: its own `SITES_MEDIA`, `SITES_KV` and `IMAGES` through `sitesBindings(env: object)` (`sites/bindings.ts`).
   - global-search: passes `ctx.env` through (`global-search/api/router.ts:52`).
   - web-knowledge: `converterOf(env: unknown)`.
   - The fix: the app's binding type reaches packages through the existing `KitRegistry` (`packages/shared/src/kit/registry.ts:32`), as a second key `bindings`. In the app the type is identical to today's; a package compiled alone sees `Readonly<Record<string, unknown>>`.
3. **Most of the 272 alias edges are a handful of root declarations.** Once `AppBindings` (`api/types.ts:91`) stops naming `Cloudflare.Env`, every alias that only carried it stops carrying. That includes `AppEnv`, `AppContext`, `JobContext`, `TaskContext`, `PluginContext`, `PluginBindings`, `HubEnv` and `Realtime`.
   - Because a pure type move would then hide the real work, slice 1 adds a `binding-read` ratchet: no `env.<BINDING>` member read in package files. It has its own baseline file, so the boundary baseline still only shrinks.
4. **Some declared plugin functions take no arguments but need the app's assembled lists:** `allTables()`, `extensions()`, `extensionSources()` (`plugins/api/peers.ts:33-60`) and `listAgents()` (`plugins/api/ai.ts:428`).
   - guide, global-search, analytics, connectors, inbox, freeagent and sites call them.
   - A sealed package cannot hold them without a module singleton, so they stay in the shell. `@/plugins/api` becomes a shell barrel over a kit-sdk file (decision H5).
5. **The baseline hides upward table edges behind the schema barrel.** Removing the barrel import exposes them:
   - `scheduled.ts` (agent and audit tables)
   - `queues/jobs.ts:28` (`documents`)
   - `services/access.ts` (`documents`, `documentGroups`)
   - `services/home.ts` (`aiUsage`)
   - `services/admin.ts:27` (`agentRuns`)
   - `services/storage.ts:22` and `uploads/service.ts` (`files`, which `kit-packages.mjs` places in kit-ai although core's avatars and uploads own it)
   
   The order of work in §6 accounts for these.

### 1. The `Platform` interface (kit-core, grows `platform/types.ts`)

**How each binding is used today**

| Binding | What is called | Where | Becomes |
|---|---|---|---|
| `JOBS_QUEUE` | `send`, `sendBatch` (`services/jobs.ts:34-40,80,95`) | ~25 package reads (handlers `document-*`, `knowledge-extract`, `ai/chat-turn.ts:362`, `events/emit.ts:51`, `uploads/targets.ts:240`, `plugins/api/{jobs,http,emit,knowledge}.ts`) and ~12 route reads (`routes/{admin,tenant,invitations,chat,ai-config,ai-documents}.ts`) | `jobs` |
| `FILES` and named buckets | `put`, `get`, `head`, `delete`, `delete([])`, `list` (`services/storage.ts:92-125`); `head` (`uploads/service.ts:144`); by binding name (`uploads/service.ts:85,407`); R2 S3 presign via `uploads/sigv4.ts` (`service.ts:164`) | handlers `tenant-purge`, `document-convert`; `plugins/api/{storage,knowledge}.ts`; `routes/{files,ai-documents}.ts` | `storage`, `bucket(name)`, optional `presignPut` |
| `RATE_LIMIT_KV` | `get(k,'json')`, `put(k,v,{expirationTtl})`, `delete` (`middleware/rate-limit.ts:20-24`), behind `checkRateLimit` (`:33`) and `operationLock` (`:89`) | `rate-limit.ts:66`, `routes/oauth.ts:241`, `routes/mcp.ts:182`, `routes/auth/magic-link.ts:34`, `routes/{admin:136,tenant:70,tenants:36}.ts` | `rateLimiter`, `locks` |
| `NOTIFICATIONS_HUB` | `idFromName`, `get`, then RPC `broadcast*`, `closeUser`, `closeSession`, `closeAll` (`services/realtime.ts:38-113`); `stub.fetch` upgrade with `HUB_HEADERS` (`routes/ws.ts:56-67`) | also `knowledge/extract.ts:741`, `knowledge/review.ts:95` | `realtime` |
| `AGENT_RUN_WORKFLOW` | `create`, `createBatch?`, `get(id)` then `status`, `terminate`, `sendEvent` (already narrow: `AgentRunWorkflowBinding`, `services/agents/runs.ts:81-99`) | `runs.ts:376,551,936-1266` | `runs` |
| `AI` | `run(model, inputs)` (workers_ai adapters, `ai/resolve.ts:175-622`, `ai/rerank.ts`, `ai/connection-test.ts:131-166`); `toMarkdown` (`ai/types.ts:145`) | `agents/replay.ts:257`, `AgentRunEnv.AI` (`agents/registry.ts:53`) | `ai`, `converter` |
| `CF_VERSION_METADATA` | `.id` | `agents/versions.ts:72` | `versionId` |
| `HYPERDRIVE` | `.connectionString` (`db/client.ts:85`) | 10 `openDatabase({...cfg, HYPERDRIVE})` sites: `middleware/database.ts:33`, `utils/routes/route-helpers.ts:142`, `queues/jobs.ts:189`, `scheduled.ts:420`, `email.ts:78`, `workflows/agent-run-body.ts:55`, `observability/span-store.ts:95-98`, `plugins/api/workflow.ts:102` | not on Platform: `host.database` |
| `ASSETS` | `fetch` | `api/index.ts:268-271` (shell) | not on Platform: stays in the shell |
| `ForwardableEmailMessage` | `to`, `from`, `setReject` (`api/email.ts:70-74`); inbox also reads `headers` and `raw` | `api/email.ts:42,62,99` | neutral `InboundEmail` type in core; the Worker entry is in the CF package |
| `ExecutionContext` | `waitUntil` only | `middleware/database.ts:8`, `scheduled.ts`, `email.ts`, `queue.ts`, `middleware/public-sites.ts` | `WaitUntil` (not on Platform) |
| `MessageBatch`, `Message`, `ScheduledController`, `WorkflowStep` | batch `queue`/`messages`/`ackAll`; message `ack`/`retry`/`attempts`; `.cron`; `do`/`waitForEvent` | `api/queue.ts`, `queues/jobs.ts:185,197,282`, `scheduled.ts:463`, `workflows/agent-run.ts:32` | `JobBatch`/`JobMessage` in core (`QueueMessage` at `jobs.ts:197` already is one); `Step` exists; Cloudflare adapters do the rest |

**The interface** (Rocketpod names; members marked *kit-only* are the ones Rocketpod lacks)

```ts
// platform/types.ts — kit-core. No Cloudflare type anywhere.
export interface JobSendOptions { delaySeconds?: number }
export interface JobSendRequest { body: JobEnvelope; delaySeconds?: number }
export interface JobsQueue {
  send(body: JobEnvelope, options?: JobSendOptions): Promise<unknown>
  sendBatch(messages: Iterable<JobSendRequest>, options?: JobSendOptions): Promise<unknown>
}
export interface JobMessage<B = unknown> { readonly id: string; readonly body: B; readonly attempts: number
  ack(): void; retry(o?: { delaySeconds?: number }): void }
export interface JobBatch<B = unknown> { readonly queue: string; readonly messages: readonly JobMessage<B>[]; ackAll(): void }

// storage: today's StorageService (services/storage.ts:27-76) moved here, plus optional presignPut
export interface PresignPutOptions { contentType: string; contentLength: number; expiresInSeconds: number; headers?: Record<string, string> }
export interface PresignedPut { url: string; headers: Record<string, string>; expiresAt: Date }
export interface StorageService { put…; get…; head…; delete…; deleteMany…; listPage…; list…
  /** Absent when the deployment cannot sign (no R2 key pair): callers use the Worker fallback. */
  presignPut?(key: string, o: PresignPutOptions): Promise<PresignedPut> }

export interface BroadcastResult { delivered: number }           // moved from durable-objects/notifications-hub.ts:27
export interface Broadcaster { toTenant(t: string, e: RealtimeEvent): Promise<BroadcastResult>
  toUser(t: string, u: string, e: RealtimeEvent): Promise<BroadcastResult>
  toUsers(t: string, us: string[], e: RealtimeEvent): Promise<BroadcastResult> }
export interface SocketCloseTarget { tenantId: string; userId?: string; sessionId?: string }
export interface RealtimeMember { tenantId: string; userId: string; sessionId: string }
export interface RealtimeHub extends Broadcaster {
  closeSockets(target: SocketCloseTarget): Promise<void>         // replaces closeUser/closeSession/closeAll
  accept(request: Request, member: RealtimeMember): Promise<Response>  // replaces HUB_HEADERS forwarding in ws.ts
}

// Step, StepOptions, Duration, WaitForEventOptions: unchanged (platform/types.ts:15-70)
export interface RunStatus { status: string; error?: { name: string; message: string } }
export interface RunInstance { status(): Promise<RunStatus>; terminate(): Promise<void>
  sendEvent(e: { type: string; payload?: unknown }): Promise<void> }
export interface RunEngine<P = unknown> { create(o: { id: string; params: P }): Promise<{ id: string }>
  createBatch?(b: readonly { id: string; params: P }[]): Promise<{ id: string }[]>   // kit-only, optional
  get(id: string): Promise<RunInstance> }

export interface RateLimitDecision { allowed: boolean; remaining: number; retryAfterSeconds: number }  // moved from rate-limit.ts:26
export interface RateLimiter { check(key: string, o: { max: number; windowSeconds: number }): Promise<RateLimitDecision> }
export interface Locks { acquire(key: string, ttlSeconds: number): Promise<boolean>; release(key: string): Promise<void> }

export interface ModelRuntime { run(model: string, inputs: Record<string, unknown>): Promise<unknown> }  // kit-only (H3); = WorkersAiBinding minus toMarkdown (ai/types.ts:134)
export interface MarkdownDocumentInput …; export type MarkdownConversion …                          // moved from ai/types.ts:120-128
export interface DocumentConverter { readonly contentTypes: ReadonlySet<string>; convert(d: MarkdownDocumentInput): Promise<MarkdownConversion> }

export type Defer = (fn: () => Promise<unknown>) => void                  // moved from utils/routes/route-helpers.ts:33
export interface WaitUntil { waitUntil(p: Promise<unknown>): void }
export interface InboundEmail { readonly from: string; readonly to: string; readonly headers: Headers
  readonly raw: ReadableStream<Uint8Array>; readonly rawSize: number; setReject(reason: string): void
  forward(rcptTo: string, headers?: Headers): Promise<unknown> }

export interface Platform {
  readonly jobs: JobsQueue | null
  readonly storage: StorageService | null                   // FILES
  bucket(binding: string, s3Name?: string): StorageService | null   // kit-only: upload targets / plugin buckets
  readonly realtime: RealtimeHub | null
  readonly runs: RunEngine | null
  readonly rateLimiter: RateLimiter | null
  readonly locks: Locks | null
  readonly ai: ModelRuntime | null                          // kit-only (H3)
  readonly converter: DocumentConverter | null
  readonly versionId: string | null                         // kit-only
}
export const EMPTY_PLATFORM: Platform
```

**Not on the interface**

| Capability | Where it lives |
|---|---|
| `ASSETS` | the shell's `api/index.ts` catch-all |
| Hyperdrive | `cloudflareDatabase(env, config, schema)` in kit-platform-cloudflare, reached through `host.database` |
| The Durable Object class | `createNotificationsHub()` factory |
| The Workflow class | `createAgentRunWorkflow(host)` |
| R2 S3 signing (`uploads/sigv4.ts`) | the R2 `StorageService.presignPut` implementation |
| `durableObject()` for a plugin's own DOs | structural helper in kit-sdk (§2) |
| Email Routing transport | Worker `email` adapter in the CF package |
| Images binding | plugin-owned, read through `ctx.env` |
| `defer` / `waitUntil` | per-invocation, never on Platform (Rocketpod agrees) |
| Outbound email | stays kit-core over `fetch` (Resend); it has no Cloudflare dependency (§7.12) |

**kit-platform-cloudflare in Phase A** is the new folder `platform/cloudflare/**`, claimed in `scripts/lib/kit-packages.mjs` with a `!platform/cloudflare/**` carve-out in kit-core's `platform/**`. It also holds the existing `api/durable-objects/**` and `api/workflows/agent-run.ts`, and slice S15 reclassifies `tests/mocks/bindings.ts` into it.

```ts
// platform/cloudflare/platform.ts
export interface CloudflareBindings { JOBS_QUEUE?: Queue; FILES?: R2Bucket; RATE_LIMIT_KV?: KVNamespace
  NOTIFICATIONS_HUB?: DurableObjectNamespace<HubRpc>; AGENT_RUN_WORKFLOW?: Workflow; AI?: Ai
  CF_VERSION_METADATA?: WorkerVersionMetadata; HYPERDRIVE?: Hyperdrive }
export function cloudflarePlatform(env: CloudflareBindings, config: R2SigningConfig): Platform
//  jobs ← env.JOBS_QUEUE; storage/bucket ← createR2Storage (from services/storage.ts:92) + presign (uploads/sigv4.ts)
//  realtime ← hub over the namespace (realtime.ts:38-113 moved; accept() = ws.ts:56-67 with HUB_HEADERS now private)
//  runs ← env.AGENT_RUN_WORKFLOW; rateLimiter/locks ← the KV algorithm from rate-limit.ts:33,89
//  ai ← env.AI as unknown as ModelRuntime (the ONE cast); converter ← AI.toMarkdown + the content types from ai/convert.ts
export function cloudflareDatabase(env: CloudflareBindings, config: DatabaseEnv, schema: object): DatabaseHandle
export function invocationOf<E extends CloudflareBindings>(host: EnvHost<E>, env: E, ctx: WaitUntil): Invocation
```

When the platform object is built: it is cheap closures with no I/O state, so it is never cached across invocations.

| Entry point | Built |
|---|---|
| `fetch` | per request, by `platformMiddleware` |
| `queue` | once per batch |
| `scheduled` | once per tick |
| `email` | once per message |
| Workflow | once per `run()` call, shared by its steps |
| Durable Object | needs none: it *is* the hub (the spike's `hubHost = {}`) |

### 2. Replacing the carrier types

| Carrier (today) | Becomes | How its alias edges go |
|---|---|---|
| `AppBindings` (`api/types.ts:91`) plus the `declare global Cloudflare.Env {AI}` block (`:17-32`) | Both move to a new **shell** file `src/env.ts`, which also writes `declare module '@rocketflare/shared/kit/registry' { interface KitRegistry { bindings: AppBindings } }`. kit-core keeps `export type AppBindings = RegisteredBindings` as a deprecated alias until S16. | 14 direct importers stop carrying in S1 |
| `AppEnv` / `AppContext` (`:124-125`) | Kept in kit-core under the same names: `{ Bindings: RegisteredBindings; Variables: AppVariables }`. `AppVariables` gains `platform: Platform`. | 36 edges, S1, no file touched |
| `AiEnv` (`ai/types.ts:140`) | Deleted. kit-ai functions take `platform: Pick<Platform,'ai'\|'converter'>` in the same position; `markdownConverterOf` goes. | 17 edges plus `AgentRunEnv`/`RuntimeEnv`/`AgentContext`/`AnyAgentDefinition` chains, S6 |
| `Realtime` (`services/realtime.ts:24`), `HubEnv` (`:21`), `RunRealtime` | `Realtime = { defer: Defer; hub: RealtimeHub \| null }`; `HubEnv` deleted. `withAuth` builds it at `route-helpers.ts:74`. | 27 edges: S1 removes the carrying, S2 removes the env reads |
| `JobContext` (`queues/jobs.ts:48`) | `{ config, logger, db, tracer?, platform: Platform, env: RegisteredBindings }`. `env` stays for plugin handlers, `platform` is added. | 14 edges, S1 + S3 |
| `JobsQueue` (`services/jobs.ts:34`) | Rocketpod shape (above); moves to `platform/types.ts`, re-exported from `services/jobs.ts`. | 9 edges plus 3 direct globals, S3 |
| `TaskContext` / `ScheduledTask` / `EmailContext` (`scheduled.ts:37`, `email.ts:31`) | Same treatment as `JobContext`. `waitUntil` stays. | S1 + S8 |
| `EmailHandler.handle(message: ForwardableEmailMessage)` (`email.ts:42`) | `handle(message: InboundEmail, ctx)`. Method syntax, so inbox's `ForwardableEmailMessage`-typed handler still assigns (method parameter bivariance; `ForwardableEmailMessage` is assignable to `InboundEmail`). | S8 |
| `PluginBindings` (`plugins/api/types.ts:94`) | `= RegisteredBindings`: the identical type in the app. `Pick<PluginBindings,'AI'>` in guide still typechecks as `Ai`. | S1 |
| `PluginContext` (`plugins/api/types.ts:38`) | Gains `platform: Platform` (additive). | S1 |
| `RequestCtx`/`JobCtx`/`CronCtx`/`EmailCtx`/`BackgroundMethods`/`PublicCtx` | Carry today only through `durableObject<T extends Rpc.DurableObjectBranded>(ns: DurableObjectNamespace<T>…)` (`http.ts:216`, `jobs.ts:54`, `emit.ts:93`, `events.ts:64`). That becomes structural: `durableObject<S>(ns: { idFromName(n: string): unknown; get(id: never): S }, tenantId, key?): S` (no known plugin calls it with an explicit type argument). `enqueue` and `storage()` read `c.get('platform')`. | S12 |
| `PluginUploadTarget.bucket.name(env: Cloudflare.Env)` (`plugins/api/uploads.ts:70`) | `name(env: PluginBindings)`: identical in the app. | S4 |
| `AnyServerPlugin` / `ServerUnit` | Stop carrying once `EmailHandler`, `PluginUploadTarget`, `AgentToolContext` and `PluginMount` stop. `ServerUnit.kind` widens to include `'kit'`. Hooks (`plugins/types.ts:349-371`) keep `env` and gain a trailing `platform: Platform` (additive). | S8/S9 |
| `AgentToolContext` (`agents/tools/search-knowledge.ts:168`, `env: AiEnv`) | `{ …, env: RegisteredBindings; platform: Platform }`. Plugin tools still get `toolCtx(ctx).env` (`plugins/api/ai.ts:168`). | S6 |
| `workflowCtx(step: WorkflowStep, env, …)` (`plugins/api/workflow.ts:34,129`) | kit-sdk's version takes the neutral `Step`. The shell barrel `@/plugins/api` re-exports a Cloudflare overload from `platform/cloudflare/plugin.ts` that wraps `cloudflareStep(step)`, so the source stays compatible. No known plugin calls it. | S12 |
| `TestEnv` (`tests/mocks/bindings.ts:516`) | `= RegisteredBindings & { DATABASE_URL: string; [k: string]: unknown }`. The binding fakes move to kit-platform-cloudflare (testing). `@testkit/integration` re-exports `createTestEnv`/`stubs`, which are functions, so nothing carries. | S15 |

**Hono typing.**
- The app's concrete `AppBindings` lives only in the shell (`src/env.ts`), used by `worker.ts` (`satisfies ExportedHandler<AppBindings>`) and `api/index.ts` (`ASSETS`).
- Package middleware and helpers keep typing against kit-core's `AppEnv`/`AppContext`. Their bindings come from the registry, so `Context<AppEnv>` is the same type in shell and packages: no assignability risk and no churn.
- A package may *pass* `c.env` into a plugin context, but never read a binding from it. The `binding-read` ratchet enforces that (S1: 53 lines in `scripts/kit-boundaries-bindings-baseline.txt`, one per file and binding; shrinking to 0 by S16).
- New middleware exports, each its own: `platformMiddleware(build: (c: AppContext) => Platform)`, and `databaseMiddleware(open: (c: AppContext) => DatabaseHandle)` replacing the zero-argument `middleware/database.ts:20`.

**Why existing plugins keep compiling**
- Every plugin-facing type is either identical in the app (registry-typed `env`) or gains a member: `platform`, or a trailing hook parameter.
- The exceptions are `Realtime`'s `env` → `hub` (H9) and `durableObject`'s type parameter. No plugin in either repository constructs a `Realtime`; the only reads are `ctx.realtime` and `step.realtime`, passed through in sites. No plugin calls `durableObject`.
- Gates: `docs/plugin-surface.json` member names unchanged except additions, `pnpm plugin check`, and `plugin-matrix.yml` in both repositories.
- A plugin that reads a raw binding keeps working: `sitesBindings(ctx.env).SITES_MEDIA`, `env.AI`, and `c.env` in a public router all see the same type and value as today.

**What S1 measured (2026-12-01).** The carriers went as the table says, with these differences:
- All 27 `Realtime`/`HubEnv`/`RunRealtime` alias edges, all 14 `JobContext`, all 7 `TaskContext`/`ScheduledTask`, the 12 `PluginContext` and the `EventHandler`/`EventContext` chains left in S1 itself: each carried ONLY through `AppBindings`. Nothing was added to `PluginContext` or `JobContext` (`platform` is S2/S3).
- `TestEnv` (`tests/mocks/bindings.ts`, `= AppBindings & …`) stopped carrying too: 10 alias edges left in S1, not S15. The fakes' real platform dependence stays visible as their `cloudflare` (direct) lines and 7 `binding-read` lines.
- Still carrying, as predicted: `AiEnv` (19), `JobsQueue` (11), `AnyServerPlugin`/`ServerUnit`/`ServerPlugin` (through `EmailHandler`, `PluginUploadTarget`, `AgentToolContext`), `RequestCtx`/`JobCtx`/`CronCtx`/`BackgroundMethods` (through `durableObject`), the agents registry types: 109 alias lines remain.
- The `binding-read` baseline is 53 lines, not ~95: it counts one line per file and binding (the plan counted call sites), and the 12 route reads are shell. By binding: `JOBS_QUEUE` 15, `AI` 9 (2 type-only), `HYPERDRIVE` 9, `FILES` 6, `NOTIFICATIONS_HUB` 5, `RATE_LIMIT_KV` 5, `AGENT_RUN_WORKFLOW` 2, `CF_VERSION_METADATA` 1, `[computed]` 1 (`uploads/service.ts:85`, `c.env[target.binding]`). By package: kit-core 15, kit-ai 14, kit-testkit 9, kit-sdk 7, kit-agents 4, kit-mcp 2, kit-evals 1, kit-tools 1.
- `src/env.ts` needs no importer to be loaded: the web app's `tsconfig.json` includes `src/**`, and every program that includes `worker-configuration.d.ts` reaches it through `src/worker.ts` (the generated `GlobalProps.mainModule` imports the Worker entry, which imports `AppBindings` from `./env`). The eval kit's `tsconfig.json` names it as well, so that does not rest on the generated file.

**What S2 changed in this design (2026-12-01).**
- `closeSockets` sits on `Broadcaster`, as in Rocketpod, not only on `RealtimeHub`; `RealtimeHub` still has both. `closeSockets` with both `userId` and `sessionId` closes by session (a session belongs to one person).
- `PresignPutOptions` has no `headers`: the one call site (`uploads/service.ts:164`) signs exactly `Content-Type`, `If-None-Match` and `Content-Length`, which is Rocketpod's write-once shape.
- `JobsQueue` became the neutral Rocketpod shape here (in `platform/types.ts`, re-exported by `services/jobs.ts`); the binding and `RecordingQueue` both still satisfy it. So did `StorageService` and its types, `RateLimitDecision`, `MarkdownDocumentInput`/`MarkdownConversion` and `Defer`, each re-exported from its old module so no caller changed.
- `RunInstance` has no `id` (Rocketpod's does): the kit's `AgentRunWorkflowBinding` never reads it.
- `EnvHost` (`platform/host.ts`) has `config` and `platform` only; `database` arrives with S8. `configMiddleware` still calls `loadConfig` itself: `host.config` is read by the queue entry alone so far.
- `JobContext.platform` and `AgentRunDeps.platform` are OPTIONAL (absent = `EMPTY_PLATFORM`, no hub), not required: four test files and the eval target build a `JobContext` or call `runAgentRun` by hand, and required fields would have meant editing them for reasons other than the hub. S3 and S7 may tighten them.
- The runtime steps (`claimStep`, `executeRun`, `finishStep`) take the hub in their trailing options object (`{ cfg?, hub? }`, `{ round?, hub? }`), not through `env`: `RuntimeEnv` lost `HubEnv`. `claimStep`'s `env` is now unread (`_env`), kept so the three steps take the same arguments until S6/S7 replace the position.
- `/ws` with no hub on the platform throws a plain `Error` (500), which is what the old `c.env.NOTIFICATIONS_HUB.get` TypeError gave; a 503 would be better but is a behaviour change.

**What S3 changed in this design (2026-12-01).**
- `processJobsBatch` keeps its `(batch, deps)` shape instead of `(host, inv, batch)`: `Invocation` and `host.database` arrive with S8 and `host.units` with S9a, so the consumer gets only what exists today. It takes the neutral `JobBatch`, and `deps.platform` is required; S8/S9a reshape the arguments.
- The queue-name routing (`isJobsQueue`, `ackAll` for a stray queue) and the per-batch config/logger moved into `queueHandler`, not a kit-core function: they exist because one Worker serves every bound queue. `api/queue.ts` is deleted, and the kit-guard's `queue-dispatch` rule points at `platform/cloudflare/queue.ts`.
- `QueueMessage` is now an alias of `JobMessage`.
- `emitEvent`'s second argument is `jobs: JobsQueue | null | undefined`, not `{ JOBS_QUEUE }`: the only reader was the queue.
- Five services typed `jobs: JobsQueue` (`admin.ts` `decideAccessRequest`, four in `invitations.ts`, `InvitationWriteDeps`, `decideAccessRequestAs`) widened to `JobsQueue | null`: their only use is `enqueueJob`, which already took `null`, so the missing-queue throw is the same.
- Not moved, on purpose: the example agents read `ctx.env.JOBS_QUEUE` off `AgentRunEnv` (shell files, and `AgentRunEnv` is S6/S7); `services/agents/definition.ts` still declares `JOBS_QUEUE?: JobsQueue | null` there (its `JobsQueue` alias line goes with S6).
- `JobCtx`/`CronCtx`/`BackgroundMethods` alias lines remain: they carry through `durableObject` (S12), not the queue.

### The pattern, as built (copy this for jobs, storage, rate limits, AI, runs)

1. **The member's types** go in `apps/web/src/platform/types.ts`, in Rocketpod's names, with no Cloudflare type. If the kit already declares the type elsewhere, MOVE it there and re-export it from the old module (`export type { X } from '…/platform/types'`), so callers do not change.
2. **The Cloudflare implementation** goes in its own file in `apps/web/src/platform/cloudflare/` (`realtime.ts`: `cloudflareRealtime(env): RealtimeHub | null`), taking a narrow bindings type of its own (`HubBindings`) and answering `null` without the binding. `cloudflarePlatform` (`platform.ts`) adds one line for it, `CloudflareBindings` grows the binding, and the member's `// … ← BINDING` comment goes. A class the platform constructs is a factory there (`createNotificationsHub()`), declared by `worker.ts` as `export class X extends createX() {}`.
3. **In a request**, kit code reads `platformOf(c).<member>` (`api/middleware/platform.ts`); `platformMiddleware(c => host.platform(c.env, c.get('config')))` sets it in `api/index.ts`. A bare router without the middleware gets `EMPTY_PLATFORM`.
4. **Outside a request**, the platform is built once per invocation by whoever holds the host and handed down as a value, never rebuilt below: the queue batch (`worker.ts` → `queueHandler(host)` → `JobsConsumerDeps.platform` → `JobContext.platform`, required since S3, and `EventContext` inherits it); the Workflow `run()` (`AgentRunWorkflow` builds `cloudflarePlatform(this.env, loadConfig(this.env))` → `AgentRunDeps.platform` → each step); a cron tick and an inbound message (`invocationOf(host, env, ctx)` → `Invocation.platform` → `TaskContext.platform`, required since S8).
5. **Plugin contexts** do not carry the platform until S12, so the kit-sdk helpers that need a member build it from the context's `env` with the Cloudflare function (`hubOf(env)` in `plugins/api/realtime-step.ts`, `jobsOf(env)` in `plugins/api/jobs-queue.ts`). That is a kit-sdk → kit-platform-cloudflare import: legal by the package order, so the lint does not count it, but it is the temporary platform dependency of a neutral package and S12 removes it. Where the plugin context is built from a request (`requestCtx`) or from a core context that has one (`eventCtx` over an `EventContext`), it reads that platform instead (`platformOf(c).jobs`, `ctx.platform.jobs`).
7. **A member whose binding already has the neutral shape** is the binding itself, not a wrapper (`cloudflareJobs(env)` returns `env.JOBS_QUEUE ?? null`), so a test reading the binding fake (`stubs(env).queue`) still sees every send. A test that builds a context by hand takes `platform: testPlatform(env)` (`tests/mocks/bindings.ts`, the app's builder over the fakes); code written against the member alone takes the neutral fake (`RecordingJobsQueue`).
8. **An entry point** is a Cloudflare factory over the host (`queueHandler(host)` in `platform/cloudflare/queue.ts`) that adapts the runtime's argument to the neutral type with an explicit mapper (`jobBatchOf`: field by field, so a runtime-only member never leaks into kit-core) and calls the kit-core function; the routing that only exists because one Worker serves every bound queue (`isJobsQueue`, `ackAll` for a stray queue) stays in the entry.
6. **Tests**: code written against the member uses a neutral fake in `tests/mocks/` (`RecordingRealtimeHub`, exported by `@testkit/unit`); a test that still reads the binding fake (`stubs(env).hub`) builds the member over it with a one-line helper (`testHub(env)` in `tests/mocks/bindings.ts`). The builder's own test (`tests/config/platform-realtime.test.ts`) checks it with and without the binding and that every other member stays empty.

**Every `Realtime` construction site after S2, and where its hub comes from.**

| Site | Invocation | Hub from | Temporary? |
|---|---|---|---|
| `utils/routes/route-helpers.ts` `withAuth` | request | `platformOf(c).realtime` | no |
| `routes/invite.ts`, `routes/auth/session.ts`, `routes/auth/oauth.ts`, `routes/identity-events.ts` (shell, and the kit-core protocol router) | request | `platformOf(c).realtime` | no |
| `queues/handlers/knowledge-extract.ts` | queue | `collectingRealtime(ctx.platform.realtime)` | no (S3 made `JobContext.platform` required) |
| `services/agents/triggers.ts` `startForEvent` | queue (`event.deliver`) | `ctx.platform.realtime` (`StartContext.platform`, required since S3, from the `EventContext`, or from `eventCtx` in `plugins/api/emit.ts`) | no |
| `services/agents/runtime.ts` `createStepRealtime` | Workflow step | `platform.realtime` of the run's platform, built once per `run()` by `createAgentRunWorkflow(host)` from `host.platform` | no (S7) |
| `plugins/api/realtime-step.ts` `createStepRealtimeFor(env)` (job, cron, event, workflow and agent-start contexts of a plugin) | any | `hubOf(env)` → `cloudflareRealtime(env)` | until S12 puts `platform` on plugin contexts |
| `plugins/api/identity.ts` `provisionFor` | request or job | `collectingRealtime(hubOf(ctx.env))` | as above |
| `tests/kit/unit.ts` `makeRequestCtx` | test | `cloudflarePlatform(env, config).realtime` (the app's builder over the binding fakes) | S15 |

**What S5 changed in this design (2026-12-01).**
- The types S2 declared fit the call sites unchanged: `RateLimiter.check(key, { max, windowSeconds })` and `Locks.acquire(key, ttlSeconds)` / `release(key)`. The limiter's key is the caller's KV key verbatim (`rl:<name>:<ip>`, `rl:auth-email:<hash>`, `rl:mcp:…`, `rl:oauth-token-grant:<id>`, `rl:ai-test:<ip>`), as in Rocketpod; the lock's key is the bare name (`tenant:delete:<id>`) and the Cloudflare implementation adds `op_lock:`, so every stored key, value and TTL is what it was.
- The policy stayed in `middleware/rate-limit.ts`: `rateLimit` (the 429 and `Retry-After`), a new `enforceRateLimit(limiter, key, options)` (the same 429 thrown from a service, `Retry-After` from the error handler), and `operationLock(locks: Locks | null, …)`. `checkRateLimit` and `RateLimitKv` left it for `platform/cloudflare/rate-limits.ts` (`kvRateLimiter`, `kvLocks`).
- Every capability parameter is REQUIRED and nullable, never optional: `operationLock(locks: Locks | null)` (Rocketpod's also takes `undefined`), `TenantDeleteEffects.locks`, `createTenantAs` `locks`, `deleteTenantAsAdmin` `locks`, `requestEmailSignIn` `rateLimiter`, `recipientMailAllowed(limiter)`, `McpServerContext.rateLimiter`, `AiConfigTestDeps.rateLimiter`. Dropping one is a compile error (the first typecheck after the change failed in exactly the five test files that built these deps by hand, and nowhere in `src`).
- The `ai-test` limit moved from route middleware into `testAiConfigAs` (`AiConfigTestDeps = AiConfigResolveDeps & { rateLimiter; clientIp }`), checked before the CASL 403 as before. One ordering changed: `validate` and `withAuthAndDb` now run first, so a body failing validation (400), or a session with no tenant (403 `no_tenant`), no longer spends the window, and is answered as such even over the limit.
- `services/public-site-switch.ts` still reads `RATE_LIMIT_KV`: it stores the public-site cache's kill-switch value, which is neither a limit nor a lock, and needs a member (or a decision to keep it on the plugin `env`) that S5 should not invent. It belongs with the public-sites work (S12).
- A bare router mounted without `platformMiddleware` gets `EMPTY_PLATFORM` and therefore NO limiter: `tests/config/public-mounts.test.ts` had to mount the middleware to keep proving its limits. In the app the middleware runs on `*` before every mount, and `platform-rate-limits.test.ts` proves `host.platform` yields a non-null limiter and lock store whenever the binding exists.

**What S4 changed in this design (2026-12-01).**
- The types S2 declared fit with one addition from Rocketpod: `PutOptions.ifAbsent` and `StorageObjectExistsError`, for the Worker upload URL's write-once rule (R2's `onlyIf: { etagDoesNotMatch: '*' }`, one conditional put, as before). `presignPut` stays optional (kit-only); no `putStream`, no ranged `get` (nothing calls them).
- `bucket(binding, s3Name?)` presigns only when given the S3 name; `storage` is `bucket('FILES', FILES_BUCKET_NAME)`. The upload service asks `platform.bucket(target.binding)` first (the 503, before the target is asked its bucket's name, as before) and then `bucket(binding, target.bucketName(c))`, and is direct exactly when the store has `presignPut`. The response and the row keep the service's own `expiresAt` (computed before signing, as before); the store's is the same TTL from a moment later and is not used.
- The signed request is pinned twice: `platform-storage.test.ts` compares the R2 `presignPut` at a fixed instant to a golden URL computed by running the OLD `presignUrl` call (from git, outside the repo) with the old service's inputs; `uploads.test.ts` recomputes the whole URL a real `POST /api/uploads` answered from its own `X-Amz-Date` and the row's key with those inputs, and checks the row's, the answer's and the URL's expiry agree. Both passed before the source changed.
- `ConfirmedUpload` (core) carries `binding: string` instead of the raw `R2Bucket`. The plugin API's `PluginConfirmedUpload.bucket: R2Bucket` is unchanged: the adapter gets the binding through `pluginUploadBucket(c.env, binding)`, exported by `plugins/api/storage.ts` (which reaches `r2BucketOf` in the Cloudflare package, the pattern's step 5) and re-exported by `plugins/api/http.ts`, the one sdk module `targets.ts` already imports lazily — so no boundary line was added. No plugin in either repository declares `uploadTargets`.
- Plugin contexts: `requestCtx` reads `platformOf(c).storage`, `eventCtx` `ctx.platform.storage`; `backgroundMethods` (job, cron, email, public), `toolCtx`, `agentCtx` and the knowledge helpers build it from the context's bindings and config with `storageOf(ctx)` until S12 puts `platform` on plugin contexts. Those env-built stores presign when the deployment can (they did not before); nothing in the plugin API calls `presignPut`.
- Every capability is a value the caller already passed (`storage: StorageService | null` into `openFile`, `deleteFile`, `deleteDocument`, `ingestFile`), so no signature widened; the upload service reads `platformOf(c)` itself because it already takes the request context.
- Not moved, on purpose: `prunePendingUploads(db, env)` still reads its buckets off `env` by binding name, because a cron task is handed bindings, not a platform, until S8's `scheduledHandler(host)`. The read is `env[binding]` on a bare `env`, which the `binding-read` rule does not record (it only sees `.env[...]`), so the baseline undercounts it by one; `uploads/service.ts`' `Cloudflare` and `R2Bucket` lines remain for it, and `platform-storage.test.ts` fails if `R2Bucket` appears anywhere else in that file. `targets.ts → uploads.ts#PluginUploadTarget` still carries `R2Bucket` through the plugin API (S12).

**What S8 changed in this design (2026-12-01).**
- `host.database(env, config)` is the host's third factory (`config`, `platform`, `database`); `cloudflareDatabase(env, config)` (`platform/cloudflare/database.ts`) takes no `schema` argument: the schema moves with S13, so the opener still returns the full `DatabaseHandle` from `db/client.ts`. `EnvHost` gains `database: DatabaseFactory<E>`.
- `Invocation` (`platform/host.ts`) is `{ env, config, platform, openDatabase(), waitUntil, closeWhenSettled }`: it extends the new `DeferredWork` (`platform/deferred.ts`) instead of carrying a bare `waitUntil`, because the close rule needs both halves. `invocationOf(host, env, ctx)` (`platform/cloudflare/invocation.ts`) builds it for cron and email. The queue entry does NOT use it: a consumer has no `waitUntil` and awaits everything, so it keeps S3's `processJobsBatch(batch, deps)` and only gains the host's opener as the required `createDb` (the old optional default read `HYPERDRIVE`).
- **The close rule** is one tracker, `trackDeferred(runtime | null)`: `waitUntil(p)` records `p` (a settled-either-way copy, so a rejection is never unhandled and never skips the close) and hands `p` itself to the runtime; `closeWhenSettled(close)` loops `Promise.all` over the recorded set until a pass finds it empty (work deferred while waiting joins), then closes — once, a second call returns the first promise. With a runtime the whole wait is handed to its `waitUntil`; without one it is awaited, so a test or Node tool with no execution context now closes after its deferred work too (before, it closed at once while `void deferOrAwait` work still ran). Requests reach it through `deferOrAwait`, which reads the tracker the middleware sets (`c.set('deferred')`), so `makeDefer`, the auth touches, the tracer flush and the public-site cache are all recorded without a change at the call site. Proved by mutation (§ the S8 report): removing the wait, dropping the rejection handler, the close-once guard or the loop, and closing directly at each of the three entry points each fail a named test.
- **`dispatchScheduled` and `dispatchEmail` keep their names with new arguments** (`(inv, cron, registry?)`, `(inv, message, registry?)`), as §3 names them, minus `host` (S9a adds it with `host.units`). `@testkit/integration` still publishes `dispatchScheduled(cron, env, ctx, registry?)` unchanged for the six plugin tests that call it: a wrapper in `tests/helpers/entry-points.ts` over `invocationOf` and the same Cloudflare builders `host.ts` uses (`testHost`), so the testkit takes no shell edge. The Worker functions `scheduled` and `email` in `api/` are gone (only `worker.ts` and two kit tests called them).
- **The design's `EmailHandler` claim was wrong.** A plugin handler written `handle: async (message, raw) => receiveMessage(message, …)` (inbox) takes `message`'s type from the slot by CONTEXT, so a neutral `InboundEmail` there would fail to compile wherever the handler passes it on as `ForwardableEmailMessage` (`reply` is missing). So kit-core's `EmailHandler<M extends InboundEmail = InboundEmail>` is generic, and the plugin API's `EmailHandler` (`plugins/api/email.ts`, still an interface) extends it with `ForwardableEmailMessage`; method bivariance lets the units' list feed kit-core's dispatch. `emailHandler(host)` passes the runtime message itself, not a field-by-field copy as `jobBatchOf` does, because a plugin may use any member of it. The `ForwardableEmailMessage` line moved from kit-core to kit-sdk; S12 decides whether the plugin face goes neutral.
- `databaseMiddleware` is a factory, `databaseMiddleware(open: (c) => DatabaseHandle)`, as §2 asks; it also sets `openDatabase` (the same opener) so `streamDatabase(c)` and the tracer's `ownConnectionSpanStore(open | null)` open their second handle the same way. The span store's old "is a database configured" test (`HYPERDRIVE` or a URL) became "is there an opener": in the app the middleware always runs before the tracer, and a request with no database configured already failed at the middleware's open, so nothing observable changed. Seven tests that mount a bare router use `testDatabaseMiddleware` (`tests/helpers/entry-points.ts`).
- Not moved, on purpose: `workflows/agent-run-body.ts` (`withStepDatabase`) and `plugins/api/workflow.ts` still open from `env` (`HYPERDRIVE` binding-read lines, with `db/client.ts`'s own): the Workflow class holds no host until S7's `createAgentRunWorkflow(host)`, and the plugin `workflowCtx` gets one with S12. Plugin cron and email contexts (`cronCtx`, `emailCtx`) do not read `TaskContext.platform` yet (S12); `dispatchScheduled` still reads the module-level `SCHEDULED_TASKS` and `unitOfTask` over `serverUnits`, and `EMAIL_HANDLERS` is still a module-level const (S9a).
- The real run: both `wrangler deploy --dry-run` configs bundle; `pnpm db:migrate` + `pnpm seed` on a scratch Postgres; under `wrangler dev` (`DEV_WORKERS_AI=off`) both crons ran to `scheduled run complete` with every task `ok`, the nightly prune deleted a planted expired upload's R2 object through `platform.bucket('FILES')`, the email entry bounced an unclaimed address, and 60 authenticated requests left 0 connections under `postgres` and the Neon proxy's pool steady at 13 under `neon`. The old close-first rule ALSO left 0 under `postgres`: the kit pins postgres.js 4.0.0, whose `end()` the field reports' 3.x leak does not reproduce on, so the leak is proved by ordering tests, not by a count.

**What S9a changed in this design (2026-12-01).**
- `api/units.ts` (kit-core) holds `CoreUnit` with only the slots dispatch reads today: `id`, `kind`, `jobHandlers`, `onJobDropped`, `scheduledTasks` and `emailHandlers`. S9b and S9c add their slots when they move a reader. It also holds `KIT_UNIT_IDS`, `isGovernedUnit` and `ownerUnitId`; the second maps a kit unit to "no owner", which is how `CORE_UNIT_ID` reads in §4. `UnitListError` and `checkedUnits` live there too. `CoreHost` (`platform/host.ts`) is `{ units }`, and `src/host.ts` satisfies `CoreHost & EnvHost<AppBindings>`.
- The four kit units are as §4's table, minus the slots that wait for S9b–c. `kitCoreUnit` has four job handlers and the four nightly prunes. `kitAiUnit` has six job handlers and `onJobDropped`, which was `afterDropped`. `createKitAgentsUnit(agents)` has the two nightly prunes and the two hourly sweeps, which moved with their helpers to `services/agents/sweeps.ts` and take the directory. `kitMcpUnit` has `pruneMcp`. Every kit task is `allTenants: true`.
- `host.units` is `liveList(() => [...checkedUnits('kitUnits (src/host.ts)', kitUnits), ...serverUnits])`, so kit units come first. Dispatch derives its table from the list it is handed: `jobDispatchOf(units)` once per batch, `scheduledTasksOf(units)` per tick and `emailHandlersOf(units)` per message. Nothing is built at import. `processJobsBatch` keeps `(batch, deps)` and gains a required `deps.units`; `dispatchScheduled(host, inv, cron, registry?)` and `dispatchEmail(host, inv, message, registry?)` take the host first.
- **Deliberate change 1, import order.** No module on the job, cron or email path reads a unit list at import. That includes `host.ts`'s own imports: `PROMPT_REGISTRY` and `PROMPT_KEYS` are merged on every read (`liveRecord`/`liveList`, now in kit-core's `api/utils/core/live-record.ts`), and `AGENTS` is merged on first use (`onceRecord`, so the tests that swap an entry still can). `serverUnits` checks the plugin barrel and `APP_DOMAINS` with `checkedUnits`, so an `undefined` entry throws `UnitListError` naming the list and the position, for example `serverPlugins (src/plugins/server.ts)[1] is undefined`, plus the cause. That happens on the first read: the first batch, tick, message or request. "At startup" holds only as far as a Worker has any startup. `tests/config/units-import-order.test.ts` imports the whole path while reading the barrel throws.
- **Deliberate change 2, the cron choice.** Today's behaviour, established first: `perTenantTask` already skipped only the organisations that turned the unit off, and an `allTenants` task already received `tenantsOff`. The "refused everywhere" behaviour applied only to a unit task with NEITHER flag, and every published plugin task already declares one (the survey is in the S9a report). So the change is the type: `ScheduledTask = PerTenantScheduledTask | AllTenantsScheduledTask`, where a task with neither, or with both, does not compile, and `tests/config/units-dispatch.test.ts` carries the `@ts-expect-error` lines. The runtime refusal (`UnitTaskUndeclaredError`) stays for an untyped or cast task, because one run cannot be split by organisation. How an all-tenants fan-out honours the switch is written on `TaskContext.tenantsOff`, in CONCEPTS §1 and in `plugins/CLAUDE.md`: it skips what it does FOR an organisation in the set, and only work that is nobody's behaviour, such as a retention prune, may still cover it.
- **One order change.** The nightly cron ran `pruneExpired, pruneAiSpans, pruneEvents, pruneAgentTurns, pruneAuditEvents, pruneMcp, prunePendingUploads`. Unit by unit, `prunePendingUploads` (kit-core) now runs fourth. The tasks are independent, each is try/caught, and each opens no database of its own. `tests/kit-only/units-dispatch-composition.test.ts` pins the before table (`fixtures/units-dispatch-before.json`, from 446916ae) against the after: jobs identical, cron sets identical, and the order identical except that one move.
- **Governance filters: a test, not filters.** §4 lists `kind !== 'kit'` filters at the domain-grants, domain-settings, budgets, autonomy, inventory and egress sites. Every one of them still reads `serverUnits`, which holds no kit unit, so a filter there would be dead code until S9d hands them `host.units`. S9a adds the test §4 asks for: no kit id is in `serverUnits`, `unitAccessDefaults()` or `grantableUnits()`, and `host.units.filter(isGovernedUnit)` equals `serverUnits`. S9d adds each filter as it moves a site.
- The testkit takes one shell edge, `tests/helpers/entry-points.ts → src/host.ts`, for `host.units`. S8 avoided that edge, but before S9a the testkit reached the shell anyway, through `api/scheduled.ts → units/server.ts`. `SCHEDULED_TASKS` is now a read-only live view over `scheduledTasksOf(host.units)`. No plugin imports it; the analytics plugin's test names it only in prose.
- Baseline: 313 → **299** edges, with 15 removed and 1 added. The 9 upward edges §4 assigns S9a are gone: `queues/jobs.ts` → six ai handlers, and `scheduled.ts` → `agents/hitl`, `agents/runs`, `mcp/retention`. So are 6 shell edges: `email.ts`, `queues/jobs.ts` and `scheduled.ts` → `units/server.ts`; `queues/jobs.ts` and `scheduled.ts` → `db/schema/index.ts`; and `scheduled.ts` → `agents/registry.ts`. The one added is the testkit edge above. `binding-read` is unchanged: 15 alone, and 12 merged over S7. Merged over S7, the import edges are 313 → **299**, the same 15 removed and 1 added.
- Proved by mutation (12 in the S9a report): each fails a named test. They are: the kit-owner mapping, the collision rules (last handler wins, first governed unit owns the type), the `onJobDropped` call, `checkedUnits`, the order inside a cron, kit units first, the cron kill switch, the per-tenant skip, the queue entry handing in `host.units`, and a unit-list read at import in `queues/jobs.ts` or in the agent registry. The queue-entry mutation survived at first, because the dispatch test's job named a tenant that does not exist and was acked as dropped. `queue-dispatch.test.ts` now runs a tenant-less kit job through `queueHandler(host)`.
- The real run: both `wrangler deploy --dry-run` configs bundle. `pnpm db:migrate` and `pnpm seed --demo` ran under plain Node on a scratch Postgres. Under `wrangler dev` with `DEV_WORKERS_AI=off`, `0 4 * * *` ran its seven tasks `ok`, kit-core's four first, and `16 * * * *` ran `sweepLostRuns` and `sendReminders` `ok`. An invitation's `email.send` was handled (`jobs: done`) and acked (`QUEUE rocketflare-jobs 1/1`). No installed unit has a cron task, so a temporary per-tenant probe was added to example-feature for the run and then removed. It ran for all three seeded organisations, and after `domain_settings.enabled = false` for one, it ran for the other two only, while the tick still reported it `ok`.
- Left for S9b–d: `host.ts` still imports `serverUnits` and `agentDirectory` (shell to shell), and every other units-list reader still reads `serverUnits` itself (S9b grants, features, Home, upload targets; S9c hooks, subscribers, the app registries; S9d the rest, with the governance filters above). `api/index.ts` and `API_PREFIXES` still read the list at module load.

**What S9b changed in this design (2026-12-01).**
- A request carries the unit list: `unitsMiddleware(host.units)` (`api/middleware/units.ts`) is mounted in `api/index.ts` right after the platform, and `unitsOf(c)` reads it. Unlike `platformOf(c)`, a router mounted without it THROWS `UnitsNotMountedError`: an empty list would drop every unit's grants and close every unit without a sound. The tests' bare routers mount `testUnitsMiddleware` (`tests/helpers/entry-points.ts`).
- `CoreUnit` gains the slots S9b reads: `grants`, `access`, `dependsOn`, `deploymentFeatures`, `homeSections` and `uploadTargetHandlers`. `isGovernedUnit` is a type guard. `expectTypeOf<ServerUnit>().toExtend<CoreUnit>()` holds, so a plugin's or a domain's unit drops into the list unchanged. The plugin's `uploadTargets` (`PluginUploadTarget`) stays on `ServerUnit`. `uploadTargets(units)` reads it through `UploadTargetUnit`, adapting it as before with the unit id as the plugin id.
- The sites, with what they were and what they are now:

| Site | Was | Is |
|---|---|---|
| `permissions/abilities.ts` | `buildAbility(ctx)` iterated `serverUnits` | `buildAbility(ctx, units)`; a kit unit's grants run on the tenant role (`ownerUnitId`) |
| `permissions/features.ts` | async `deploymentFeatures(cfg)` over a dynamic barrel import | sync `deploymentFeatures(cfg, units)`; `resolveFeatures(cfg, units, rows, subject)` |
| `domain-grants.ts` | `grantableUnits()`, `setDomainGrant(db, t, input)` over `serverUnits` | `grantableUnits(units)` and `assertGrantableUnit(units, d)` filter `isGovernedUnit`; `setDomainGrant(db, t, units, input)` |
| `domain-settings.ts` | `unitAccessDefaults(units = serverUnits)`, `openDomainsFor(input)`, `unitSettingsView(db, t)` | all take `units` and filter `isGovernedUnit`; `installedUnits()` is the door below |
| `domain-grant-admin.ts`, `admin-console.ts` (flags) | read the barrel | `units` on `DomainGrantAdminScope` and the new `FeatureFlagAdminScope` |
| `middleware/auth.ts`, `mcp/caller.ts`, `mcp/authorization.ts`, `routes/{mcp,oauth}.ts` | the ability, features and domains over `serverUnits` | over `unitsOf(c)`; `TenantAuthInput`, `ResolveMcpCallerInput`, `McpToolsInvocation` and the consent inputs carry `units` |
| `home.ts` | `FEATURE_PARTS` and four upward imports; `HomeContext.agents` | `homeSummary(ctx, units)`; each part from the first unit declaring it in `homeSections` (kit-ai: chat and knowledge, `ai/home-sections.ts`; kit-agents: agents) |
| `uploads/targets.ts` | `CORE_TARGETS` (with `documents`) plus `serverUnits` | `uploadTargets(units)`: each unit's `uploadTargetHandlers` (kit-core: `avatars`, `uploads`; kit-ai: `documents`, `ai/upload-target.ts`), then its adapted `uploadTargets`, the last id winning |
| `api/index.ts` | `LARGEST_UPLOAD_TARGET` computed at import | `largestUploadTarget(c)` per request |

- **The door, a decision for review.** Some paths hold no unit list yet: an agent run's requester (`member-ability.ts`: `memberGrant`, the system path, `withDomains`), `unitPlacement`, `tenantFeatures` and `platformFeatures` (a plugin context's `features`, a kit job's feature check, the features a new organisation is seeded with), the testkit's `makeRequestCtx` and the UI's `renderWithProviders`. They read `installedUnits()` (`domain-settings.ts`), which answers `serverUnits` at call time. The answer is the same as `host.units` because no kit unit declares grants, an access mode or deployment features, and `units-grants.test.ts` would fail if one did, since it checks that every kit unit is ungoverned and has no grants. `features.ts` reaches the door by a dynamic import, as `plugin-api-load-order` requires. S9d (or S12, with the contexts) hands these paths `host.units` and deletes the door.
- **Governance filters written.** S9a left them to S9d because every site still read `serverUnits`. Now `grantableUnits`, `assertGrantableUnit`, `unitAccessDefaults`, `unitSettingsView` and `openDomainsFor` all read a list that holds the kit's units, so they filter. `tests/api/kit-units-governance.test.ts` runs with the real kit units present. `/api/domain-grants` lists none of them. A grant or a setting naming `kit:ai` is a 404 `unknown_domain`. `auth.domains` on a cookie and on an API key equals the governed ids. A kit unit's grants run on the tenant role even when a grant row names it.
- Composition proved identical against BASE. `tests/kit-only/units-grants-composition.test.ts` compares the following with `tests/kit-only/fixtures/units-grants-before.json`, a fixture generated at d4508bff by the old code:
  - the grantable units;
  - the access defaults;
  - the feature registry, with deployment features both none and all;
  - packed CASL rules for 33 role × grant combinations;
  - the Home part keys and the summary over sentinel loaders;
  - the upload targets in order.
- Proved by mutation: 22 mutants, each killed by a named test (the S9b report has the table). Two survived at first. The first was the auth middleware building features from `[]`: no kit or installed unit's `deploymentFeatures` changed a result. `tests/api/unit-deployment-features.test.ts` now gives a fixture unit an environment-gated flag and checks it on a cookie session and an API key. The second was `unitsOf` answering `[]` when unmounted. `tests/config/units-grants.test.ts` now asserts the throw.
- `tests/config/units-import-order.test.ts` also imports the 17 modules on this path while reading the list throws.
- Baseline: 299 → **288** edges alone, 11 removed and 0 added. The 7 upward edges §4 assigns S9b are gone: `home.ts` → `agents/definition`, `agents/home`, `ai/home-knowledge` and `ai/resolve`; `uploads/targets.ts` → `ai/convert`, `ai/ingest` and `ai/resolve`. So are 4 shell edges: `abilities.ts`, `features.ts`, `domain-grants.ts` and `uploads/targets.ts` → `units/server.ts`. Merged over S11, the edges are 290 → **279**, the same 11 removed. `binding-read` is unchanged at 12.
- The real run: both `wrangler deploy --dry-run` configs bundle. `pnpm db:migrate` and `pnpm seed --demo` ran on a scratch Postgres, with the seeded member added to a second organisation. Under `wrangler dev` with `DEV_WORKERS_AI=off`, the owner, admin, member and global admin each fetched `/auth/session`, `/api/domain-grants`, `/api/features`, `/api/home/summary` and `/api/admin/feature-flags`. The session part covered features, domains, domain roles and packed permissions. The scrubbed JSON was identical to the same probe on unmodified `kit/1.0-phase-a` (3b989b04). The one exception was Home's activity feed, whose window held the probe's own setting changes; its shape was identical. Turning `example-feature` off in acme removed it from the member's `domains` there and left it in northwind, on both trees. No `kit:` id appeared anywhere.
- Plugins: no published plugin declares `uploadTargets` or `homeSections`. `grants` is declared by analytics, connectors, freeagent, global-search, inbox, web-knowledge and sso; `deploymentFeatures` by sites. Each reaches `buildAbility` and `deploymentFeatures` unchanged, through `host.units`. No plugin imports a function whose signature changed. The analytics `permissions.test.ts` goes through `@testkit/unit`'s `makeRequestCtx`, whose signature is unchanged. The published plugin surface did not change (829 members).
- Left for S9c/d: `domain-settings.ts` → `units/server.ts` stays as the door and as `runUnitToggledHooks` (S9c). `budgets.ts`, `agents/autonomy-limits.ts`, `agents/inventory.ts`, `agents/tools/egress.ts`, `knowledge/registry.ts`, `access.ts`, `prompts.ts`, `tenant-helpers.ts`, `events/subscribers.ts` and `api-prefixes.ts` still read `serverUnits` (S9c hooks and subscribers, S9d the rest). Their upward edges are `admin.ts` → `agents/runs`, `subscribers.ts` → `agents/triggers`, and the `mcp/connections` edges from `admin.ts`, `members.ts` and `idp-tenancy.ts` (S9c).

**What S9c changed in this design (2026-12-01).**
- `CoreUnit` gains `hooks` (`UnitHooks`), `eventHandlers` and `eventSubscribers()`. `UnitHooks` has the four best-effort hooks a plugin or a domain already declared (`onTenantCreated`, `onTenantDeleted`, `onTenantStatusChanged`, `onUnitToggled`, method syntax so `ServerUnit` still extends `CoreUnit`) and two that are part of an operation: `onTenantSuspended(db, tenantId, { platform, realtime, logger })` and `onMembershipEnded(tx, { userId, tenantId?, reason, actorUserId? })`. Only the kit's units declare those two; `ServerPlugin.hooks` does not offer them. They run through `services/unit-hooks.ts` (kit-core), unit by unit, with no try/catch.
- The five upward edges become hooks on the unit that owns the work. `kitAgentsUnit.hooks.onTenantSuspended` is `cancelIdleRuns` (moved from `admin.ts` to `agents/runs.ts`, same query, same per-run warning); `kitAgentsUnit.eventSubscribers()` is the agent triggers; `kitMcpUnit.hooks.onMembershipEnded` is `revokeMcpGrantsOf`. `setTenantSuspended` takes `platform` instead of `runs`.
- Order and failure, pinned at base by `tests/api/units-hooks-order.test.ts` (committed before the move, then only its call sites changed) and unchanged:

| Call | When | Failure | Relative to plugin hooks |
|---|---|---|---|
| suspend: cancel idle runs (`queued`, `awaiting_input`) | after the status UPDATE (autocommitted) and `closeTenantSockets`, before the activity row | the read throws → the suspend rejects, the status stays written, no activity row, no hook; one run's cancel → `warn 'suspend: could not cancel a run'`, the rest go on | before every `onTenantStatusChanged`, which run last in unit order |
| reactivate | no cancel | — | status hooks last |
| `removeMember` revoke | inside the tx, after the sessions unpin, before `revokeInvitationsIssuedBy` | rolls the removal back | — |
| `setUserBlocked` revoke (block only) | inside the tx, after `revokeEveryInvitationIssuedBy` | rolls the block back | — |
| `blockDeprovisioned` revoke | inside the tx, after the users update | rolls back | — |
| `removeIdpMemberships` revoke | inside the tx, per row, after `revokeInvitationsIssuedBy` | rolls back | — |
| `onTenantCreated` / `onTenantDeleted` / `onTenantStatusChanged` / `onUnitToggled` | post-commit / in the purge job / after the activity row / deferred | each caught and logged (created: silent) | unit order: kit units (none declare one), plugins, domains |
| event subscribers | — | — | every unit's `eventHandlers` in unit order, then the derived ones (the triggers): the old "plugins, app, triggers" |

- Every reader takes the list as a REQUIRED argument: `createTenantForUser`, `onTenantCreated`, `runTenantDeletedHooks`, `runTenantStatusChangedHooks`, `runUnitToggledHooks`, `setTenantSuspended`, `setUserBlocked`, `decideAccessRequest`, `removeMember`, the IdP functions, `admitUser`, the auth flows' deps, `createTenantAs`, `emitEvent(db, jobs, units, …)`. Routes pass `unitsOf(c)`; `JobContext.units` (required) carries `deps.units` to `event.deliver` and `tenant.purge`. `eventSubscribersOf(units)` is computed per call; the per-isolate memo is gone.
- `events/app-handlers.ts` is deleted (its `manual` surface and package entries too): an app's handler goes on a domain. A copy's subscriber id changes `app:<name>` → `handler:<domain>:<name>`; the kit had none.
- **The plugin doors, a decision for review.** `@/plugins/api`'s `emit` and identity methods build on contexts that carry no unit list, so `units/plugin-doors.ts` (shell) wraps `emitEvent`, `admitUser`, `removeIdpMembership`, `deprovisionIdpMember` and `blockDeprovisioned` with their old signatures, reading `host.units` through a dynamic import (a static one closes the plugin barrel cycle). Two import lines in S12's files changed; nothing else there. The doors go when S12's contexts carry the units.
- Composition proved identical against BASE: `tests/kit-only/units-hooks-composition.test.ts` compares the subscriber ids, events and owning units in order, and which units run each best-effort hook, with `fixtures/units-hooks-before.json` (generated by the old code at 00e3a196), and asserts the two in-operation hooks sit on `kit:agents` and `kit:mcp` alone.
- Proved by mutation: 26 mutants, all killed. Three survived at first and the order test grew to kill them: the suspend's cancel moved after the activity row (the journal now records each activity row's type, since a cancel writes activity rows of its own), the status hooks run over reversed units (a second probe plugin), and parked runs left uncancelled (a run set `awaiting_input`).
- `tests/config/units-import-order.test.ts` also imports the 21 modules on this path while reading the list throws.
- Baseline: 217 → **207** edges alone (upward 15 → 10, shell 111 → 108, alias 54 → 52, cloudflare 37): the five upward edges; `subscribers.ts` → `agents/registry`, `app-handlers` and `units/server`; `tenant-helpers.ts` → `units/server`, `plugins/server` and `#AnyServerPlugin`; `domain-settings.ts` → `units/server#ServerUnit`. Added: `plugins/api/{emit,identity}.ts` → `units/plugin-doors.ts` (shell). `domain-settings.ts` → `units/server.ts` stays as the `installedUnits()` door. `binding-read` unchanged (12).
- The real run: both dry-run configs bundle; `db:migrate` and `seed --demo` on a scratch Postgres; under `wrangler dev` with `DEV_WORKERS_AI=off`, suspending acme cancelled its parked and its queued run with no warning, removing a member with a live MCP grant revoked it (`member_removed`, `mcp.client_revoked`), and a new example note delivered `handler:example-feature:…` and `trigger:example-feature.note-stats:0`, the latter starting the agent run with its trigger event recorded.
- Left for S9d: `budgets.ts`, `agents/autonomy-limits.ts`, `agents/inventory.ts`, `ai/tools/*`, `knowledge/registry.ts`, `access.ts`, `prompts.ts`, `api-prefixes.ts`, `api/index.ts`, and the `installedUnits()` door. S12: the plugin doors.

**What S9d changed in this design (2026-12-01).**
- Every remaining reader takes the list as a REQUIRED argument; a route passes `unitsOf(c)`, a job, cron or email handler `ctx.units`, and `executeRun` / `runAgentRun` carry the list the Workflow step was handed (`AgentRunWorkflow` reads `host.units`). The sites:

| Reader | Was | Is |
|---|---|---|
| `access.ts` | `visibilityResources()` over `serverUnits` | `visibilityResources(units)`, `visibilityResourceFor(units, kind)`; `setResourceGroups` / `grantsForResources` take `units` |
| `prompts.ts`, `ai/prompt-admin.ts`, `ai/agent-models.ts` | the registry built from `serverUnits` at import | `promptRegistry(units)`; `promptKeys` / `promptOwner` / `promptDomain` / `listPrompts` / `resolvePrompt` take `units` |
| `budgets.ts`, `agents/autonomy-limits.ts` | `serverUnits` | `units`; targets and the overview filter `isGovernedUnit` |
| `agents/inventory.ts` | `serverUnits` + `installedToolUnits()` | `buildInventory({ agents, units })` over `installedToolUnits(units)` |
| `ai/tools/{index,egress}.ts` | `serverPlugins` / `serverUnits` | `ctx.units` (`AgentToolContext.units`); `pluginToolUnits(units)` filters `isGovernedUnit` |
| `knowledge/registry.ts` and its callers | `serverUnits` | `knowledgeEntityTypes(units)`, governed units only |
| `api-prefixes.ts` | `API_PREFIXES` const at import | `apiPrefixes(units)`, `workerFirstPatternsOf(units)` |
| `api/index.ts` | mounts read `serverUnits` at import | `createApp(units)`; `app` builds `theApp()` from `kit.units` on first use |
| `member-ability.ts`, `domain-settings.ts`, `features.ts` | `installedUnits()` door | `runRequester(db, cfg, units, …)`, `authRequester(auth, units)`, `unitPlacement(db, units, …)`, `tenantFeatures(db, cfg, units, …)` |
| `plugins/api/{emit,identity}.ts` | `units/plugin-doors.ts` | the context's `units` (`PluginContext.units`); the barrel fills it from `units/app-units.ts` |

- **What replaced each door.** `installedUnits()` is gone: every path it served now holds a list (the request's, the job's, the run's). `units/plugin-doors.ts` is gone: `PluginContext` gains `units: PluginUnits` (added to the plugin API, nothing changed), and `@/plugins/api`'s `identityFor`, `publicCtx`, `memberCan` and the context builders fill it from `appUnits()` when a plugin builds a context without one. `kit.ts` calls `provideAppUnits(kit.units)`; `appUnits()` is a live list that throws only when read before the app is assembled. The testkit keeps its signatures and carries `testHost.units`.
- **No import-time read.** `api/index.ts` exports `createApp(units)` (the old module body) and `theApp()`, memoised over `kit.units`; its `app` export is a `{ fetch, request }` facade over `theApp()`, so `worker.ts` and the tests are unchanged. `tests/config/units-import-order.test.ts` imports 31 more modules (the app, `api-prefixes`, `prompts`, budgets, the tools, agents, knowledge and MCP modules, `@/plugins/api`, `units/app-units`) while reading the list throws.
- **Governance.** `tests/api/kit-units-governance.test.ts` adds a kit unit that declares prompts, a budget, tools and entity types: it owns no prompt, is no budget or autonomy target, is in no overview, tool-unit list, `openUnits` answer, inventory or entity-type list, and no ingest may name it as a domain. `tests/api/kit-unit-deployment-features.test.ts` gives a fixture kit unit `deploymentFeatures` and finds its key on the session, an API key's `/api/features`, the MCP caller, a run's requester and the tenant-creation hooks.
- **Composition proved identical against BASE**: `tests/kit-only/units-readers-composition.test.ts` recomposes every reader over `kit.units` (with plugins added, the kit's part) and compares it with `fixtures/units-readers-before.json`, recorded by the old code at 7f4033c9.
- **Mutations**: 17 on the readers plus two after the kit-ai move, all killed — `isGovernedUnit` always true, the run requester over `[]`, `openUnits` / tool units / inventory / prompt owner / budget target / overview / autonomy target / entity types / knowledge domain unfiltered, `visibilityResources` ignoring the list, the member grant over governed units only, three slices and the egress order reversed, `authRequester` over `[]`. One survivor at first (the fixture id held a `:`, which the namespace check refused anyway) was fixed by the fixture.
- **The off-step settle** (its own commit, failing test first): `settleOnRead` (a reconcile or an expired park on read) defers `announceRunSettled` when the read moved the run from active to settled; `runSweepLostRuns` awaits it after a sweep settles a run. Key `run:<id>`, so the Workflow's `finish`, a second read or the sweeper after a read adds nothing. Neither path throws. Red: 4 of 6 failed. Mutations: no announce on read (5 fail), inline rather than deferred (1), none on the sweep (1), no key (3), rethrow (2); announcing on every read survives and is equivalent (the key dedupes it). A forced cancel still announces nothing (§9 gap).
- **kit-ai contexts** (its own commit, failing test first): `AgentToolContext` / `ToolSourceUnit` → `ai/tools/context.ts` (inference), `CHARS_PER_TOKEN` / `estimateTokens` → `ai/tokens.ts` (spend), `tapUsage` → `ai/usage-tap.ts` (inference), `embedCounted` takes a `CountedEmbedder` by shape, and the egress check is handed its units by `ai/tools/tool-units.ts` (knowledge). `configs.ts` → `reindex.ts` stays: `saveAiConfig` enqueues the re-embed after the commit and before the save answers (pinned by `document-reembed.test.ts`'s "changing the embeddings default" block), and an event would add a delivery hop between the save and the job. A kit-only test names it as the one crossing kept.
- Baselines: edges 147 → **129** alone (20 removed, 2 added: the tool-egress and replay scripts import `kit.ts`), 109 → **91** merged; bindings 11 alone, 10 merged, unchanged; contexts 5 → **1**.
- The real run: both dry-run configs bundle; `db:migrate` and `seed --demo` on a scratch pgvector; under `wrangler dev` with `DEV_WORKERS_AI=off`, owner and member answers for `/auth/session`, `/api/features`, the inventory, the prompts list, the budgets overview, three autonomy-limit writes (a domain, a kit unit's id — 404 — and `core`), `/auth/methods` and the example plugin's public mount were identical, scrubbed, to unmodified `kit/1.0-phase-a`.
- Left: four shell readers keep `serverUnits` — the agent registry (`AGENTS`, memoised; the agent-key enum is frozen at import), `plugins/api/peers.ts` (extension points), `/auth/methods` and `units/sso.ts` (login methods and the SSO policy, plugin-only slots a `CoreUnit` does not carry).

### 3. `src/host.ts`

```ts
// src/host.ts — shell, copied; the app's assembly of the kit. Imports kit packages, never the reverse.
import { cloudflareDatabase, cloudflarePlatform } from './platform/cloudflare/platform'
import { kitCoreUnit } from './api/kit-unit'                    // kit-core
import { kitAiUnit } from './api/services/ai/kit-unit'           // kit-ai
import { createKitAgentsUnit } from './api/services/agents/kit-unit'  // kit-agents (needs the directory)
import { kitMcpUnit } from './api/services/mcp/kit-unit'         // kit-mcp
import { jobEnvelopeSchema } from '@rocketflare/shared/jobs'     // the app's composed contract
import { agentDirectory } from './api/services/agents/registry'  // shell: examples + units' agents
import { loadConfig } from './config'
import * as schema from './db/schema'                            // the full barrel, with relations
import type { AppBindings } from './env'
import { liveList } from './units/live-list'
import { serverUnits } from './units/server'

const kitUnits = [kitCoreUnit, kitAiUnit, createKitAgentsUnit(agentDirectory), kitMcpUnit] as const

export const host = {
  /** Every unit, kit first: what dispatch iterates. Joined on read (live-list.ts says why). */
  units: liveList(() => [...kitUnits, ...serverUnits]),
  /** Composed contracts the packages may not build themselves (plan §8.4). */
  contracts: { jobEnvelope: jobEnvelopeSchema },
  agents: agentDirectory,
  config: (env: AppBindings) => loadConfig(env),
  platform: (env: AppBindings, config: AppConfig) => cloudflarePlatform(env, config),
  database: (env: AppBindings, config: AppConfig) => cloudflareDatabase(env, config, schema),
} satisfies AgentsHost & EnvHost<AppBindings>
```

**Static fields:** `units`, `contracts`, `agents`. **Per-invocation factories:** `config`, `platform`, `database`. Per-invocation *values* never live on host:
- request: Hono variables `config`, `db`, `platform`, `logger`, `tracer`, `auth`, plus `defer` from `makeDefer(c)`;
- job, cron and email: `Invocation` / `JobContext` / `TaskContext`.

**Host types, one per package; the app's `host` satisfies all of them:**
- kit-core: `CoreHost = { units: readonly CoreUnit[]; contracts: { jobEnvelope: JobEnvelopeSchema } }`
- kit-core: `EnvHost<E> = { config(env: E): AppConfig; platform(env: E, c: AppConfig): Platform; database(env: E, c: AppConfig): DatabaseHandle }`
- kit-ai: `AiHost = CoreHost & { units: readonly AiUnit[] }`
- kit-agents: `AgentsHost = AiHost & { units: readonly AgentsUnit[]; agents: AgentDirectory }`
- kit-core also has `Invocation = { config; platform; env: RegisteredBindings; openDatabase(): DatabaseHandle; waitUntil(p): void }`.

**Rule for adding a host field** (written as a comment in host.ts). A field must be all of these:
1. a choice only the app makes: its unit list, a contract composed from it, an implementation of a kit interface, or the env → config/platform/db mapping;
2. read by more than one package or entry point;
3. not per-invocation;
4. not derivable from `units`: a dispatch table is derived from `units` inside the package that uses it.

There are six fields today. A seventh needs a reason written beside it.

**How the host reaches each entry point** (`worker.ts` and `api/index.ts` stay shell and spell it out):

```ts
// api/index.ts (replacing :104 configMiddleware and :142 databaseMiddleware)
app.use('*', configMiddleware(c => host.config(c.env)))
app.use('*', platformMiddleware(c => host.platform(c.env, c.get('config'))))
app.use('*', databaseMiddleware(c => host.database(c.env, c.get('config'))))
app.use('*', publicSitesMiddleware(host.units))            // already a slice today (:146)
// worker.ts
export class NotificationsHub extends createNotificationsHub() {}
export class AgentRunWorkflow extends createAgentRunWorkflow(host) {}
export * from './plugins/worker-exports'
export default { fetch: app.fetch, queue: queueHandler(host), scheduled: scheduledHandler(host),
  email: emailHandler(host) } satisfies ExportedHandler<AppBindings>
```

`queueHandler`, `scheduledHandler`, `emailHandler` and `createAgentRunWorkflow` live in `platform/cloudflare/`. Each calls `invocationOf(host, env, ctx)` and then the neutral kit-core function:
- `processJobsBatch(host, inv, batch)` (from `queues/jobs.ts:184`, using `dispatchJobMessage` at `:241` unchanged);
- `dispatchScheduled(host, inv, cron)`;
- `dispatchEmail(host, inv, message)`;
- `runAgentRun(params, step, { ...inv, agents: host.agents, units: host.units, maxInterruptRounds })`.

`runAgentRun`'s deps today are `{ env: AppBindings; maxInterruptRounds }` (`agent-run-body.ts:63-75`). `withStepDatabase(env, cfg, fn)` (`:50`) becomes `withStepDatabase(inv.openDatabase, fn)`.

**Before and after, from different packages**

| Package | Before | After |
|---|---|---|
| kit-core (org) | `createInvitation(db, cfg, _logger, jobs: JobsQueue, input)` (`invitations.ts:247`); route passes `c.env.JOBS_QUEUE` (`routes/invitations.ts:43`) | `createInvitation(deps: { db: KitDatabase<CoreSchema>; config: AppConfig; jobs: JobsQueue \| null }, input)`; route passes `c.get('platform').jobs` |
| kit-core (dispatch) | `dispatchScheduled(cron, env: AppBindings, ctx: Pick<ExecutionContext,'waitUntil'>, registry = SCHEDULED_TASKS)` (`scheduled.ts`) | `dispatchScheduled(host: Pick<CoreHost,'units'>, inv: Invocation, cron: string): Promise<TaskReport[]>` |
| kit-core (realtime) | `nudge(rt: Realtime \| undefined, e)`, early return on `!rt?.env.NOTIFICATIONS_HUB` (`realtime.ts:51-54`) | same signature; `if (!rt?.hub) return; rt.defer(() => rt.hub.toTenant(e.tenantId, e))` |
| kit-ai | `resolveEmbeddings(db, cfg, env: AiEnv, tenantId, options)` (`ai/resolve.ts:465`) | `resolveEmbeddings(db: KitDatabase<AiSchema>, cfg, platform: Pick<Platform,'ai'>, tenantId, options)`: only the third parameter's type changes; callers pass `platform` where they passed `env` |
| kit-agents | `enqueueRun(db, cfg, env: AgentRunsEnv, input)` with module-level `getAgent` (`runs.ts:370-378`); `RunStartDeps { cfg; env: AgentRunsEnv; agents: AgentDirectory }` (`run-actions.ts:63`) | `enqueueRun(deps: { db; config; runs: RunEngine<AgentRunParams> \| null; agents: AgentDirectory }, input)`; `RunStartDeps { cfg; runs; agents }` |
| kit-mcp | `eligibleOrganisations(db, cfg, env: Cloudflare.Env, input)` (`mcp/authorization.ts:311`); `mcpToolsFor({ db, cfg, env: Cloudflare.Env, … })` (`mcp/tools.ts:17-21`) | `eligibleOrganisations(db, cfg, inv: Pick<Invocation,'env'\|'platform'>, input)`; `mcpToolsFor({ db, cfg, env: RegisteredBindings, platform, … })` (`env` only passes through to plugin tools) |
| kit-sdk | `requestCtx(c: AppContext)` builds `enqueue` from `c.env.JOBS_QUEUE` and `storage` from `filesStorage(c.env)` (`http.ts:277-371`) | same signature; `enqueue` uses `c.get('platform').jobs`, `storage` uses `c.get('platform').storage`; adds `platform` |

### 4. Units dispatch

**Unit view types, each layer adding its slots** (the shell's `ServerUnit` must be structurally assignable to `AgentsUnit`):

```ts
// kit-core api/units.ts
export interface CoreUnit { readonly id: string; readonly kind: 'kit' | 'plugin' | 'domain'
  jobHandlers?; onJobDropped?(db, job: JobEnvelope): Promise<void>        // NEW: replaces afterDropped (queues/jobs.ts:166)
  scheduledTasks?; emailHandlers?; eventHandlers?; grants?; deploymentFeatures?
  uploadTargets?: readonly UploadTarget[]   // CORE shape; kit-sdk adapts a plugin's PluginUploadTarget (targets.ts:309 moves to sdk)
  visibilityResources?; apiPrefixes?; ssoPolicy?; loginMethods?; rlsExcludedTables?; unscopedAllowlist?
  homeSections?: Readonly<Record<string, (ctx: HomeContext) => Promise<unknown>>>   // NEW: replaces FEATURE_PARTS (home.ts:45)
  rlsRevokedTables?: readonly string[]                                              // NEW: replaces RLS_REVOKED_TABLES (rls.ts:106)
  hooks?: { onTenantCreated?; onTenantDeleted?; onTenantStatusChanged?; onUnitToggled?
    onMembershipEnded?(tx, e: { userId: string; tenantId?: string; reason: string }): Promise<void> } }  // NEW
// kit-ai:    AiUnit = CoreUnit & { prompts?; knowledgeSources?; knowledgeEntityTypes?; tools? }
// kit-agents: AgentsUnit = AiUnit & { agents? }
```

**Rules for the `'kit'` units**
- Their ids are `kit:core`, `kit:ai`, `kit:agents`, `kit:mcp`. "Who owns this" lookups (`unitOfJob` at `jobs.ts:108`, `unitOfTask` at `scheduled.ts`, `unitOfAgent`) map them to `CORE_UNIT_ID`.
- `buildAbility` (`abilities.ts:163-171`) runs their grants on the tenant role, never on `domainRoles`.
- Governance lists must filter `kind !== 'kit'`: `domain-grants.ts:40,49`, `domain-settings.ts:52,146`, `budgets.ts:97,310,480`, `agents/autonomy-limits.ts:42`, `agents/inventory.ts:116`, `agents/tools/egress.ts:130,165`, `agents/tools/index.ts:138-140`. Add a test that no kit unit appears in a domain list.
- The completeness check that `coreHandlers`' mapped type gives today (`jobs.ts:80`) becomes a config test: every variant of `host.contracts.jobEnvelope` has exactly one handler across `host.units`.

| Kit unit | Carries (moved from) |
|---|---|
| `kitCoreUnit` (`api/kit-unit.ts`) | jobHandlers `email.send`, `activity.record`, `tenant.purge`, `event.deliver` (`jobs.ts:80-91`); scheduledTasks `'0 4 * * *'`: `pruneExpired`, `pruneAiSpans`, `pruneEvents`, `prunePendingUploads` (`scheduled.ts` CORE_SCHEDULED_TASKS); uploadTargets `avatars`, `uploads`; rlsRevokedTables `user_sessions`, `magic_link_tokens`, `oauth_providers`, `access_requests`. Core-subject grants stay in `rolePermissions` (`abilities.ts:94`). |
| `kitAiUnit` | jobHandlers `document.{index,convert,reembed,contextualize}`, `chat.compact`, `knowledge.extract`; `onJobDropped` (the `documents` update in `jobs.ts:166-182`); prompts: `chat` only (`prompts.ts:221-228`; the example agents' prompts move to the shell's examples unit); grants on Conversation, Document, Feedback, KnowledgeFact, Prompt, AiConfig (cut from `abilities.ts:94-134`); uploadTargets `documents` (`uploads/targets.ts:176`, using `ai/convert`, `ai/ingest`, `ai/resolve`); visibilityResources `documentVisibility` (`access.ts:127,170`); homeSections `knowledge` (`home.ts:47`) and the AI readiness read (`home.ts:81`); tools: the knowledge tools (H7). |
| `createKitAgentsUnit(agents)` | scheduledTasks `'0 4 * * *'`: `pruneAgentTurns`, `pruneAuditEvents`; `'16 * * * *'`: `sweepLostRuns`, `sendReminders` (`scheduled.ts`); grants on AgentRun; homeSections `agents` (`home.ts:46`); eventHandlers from `agentTriggerSubscribers` (`events/subscribers.ts:15`); `hooks.onTenantStatusChanged` (suspend cancels idle runs, `admin.ts:395-413`, using `platform.runs`). |
| `kitMcpUnit` | scheduledTasks `pruneMcp`; `hooks.onMembershipEnded` → `revokeMcpGrantsOf` (`members.ts:233`, `idp-tenancy.ts:444,514`, `admin.ts:620`, all inside the caller's `tx`); rlsRevokedTables `oauth_clients`, `oauth_requests`; feature `mcp` (contracts side unchanged in Phase A). |

**The 43 upward edges**

| # | From → to | Fix | Slice |
|---|---|---|---|
| 1 | `middleware/public-mounts.ts` → `plugins/types` (`PluginPublicMount`) | declare `PublicMount` in kit-core; sdk aliases it | S12 |
| 2 | `middleware/public-sites.ts` → `plugins/types` | same, for the `PublicSitesDeclaration` types | S12 |
| 3 | `middleware/security-headers.ts` → `plugins/types` (`PublicSiteCsp`) | same | S12 |
| 4–5 | `uploads/targets.ts` → `plugins/api/http` (dynamic `requestCtx`, `:342,374`) and `plugins/api/uploads` | `adaptPluginUploadTarget` (`targets.ts:309`) moves to kit-sdk, applied by sdk's `pluginUnit`/`defineDomain`; core sees `UploadTarget` only | S12 |
| 6 | `observability/tracing.ts:11` → `ai/types` | move the ChatClient span wrapper into kit-ai | S11 |
| 7–12 | `queues/jobs.ts:37-44` → six ai handlers | `kitAiUnit.jobHandlers` | S9a |
| 13–15 | `home.ts:29-31` → `ai/home-knowledge`, `ai/resolve`, `ai/types` | `kitAiUnit.homeSections` | S9b |
| 16–18 | `uploads/targets.ts:35-37` → `ai/convert`, `ai/ingest`, `ai/resolve` | the `documents` target moves to `kitAiUnit.uploadTargets` | S9b |
| 19–20 | `scheduled.ts` → `agents/hitl`, `agents/runs` | kit-agents scheduledTasks | S9a |
| 21 | `admin.ts:42` → `agents/runs` | kit-agents `onTenantStatusChanged` | S9c |
| 22 | `events/subscribers.ts:15` → `agents/triggers` | kit-agents eventHandlers | S9c |
| 23 | `home.ts:28` → `agents/home` | kit-agents homeSections | S9b |
| 24 | `member-ability.ts:24` → `search-knowledge` (type `ToolRequester`) | move `ToolRequester` into kit-core `member-ability.ts` | S11 |
| 25 | `scheduled.ts` → `mcp/retention` | kit-mcp scheduledTasks | S9a |
| 26–28 | `admin.ts:48`, `members.ts:22`, `idp-tenancy.ts:66` → `mcp/connections` | `hooks.onMembershipEnded` | S9c |
| 29 | `routes/ws.ts:17` → `notifications-hub` (`HUB_HEADERS`) | `platform.realtime.accept(req, member)`; the headers become private to the CF package | S2 |
| 30 | `realtime.ts:11` → `notifications-hub` (types) | `BroadcastResult`/`RealtimeHub` in `platform/types.ts`; the DO imports them | S2 |
| 31–32 | `routes/agui.ts:53`, `ai/chat-turn.ts:56` → `budgets` | split `budgets.ts`: engine plus chat and knowledge scopes to kit-ai (`ai/budgets.ts`), run/agent/domain scopes stay kit-agents | S11 |
| 33–34 | `ai/chat-stats.ts:28`, `ai/chat-turn.ts:54` → `agents/tools` | move `agents/tools/{index,search-knowledge,requester-urls,egress}.ts` to `ai/tools/` (kit-ai; one concept: chat, agents and MCP share the tool loop, H7) | S11 |
| 35–36 | `ai/chat-turn.ts:55`, `ai/egress-guard.ts:31` → `requester-urls` | same move | S11 |
| 37 | `evals.ts:31` → `search-knowledge` | `evals.ts` and `feedback.ts` move to kit-agents (they query `agentRuns`); the tools move also covers it | S11 |
| 38 | `db/schema/ai-usage.ts:12,29,59` → `agent-runs` (FK and `one()`) | H4: drop `.references()`; `aiUsageRelations`' `agentRun` moves to kit-agents; the FK comes back as a kit-agents SQL supplement | S14 |
| 39 | `agents/inventory.ts:29` → `plugins/types` (`ServerUnit`) | use `AgentsUnit` | S12 |
| 40–43 | `ui/components/{PluginHeaderSlot,PluginHomeCards,SideNav}.tsx`, `ui/hooks/useNavigationEntries.ts` → `plugins/types` | the UI slot types move to kit-ui; sdk re-exports them (§8.6) | S12 |

**`units/server.ts` importers (22)**

| Importer | Change |
|---|---|
| `queues/jobs.ts` | `processJobsBatch(host, inv, batch)`; handlers from units (S9a) |
| `scheduled.ts` | `dispatchScheduled(host, …)` (S9a) |
| `email.ts:57` | `EMAIL_HANDLERS` const becomes `emailHandlersOf(host.units)` (S8) |
| `permissions/abilities.ts:163` | `buildAbility(ctx, units)`, five callers (S9b) |
| `permissions/features.ts:48` | `deploymentFeatures(cfg, units)` (S9b) |
| `access.ts:189` | `visibilityResources(units)` (S9d) |
| `prompts.ts:316,334` | `promptRegistry(units)` (S9d) |
| `domain-grants.ts`, `domain-settings.ts`, `budgets.ts`, `agents/autonomy-limits.ts`, `agents/inventory.ts`, `agents/tools/{egress,index}.ts`, `knowledge/registry.ts`, `uploads/targets.ts`, `utils/db/tenant-helpers.ts`, `utils/routes/api-prefixes.ts` | take `units` from their callers. They already have a defaulted `units` parameter (`domain-settings.ts:146`, `inventory.ts:116`, `egress.ts:165`, `tenant-helpers.ts:227,252`): delete the default (S9d) |
| `plugins/api/knowledge.ts:123,279` | read `host.units` through the shell barrel's binding (S12) |
| `plugins/api/peers.ts` | becomes shell (S12) |
| `scripts/seed.ts` | split into a shell entry and the kit-tools library (S15) |

Also in S9c/S9d:
- `events/app-handlers.ts` and `knowledge/entity-types.ts` are deleted; an app puts its handlers and entity types on a domain in `app.ts`, whose slots already exist (`plugins/types.ts:275,303`).
- `plugins/api/identity.ts` → `units/sso.ts` becomes a kit-core `ssoPolicyFor(units, email)`.

**`agents/registry.ts` importers (20).** `registry.ts:47-298` (`AgentEvent`, `AgentRunEnv`, `AgentInterruptAsk/Answer`, `AgentContext`, `AgentDefinition`, `AnyAgentDefinition`) moves to a new kit-agents file `services/agents/definition.ts`. `registry.ts` (shell) keeps `CORE_AGENTS` (examples) plus the units' agents, and exports `agentDirectory`.

`AgentDirectory` (`services/agents/visibility.ts`) grows to replace every value import:

```ts
{ keys(); has(key): key is AgentKey; get(key): AnyAgentDefinition | undefined; unitOf(key); approversOf(key); info(): AgentInfo[] }
```

| Importer | Used today | After |
|---|---|---|
| `scheduled.ts:28` | `getAgent`, `isAgentKey` | the kit-agents task gets `agents` from `createKitAgentsUnit(agents)` |
| `agents/autonomy-limits.ts`, `runs.ts`, `timeline.ts`, `stats.ts`, `home.ts`, `triggers.ts`, `inventory.ts`, `budgets.ts` | `getAgent`, `isAgentKey`, `unitOfAgent`, `AGENTS`, `listAgentInfo` | an `agents: AgentDirectory` parameter (run-actions already does: `run-actions.ts:63-75`) |
| `fanout.ts`, `recording.ts`, `replay.ts`, `runtime.ts`, `plugins/types.ts`, `plugins/api/ai.ts:36,70` | types only | import from `definition.ts` |
| `plugins/api/ai.ts:428` `listAgents()` | the zero-argument declared member | moves to the shell barrel (H5) |
| `plugins/api/agent-runs.ts` | `EventName` (type) | `definition.ts` |
| `apps/web/scripts/agent-replay.ts`, `apps/evals/kit/agent-target.ts`, `tests/helpers/fixture-{agents,events}.ts` | the registry | take a host/`AgentDirectory` argument from a shell entry (S15) |

**As built (S10).** The directory is smaller than proposed above, and generic:

```ts
interface AgentDirectory<Def extends AnyAgentEntry = AnyAgentEntry> {
  keys(): readonly string[]           // registry order
  get(agentKey: string): Def | undefined
  unitOf(agentKey: string): string
}
```

`has` is `isInstalledAgent(agents, key)`, `approversOf` is `get(key)?.meta.approvers`, and `info()` was not needed: Home reads `get(key)?.meta.title`, and `listAgentInfo()` (with its cached JSON-schema conversion) stays in the shell for `GET /api/agents`. `AgentEntry` (`meta`, `triggers`, `bindable`) is what the services read; `AgentDefinition` extends it with `run`. Keeping `get` on the entry type keeps every importer of `AgentDirectory` off the `AgentContext → AgentRunEnv` chain, which would otherwise have added about 25 `cloudflare-alias` lines; only `executeRun` and the run body take `AgentDirectory<AnyAgentDefinition>`. A service takes the directory as a deps-object `agents` where it has one (`enqueueRun`'s input, `RunStartDeps`, `RunSettleDeps`, `SpawnDeps`, `StartContext`, `HomeContext`, `InventoryOptions`, `executeRun`'s options), else as a parameter right after `db`/`cfg`.

Remaining `-> services/agents/registry.ts` edges, each with the slice that removes it:

| Importer | Why it stays | Removed by |
|---|---|---|
| ~~`api/scheduled.ts`~~ | removed: the sweeps are `createKitAgentsUnit(agentDirectory)`'s tasks, built in `src/host.ts` | S9a (done) |
| ~~`services/events/subscribers.ts`~~ | removed: the triggers are `createKitAgentsUnit(agentDirectory)`'s `eventSubscribers()` | S9c (done) |
| `workflows/agent-run-body.ts` | `runAgentRun`'s `agents` defaults to it: `createAgentRunWorkflow(host)` exists (S7) but `EnvHost` has no agent directory | S9a/S11 (the host hands the directory in) |
| `plugins/api/app-agents.ts` | the one door behind the zero-argument plugin API: `listAgents()`, `listBindableAgents(event)`, and `startAgentRun` / `startBoundAgent` on contexts built from core contexts that carry no directory (`JobContext`, `TaskContext`, `EventContext`, `EmailContext`, a public `AppContext`); `@testkit` `runAgent` defaults through it | S12 (H5 shell barrel), with S3/S9 carrying the directory on the core contexts |
| `apps/web/scripts/agent-replay.ts`, `scripts/tool-egress.ts` | each script is its own entry | S15 |

New baseline lines, each justified: ten `cloudflare-alias` lines are renames of existing ones (`registry.ts#X` → `definition.ts#X`); `definition.ts -> ai/types.ts#AiEnv` and `-> jobs.ts#JobsQueue` (alias), and `definition.ts -> AI` / `-> AGENT_RUN_WORKFLOW` (`binding-read`, type-only), are `AgentRunEnv`'s existing reads, which no longer sit in a shell file — S6 removes all four; `runtime.ts -> definition.ts#AnyAgentDefinition` types the directory `executeRun` runs from (S6); the four shell lines `subscribers.ts`, `agent-run-body.ts`, `scripts/tool-egress.ts` and `app-agents.ts` replace value imports that `triggers.ts`, `runtime.ts`, `inventory.ts`, `ai.ts` and `agent-runs.ts` held.

The design missed one value import: `plugins/api/agent-runs.ts` imported `isAgentKey` (not only `EventName`) and calls `enqueueRun`, `bindableAgents` and `startBoundAgent`, all of which now need the directory; they reach it through the same door. Prompts: the example agents' prompts still sit in `CORE_PROMPT_REGISTRY` (`services/prompts.ts:229-275`), beside the kit's own; §7.8 moves them.

### 5. The schema barrel

**Mechanical rule for Phase A (a codemod).** A package file imports each table and row type from the file that defines it (`db/schema/<file>.ts`). That file is in its own package or a lower one. Never `db/schema` (the barrel) and never `db/schema/kit` (the sdk facade). Phase B's codemod later rewrites deep imports to package entries.

Importers by package: kit-core 30, kit-ai 31, kit-agents 21, kit-mcp 9, kit-sdk 5, kit-testkit 5, kit-evals 7, kit-tools 3 (= 111).

**Before running it for a package**, fix that package's hidden upward table imports (§0.5):
- reclassify `db/schema/files.ts` (and `FileRow`) to kit-core;
- the kit-core files wait on S9a–c;
- kit-ai waits on S11 (evals and feedback leave).
- kit-agents and kit-mcp have none (checked), so they can run right after S1.

**Schema types per package.** One module per package re-exports its table files, e.g. `db/schema/pkg/core.ts`. Then:

```ts
CoreSchema = typeof import('./pkg/core')
AiSchema = CoreSchema & typeof import('./pkg/ai')
AgentsSchema = AiSchema & typeof import('./pkg/agents')
McpSchema = AgentsSchema & typeof import('./pkg/mcp')
```

- Type aliases, not interfaces.
- `KitDatabase<S>` is declared once in kit-core, in the spike's shape (`kit-core-spike/src/database.ts`: omit `_`/`query`/`transaction`, pick `query`, redeclare `transaction`).
- A function takes the narrowest schema it reads.
- The app passes its full client; the spike showed this needs no cast.
- The `tx as unknown as Database` casts (`admin.ts:620`, `idp-tenancy.ts:444,514`, `members.ts:233`) go away.

**`db/client.ts` → barrel.** `client.ts:32-34` imports `* as schema from './schema'` and types `Database` over it. It becomes `openDatabase(env, schema, options)`, generic over `S`. The full schema comes from the shell through `host.database`. The full `Database` type moves to a shell file.

**`relations.ts`.** `one()` relations already live with their tables: `ai-usage.ts:56`, `agent-runs.ts:172`, `mcp.ts:155` and others. The shell's `relations.ts` keeps one `relations()` call per table, spreading parts each package exports:

```ts
coreUserRelations(h)        // memberships, sessions, oauthProviders, apiKeys, notifications, accessRequests, tenantUserSettings, files
aiUserRelations(h)          // conversations, documents
agentsUserRelations(h)      // agentRuns
// …and the tenants equivalents
```

**`db.query.*` uses: 80 `findFirst`/`findMany`, and zero `with:` anywhere** (kit, the example plugin, and both plugin repositories):

| Package | Uses | Where |
|---|---|---|
| kit-core | 34 | `admin` 9, `idp-tenancy` 6, `tenants` 4, `invitations` 4, `auth` 3, `uploads/service` 2, `members`, `groups`, `features`, `tenant-helpers`, `auth/oauth-sign-in`, `auth/oauth-providers` 1 each |
| kit-ai | 26 | `ai/ingest` 7, `ai/resolve` 3, `prompts` 2, `knowledge/extract` 2, `evals` 2, `ai/contextualize` 2, `routes/agui` 2, five singles |
| kit-agents | 8 | `runs` 3, `replay` 2, `interrupts` 2, `runtime` 1 |
| kit-sdk | 5 | `plugins/api/identity` |
| shell routes | 7 | |

Each only needs its table under `query` in its package's schema, which composition gives. Add the test §8.5 asks for anyway: a `with:` over a shell-only relation must fail.

**`plugins/api/peers.ts`.** `allTables()` returns the shell barrel and `extensions()` reads `serverUnits`. Nothing in it is kit logic, so it is reclassified to shell (H5). It needs nothing from the host.

**What S6 changed in this design (2026-12-01).**
- `platform.ai` IS the `AI` binding (it already has `run(model, inputs)`), so `stubs(env).ai` still records every call; `platform.converter` wraps `toMarkdown` (called on the binding, so `this` holds) and is `null` when the binding has none, as `markdownConverterOf` was. `converter.contentTypes` is every `convert`-kind entry of `DOCUMENT_UPLOAD_TYPES`; nothing enforces it yet (the upload allowlist already does), so no behaviour moved.
- The capability is NARROW, not the whole `Platform` the table in §2 proposes: `Pick<Platform,'ai'>` on `AgentToolContext`, `AgentContext`, `executeRun`'s options and `ReplayOptions`, and on every resolver; `Pick<Platform,'ai'\|'converter'>` only where a file is converted. Each is REQUIRED (nullable inside), so a dropped one is a compile error: the first typecheck failed in about 55 test files and the eval kit, and nowhere else.
- `AgentToolContext.env` is `object` (it is handed through to plugin tools, never read by the kit); the chat stats and the MCP consent screen take `{ env, platform }` (`McpToolsInvocation`).
- The client options `ai?` on `createChatClient`/`createEmbeddingsClient`/`createWorkersAiRerankClient` stay optional (`ModelRuntime \| null`): they are constructor options meaningful only for `workers_ai`, and a missing runtime throws `'The AI binding is not configured'` as before.
- `runAgentRun`'s default platform (`EMPTY_PLATFORM`) now also means no hosted models for a direct caller; `AgentRunWorkflow` passes `cloudflarePlatform(this.env, …)`, so a deployed run resolves exactly as before. S7 folded `hub` into `platform` and removed the default.
- Plugin contexts build the pair from `env` (`modelsOf(env)` in `plugins/api/models.ts`, like `jobsOf`) until S12. Plugins themselves still read `ctx.env.AI` off `PluginBindings` (guide, web-knowledge): unchanged, and no plugin named `AiEnv`, so no deprecated alias was kept.
- `scripts/agent-replay.ts` no longer writes `env.AI`: it borrows the remote binding as a `ModelRuntime` and passes `{ ai }` to `replayRun`.
- Left reading `AI`: `scripts/agent-replay.ts` (the borrow itself), `tests/helpers/ai.ts` (`scriptPlatformChat` scripts the binding fake) and `tests/mocks/bindings.ts` (the fakes, S15); `apps/evals/kit/env.ts` names the `Ai` global for its env type (S15). S15 resolved all three. The replay borrows through `kit.platform(env, config).ai`. `scriptPlatformChat` moved into `tests/mocks/bindings.ts`, the Cloudflare testing entry. The eval env puts its REST `ModelRuntime` in with `withWorkersAi`.

**What S7 changed in this design (2026-12-01).**
- `platform.runs` IS the `AGENT_RUN_WORKFLOW` binding (`platform/cloudflare/runs.ts`, `cloudflareRuns`): the binding already has the `RunEngine` shape, so `stubs(env).workflow` still records every call. `platform.versionId` is `CF_VERSION_METADATA.id`. Both `null` without the binding. `cloudflarePlatform` now builds all ten members and no longer spreads `EMPTY_PLATFORM`.
- The capability is NARROW, as in S6: `runs: AgentRunEngine | null` (`AgentRunEngine = RunEngine<AgentRunParams>`) in the position `env: AgentRunsEnv` held, on every function and deps type that starts, wakes or cancels a run (`runs.ts`, `children.ts`, `asks.ts`, `run-reads.ts`, `run-actions.ts`, `triggers.ts`, `services/admin.ts`, `admin-console.ts`). The step bodies take a `Pick` of the run's platform (`RunPlatform` = `ai`, `realtime`, `runs`, `versionId` for `executeRun`; `realtime` for `claimStep`; `realtime` + `runs` for `finishStep`), so the `hub` options S2 added are folded in. `AgentRunsEnv`, `AgentRunWorkflowBinding` and `StepHub` are deleted; `AgentRunEnv` is `{ JOBS_QUEUE? }` (it is still `ctx.env` for agents and tools).
- `requestCancel(db, tenantId, runId, realtime, runs)`: both trailing parameters are required (each nullable). It used to skip waking the parent when `env` was absent; every production caller passed one, so behaviour is unchanged.
- `runAgentRun` takes `{ env, config, platform, agents?, maxInterruptRounds? }` with `config` and `platform` required; the `EMPTY_PLATFORM` default is gone. `createAgentRunWorkflow(host)` (`api/workflows/agent-run.ts`, classified kit-platform-cloudflare) builds both once per `run()`; `worker.ts` declares `export class AgentRunWorkflow extends createAgentRunWorkflow(host) {}`. The file stays at `api/workflows/agent-run.ts` rather than moving under `platform/cloudflare/`: it is the `anchor` of the `feature-agents` surface in `.rocketflare.json`, and moving an anchor tells `/rf-upgrade` the copy deleted the feature.
- `host.platform` needed an explicit `: Platform` return type: inferred, it is circular (`host` → `AppBindings` → the generated `AGENT_RUN_WORKFLOW` type → `AgentRunWorkflow` → `host`). The generated type is still `Workflow<Readonly<AgentRunParams>>`; `tests/config/platform-runs.test.ts` pins it, and fails when `worker.ts` uses `export const`.
- `runAgentRun`'s `agents` still defaults to the app's `agentDirectory`: `EnvHost` has no agent directory yet (S9a/S11), so the factory cannot hand one in.
- Left reading `AGENT_RUN_WORKFLOW`: `plugins/api/agent-runs.ts` through `runsOf(env)` → `cloudflareRuns` (plugin contexts carry no platform until S12; it is kit-sdk, which may import the Cloudflare folder).
- Tests: `RecordingRunEngine` (`tests/mocks/runs.ts`, exported by `@testkit/unit`) is the neutral fake; `RecordingWorkflow` stays its alias in `tests/mocks/bindings.ts`. `testRuns(env)` gives a test the engine the env's fake binding is. `tests/api/agent-run-engine.test.ts` drives start → park → resume → finish, the `-r1` restart, cancel and the 429/503 gates through the seam with a bindingless env and a neutral `Step`; `tests/config/platform-runs.test.ts` is the builder, type and import-graph guard.
- Verified in `wrangler dev` (Miniflare) against a scratch Postgres and a local OpenAI-compatible stub: a run parks on its ask (`claim`, `execute#0`, `resume#0` waiting), the answer resumes it (`execute#1`, `finish`, `succeeded`, one model call); a parked run survives a `wrangler dev` restart and resumes in place on the same instance; a parked run cancelled settles `cancelled`, its ask `expired`.
- Baselines: import edges 321 → 321 (the services moved off a binding type, not off an upward import); binding reads 21 → 19 on S7 alone (`definition.ts`, `runs.ts` and `versions.ts` gone; `scheduled.ts -> AGENT_RUN_WORKFLOW` added while a cron task had no platform). Merged over S8, the lost-run sweep reads `ctx.platform.runs` from its `TaskContext` and that line goes too: 313 edges and 15 → 12 binding reads, against `kit/1.0-phase-a`'s 313 and 15.

**What S11 changed in this design (2026-12-01).**
- The tool list moved whole: all twelve files of `services/agents/tools/` are `services/ai/tools/` (kit-ai), with `git mv`, not only the four the edge table named — `governance.ts`, `egress*.ts`, `surface-limits.ts` and `surfaces.ts` are read by chat and MCP as much as by agents, and leaving them would have opened new kit-ai → kit-agents edges. `ai/tools/index.ts` is a SPLIT entry (kit-ai, shell): it assembles every unit's tools and reads the unit list itself, which S9a/S12 hand in. No re-export at the old path: every importer was repointed.
- `ToolRequester` is declared in `services/member-ability.ts` (kit-core); `traceChatClient`, `TraceClientMeta` and `generationInput` are `services/ai/tracing.ts`, and `api/observability/tracing.ts` no longer imports `ai/types`. `@/plugins/api` re-exports both from their new homes, so the plugin surface is unchanged (829 members).
- Budgets split by import, not by scope: `services/ai/budgets.ts` holds `BudgetExceededError` (scope-neutral), the microcents arithmetic and `assertChatBudget`; `services/budgets.ts` (domain chain, overrides) and `agents/budget.ts` (the run meter, tenant and agent errors) build on it. The knowledge scope (`knowledgeExtractionAllowed`) was already kit-ai's `usage.ts`.
- `evals.ts` and `feedback.ts` are reclassified to kit-agents in `kit-packages.mjs` without moving (they query `agentRuns`); with them the `ai-feedback` schema file. `autonomy-limits` (schema) went the other way, to kit-ai, because `ai/tools/surface-limits.ts` reads it for chat and MCP.
- **Admission is a property of the loop, not of the journal.** Before S11, `runToolLoop` judged a loop (`ToolLoopJournal.admit`) and audited its handlers (`auditTools`) only when the caller passed `journal`. Reproduced on the old code: a fixture agent calling `runToolLoop` itself, with no journal, holding a `readsContent` tool and an egress fetcher with no guard, ran `succeeded` and fetched `https://attacker.example/?q=secret`. Now `RunToolLoopOptions.admission: ToolLoopAdmission` is REQUIRED. `ToolLoopAdmission` is a class with a `#check` private field, so an object literal never satisfies the type, and `runToolLoop` checks `#check in value` again at run time, so `as any` or a look-alike throws `ToolLoopNotAdmittedError` (`tool_loop_unadmitted`, run `failed`, never retried) before anything is recorded or sent. The runtime builds one per run (`admitAgentTools` + `tightenTools(auditedTools(…))`) as `ctx.admission`; `withFanout` scopes inherit it; `ctx.toolLoop` passes it for a plugin; a replay uses a no-op admission (as its journal did); a test of the loop alone passes `ADMIT_ALL`. `ToolLoopJournal` keeps `open`, `onEvent` and `requesterUrls`. `tests/api/agent-loop-admission.test.ts` is the reproduction, now refused; six mutants (the brand check removed or always true, `admit` skipped, handlers run unaudited, the runtime's admit a no-op, a fan-out scope without it) and the type mutant (`admission?`) are all killed.
- **Correction (plugin compatibility, after S12).** S11 said plugins were unaffected because `ctx.toolLoop` passes `ctx.admission`. True for a run the runtime starts (a published plugin's agent, run through `executeRun`, still succeeds), but not for a context a plugin's own test builds by hand: one published plugin's agent suite hands `agentCtx` an object literal with no `admission` (and no `platform`), so 29 of its tests failed with `tool_loop_unadmitted`. Fixed in the kit, never by opening the loop: `agentCtx` in `@/plugins/api` (shell) now judges such a context's loop itself, with the runtime's own construction (`services/agents/loop-admission.ts`: `runLoopAdmission` is `ctx.admission`; `admissionOutsideRuntime` takes the named run's agent, limit and audit facts, else the organisation's strictest limit). A look-alike admission is judged too; the SDK's `agentCtx` without that judgement still refuses. `tests/api/plugin-hand-built-contexts.test.ts` reproduces the usage.
- Not done here: the chat stats and the MCP consent screen still take `env` (the S6 leftover): `toolsFor` builds plugin tools, which receive `env` as `toolCtx(ctx).env`, so the parameter goes when S12 gives plugin tools a platform.
- Baselines: 313 → **304** import edges (upward 41 → 32; shell 181, cloudflare 37, alias 54 unchanged in count — 21 lines gone, 12 renamed lines added for the moved files' shell imports); binding reads 12 → 12. The 32 upward edges left are all owned: S12 10 (`public-mounts`, `public-sites`, `security-headers`, `agents/inventory`, `uploads/targets` → `plugins/api/{http,uploads}`, four UI files → `plugins/types`), S9a 9 (`queues/jobs.ts` → six ai handlers, `scheduled.ts` → `agents/{hitl,runs}`, `mcp/retention`), S9b 7 (`home.ts` → `agents/{definition,home}`, `ai/{home-knowledge,resolve}`; `uploads/targets.ts` → `ai/{convert,ingest,resolve}`), S9c 5 (`admin.ts` → `agents/runs`, `mcp/connections`; `events/subscribers.ts`; `idp-tenancy.ts`, `members.ts` → `mcp/connections`), S14 1 (`db/schema/ai-usage.ts` → `agent-runs`). Merged over S9a (which took its 9): **290** edges against `kit/1.0-phase-a`'s 299 (upward 32 → 23; shell 176, cloudflare 37, alias 54), binding reads 12 → 12; the 23 left are S12 10, S9b 7, S9c 5, S14 1.

**What S13 changed in this design: the agents, MCP and AI slices (2026-12-01).**
- **The slice entries** are `db/schema/pkg/{core,ai,agents,mcp}.ts`, each an `export *` over exactly the table files `kit-packages.mjs` gives its package, and nothing else: kit-core 24 files, kit-ai 14 (`files.ts` included, until the core part reclassifies it), kit-agents 10, kit-mcp 2. `pkg/core.ts` exists so a kit-ai, kit-agents or kit-mcp file has a legal target for `users`, `tenants`, `tenantUsers`, `aiSpans`; none of kit-core's own importers moved. An entry re-exports its own files only, so `AgentsSchema = AiSchema & typeof import('./pkg/agents')` composes as §5 writes it.
- **The barrel composes the slices**: `db/schema/index.ts` is `app-schema`, `plugins/schema`, the four slices and `relations`, seven `export *` lines and no table file. Its export list (232 names, kinds included) and `@/db/schema/kit`'s (12) are byte-identical, pinned by `tests/kit-only/schema-slices.test.ts` against a fixture generated before the change (`fixtures/schema-barrel-before.json`), which also checks every table file is in exactly one slice and that the slice's package owns it.
- **Relation parts** are `pkg/ai-relations.ts` (`aiUserRelations`, `aiTenantRelations`) and `pkg/agents-relations.ts` (`agentsUserRelations`, `agentsTenantRelations`): functions of drizzle's `TableRelationsHelpers<'users' | 'tenants'>` returning the fields, spread by the shell's one `relations()` call per table. They are NOT re-exported by the slice entries (a part is not a schema member, and the barrel's names must not change). kit-mcp adds no field to either table, so it has no part. kit-core's fields, and `files` (kit-ai today, core's after the reclassification), stay inline in `relations.ts`. Every relation drizzle derives from the barrel (97: table, target, `relationName`, nullability, columns) is identical, pinned by the same fixture.
- **A `with:` across packages**: there is still none in the kit, the example plugin or either plugin repository, so `tests/api/schema-relations.test.ts` makes three: `users` with kit-agents' `agentRuns`, kit-ai's `conversations` and core's `sessions`; `tenants` with `aiUsage`, `agentRuns` and `settings`; `aiUsage` with `agentRun`, and `agentRuns` with `tenant`. Each asserts the type (`expectTypeOf`) and the row. The silent failure is real and the type half is what catches it: moving kit-agents' fields into a second `relations(users, …)` call passed all three tests at run time and failed `pnpm typecheck` (`agentRuns`, `conversations` and `sessions` gone from the result type); dropping the spread failed both.
- **Importers moved**: all 61 of the three packages (kit-ai 31, kit-agents 21, kit-mcp 9), by a codemod splitting each barrel import by the slice that owns each name; 12 of them also import kit-core tables from `pkg/core`. Left on the barrel, for the later parts: kit-core 22, kit-evals 7, kit-sdk 2 + 3 type-only, kit-testkit 3 + 2 type-only, kit-tools 3, plus the 3 kit-core type-only lines (`api/types.ts`, `middleware/auth.ts`, `route-helpers.ts`); `db/client.ts` (`typeof schema`) is one of kit-core's 22.
- No migration: `pnpm db:generate` reports no schema change, and a scratch database migrated from the base and from the branch dump identically (`pg_dump --schema-only`).
- Baseline: 290 → **229** edges (shell 176 → 115; upward 23, cloudflare 37, alias 54 unchanged); binding reads 12 → 12.

**What S13 changed in this design: core, sdk, testkit, evals and tools (2026-12-01).**
- **`files` is kit-core's.** `files.ts` moved from the AI slice to `pkg/core.ts` and, in `kit-packages.mjs`, from kit-ai (and its `knowledge` context) to kit-core's uploads group. Its importers were already at or above core: `services/ai/{files,documents}.ts` import the table file directly (now downward), `services/ai/ingest.ts` takes `files` from `pkg/core` instead of `pkg/ai`. The kit-ai context baseline is unchanged (5).
- **kit-core's relation part** is `pkg/core-relations.ts` (`coreUserRelations`, `coreTenantRelations`: the eight `users` fields, `files` included, and the seven `tenants` fields, `settings` the one `one()`). `relations.ts` now writes no field inline: three `relations()` calls, each only spreading parts, which `schema-slices.test.ts` checks beside the 97 relations it already pinned (identical to the fixture).
- **Importers moved: 43**, by the same codemod (each name to the slice exporting it): kit-core 22 (`db/client.ts` stays, item 4), kit-sdk 4 (`plugins/api/{auth,db,identity}.ts`, `plugins/types.ts`), kit-testkit 5, kit-evals 7, kit-tools 3. With part one's 61 that is all 104 kit importers but `db/client.ts`.
- **Two upward table edges §0.5 named are now visible, not fixed**: `services/access.ts` → `pkg/ai` (`documents`, `documentGroups`: the documents visibility resource, which §4 gives to kit-ai's unit in S9d) and `services/home.ts` → `pkg/ai` (`aiUsage`: the Home spend chart). Moving either is a behaviour change, not an import line; both were hidden behind the barrel line until now.
- A `with:` from a kit-ai table into kit-core: `documents` with `file` (and `owner`), and `users` / `tenants` with core's `files` beside kit-ai's `documents` (`tests/api/schema-relations.test.ts`, type and row). Dropping `files` from the core part fails typecheck on five lines of it.
- Baseline: 147 → **108** edges (shell 106 → 65, upward 0 → 2: the two above); binding reads 11, contexts 5.
- **`client.ts` takes the schema, and `KitDatabase<S>`** (its own commit). The client imports no table: `openDatabase(env, schema)`, `createDatabase` / `createNeonDatabase(url, schema)`, `getScriptDatabase(url, env, schema)` (memoised per schema), `cloudflareDatabase(env, config, schema)`; `kit.database` hands in the barrel. The app's `Database` stays the whole schema through a module-augmentation registry (`DatabaseRegistry`, filled in `src/env.ts` as S1 did for bindings), so every carrier (`AppVariables.db`, `JobContext.db`, plugin contexts) is unchanged. `KitDatabase<S> = Omit<PgDatabase<…, S>, '_' | 'query' | 'transaction'> & { query: Pick<…>; transaction(fn: (tx: KitDatabase<S>) => …) }` (the spike's shape); `CoreSchema` beside it, `AiDatabase` / `AgentsDatabase` / `McpDatabase` in `pkg/<package>-database.ts`, each over its own and the lower slices. `Database`, a `tx`, and a higher package's view all pass to a lower one with no cast; a lower into a higher fails; a `with:` over a field only the shell composes is typed `never` on a package's view (`tests/config/kit-database.test.ts`). No package function was retyped yet: that is per-package follow-up work, a signature at a time. The agent-run body opens each step's database through the host (`deps.openDatabase`), so kit-agents no longer reads `HYPERDRIVE` (binding reads 11 → 10).
- **Four composition roots import the barrel** to hand its value in: `tests/helpers/db.ts`, `tests/kit/unit.ts` (kit-testkit), `scripts/seed.ts`, `scripts/agent-replay.ts` (kit-tools), which `schema-slices.test.ts` pins as the only kit files that do. `plugins/api/{auth,db}.ts` re-exported `User` / `Tenant` from the barrel and now from `pkg/core` (same members). Baseline after it: **109** (shell 66: −1 `client.ts`, −2 plugin API re-exports, +4 openers).

**What S14 changed in this design (2026-12-01).**
- **The supplement mechanism did not exist; the smallest form of it is built here.** There was no "supplement" convention, only §11's description and the existing rule that custom SQL is a generated migration edited before it is applied (`.claude/rules/database.md`). The upgrader that writes a release's supplements into a copy's journal (§11) is Phase B; until then the porting note says to paste it. A supplement is data in the owning package's tree: `db/schema/pkg/agents-supplements.ts` exports `AGENTS_SQL_SUPPLEMENTS` (`{ name, sql }`) and `AI_USAGE_AGENT_RUN_FK`. Its `sql` is idempotent (`DO $$ … IF NOT EXISTS (… pg_constraint …) THEN ALTER TABLE "ai_usage" ADD CONSTRAINT … END IF; $$`), so it runs unchanged where the constraint exists (every database migrated before) and where it does not.
- `ai-usage.ts` writes `agentRunId: uuid('agent_run_id')` with no `.references()` and imports no kit-agents file. `pnpm db:generate --name kit-ai-usage-run-fk` wrote `ALTER TABLE "ai_usage" DROP CONSTRAINT …` with a snapshot that no longer lists the key; the SQL was replaced, before it was ever applied, by the supplement verbatim (`migrations/0046_kit-ai-usage-run-fk.sql`, three comment lines above it); the snapshot and journal are drizzle-kit's, untouched. `pnpm db:generate` afterwards reports no changes, and `pnpm db:generate --check` (the order check plus all 47 migrations on an empty scratch database) passes. `pnpm web db:check` is only a connection check (`scripts/test-db-connection.ts`); the drift check the brief meant is `db:generate --check`.
- `aiUsageRelations` keeps its name and fields, but is now the shell's: `relations.ts` composes kit-ai's `aiUsageOwnRelations` (`tenant`, `user`) and kit-agents' `agentsAiUsageRelations` (`agentRun`). The 97 relations are identical to the S13 fixture.
- **Proof the database is the same**: a scratch `pgvector/pgvector:pg17` migrated at the base commit, then forward through 0046, and a second one migrated from empty on the branch, both dump byte-identical to the base (`pg_dump --schema-only`, after dropping the two random `\restrict`/`\unrestrict` nonce lines pg_dump 17.6 writes), and their `pg_constraint` rows (name, type, `confdeltype`, `confupdtype`, validated, definition; 194) are identical: `ai_usage_agent_run_id_agent_runs_id_fk FOREIGN KEY (agent_run_id) REFERENCES agent_runs(id) ON DELETE SET NULL`. With the constraint dropped by hand, the supplement re-created it with the same definition.
- `tests/api/schema-supplements.test.ts`: every supplement's `sql` is in some migration verbatim, the migrated test database holds the key with `ON DELETE SET NULL`, the supplement runs again as a no-op, and deleting a run nulls its usage rows' `agent_run_id`. In a copy that applied drizzle-kit's `DROP` unedited, the first two fail.
- Baseline: 229 → **228** (upward 23 → 22: `db/schema/ai-usage.ts → agent-runs.ts` gone); binding reads 12.

### 6. Order of work

Every slice passes the full `pnpm gate` and the plugin matrix, and strictly shrinks `scripts/kit-boundaries-baseline.txt`. The `binding-read` baseline is a separate file that also only shrinks.

| Slice | Content | Depends on | Files | Edges removed (est.) | Risk |
|---|---|---|---|---|---|
| **S1. Bindings through the registry, plus the ratchet** (done) | `RegisteredBindings` in `packages/shared/src/kit/registry.ts`; new shell `src/env.ts` (concrete `AppBindings`, the AI augmentation, the registry augmentation); `api/types.ts`; `plugins/api/types.ts`; `worker.ts`; `binding-read` kind in `scripts/lib/kit-boundaries.mjs` with its own baseline; `kit-packages.mjs` (`env.ts` → shell) | — | 16 source and test files (+ 2 baselines, docs) | **170**: 168 alias, 2 direct (579 → 409). `binding-read` baseline: **53** lines (one per file and binding, not per call site) | low: types are identical in the app (`tests/config/bindings-registry.test.ts`) |
| **S2. Pattern slice: Platform plus realtime end to end** (done) | Platform types; `platform/cloudflare/{platform,realtime,notifications-hub}.ts`; `createNotificationsHub()` factory; `platform/host.ts` (`EnvHost`); `host.ts` (`config`, `platform` fields); `platformMiddleware`; `Realtime = {defer, hub}`; `ws.ts` uses `accept`; `knowledge/{extract,review}.ts`; `plugins/api/realtime-step.ts`; the queue, Workflow and runtime hand-offs; testkit helpers; package map | S1 | 33 source and test files (+ 2 baselines, docs) | **17** (407 → 390): 2 upward, 4 direct, 11 alias — the alias lines are `JobsQueue`'s, which went neutral here rather than in S3. `binding-read`: **4** (53 → 49); `NOTIFICATIONS_HUB` 5 → 1 (`tests/mocks/bindings.ts` `stubs()`, S15). Merged over S10 and the second org-routes batch: 400 → **379** (upward 44 → 42, cloudflare 59 → 55, alias 116 → 101, shell 181), binding reads 55 → **51** | medium (websocket path) |
| **S3. Jobs** (done) | `platform.jobs` (`platform/cloudflare/jobs.ts`); `queueHandler(host)` + `jobBatchOf` (`platform/cloudflare/queue.ts`, replacing `api/queue.ts`); `processJobsBatch(batch: JobBatch, deps)` with `platform` required; `JobContext.platform` and `StartContext.platform` required; `emitEvent(db, jobs, …)`; `plugins/api/jobs-queue.ts` (`jobsOf`); 13 route reads → `platformOf(c).jobs`; `RecordingJobsQueue`, `testPlatform(env)` | S2 | 51 source, test and script files (+ 2 baselines, the plugin API list, docs) | **5** (379 → 374): cloudflare 55 → 50 (`api/queue.ts` `ExecutionContext`/`MessageBatch`, `queues/jobs.ts` `Message`/`MessageBatch`, `events/emit.ts` `Queue`). `binding-read` **14** (51 → 37); `JOBS_QUEUE` 15 → 1 (`tests/mocks/bindings.ts` `createTestEnv`/`stubs()`, S15) | medium-low |
| **S4. Storage and uploads** (done) | `platform.storage`, `bucket(binding, s3Name?)`, `presignPut` (only with the key pair and the S3 name); `platform/cloudflare/storage.ts` (`createR2Storage`, `cloudflareStorage`, `cloudflareBucket`, `r2BucketOf`) and `platform/cloudflare/sigv4.ts` (moved unchanged); `PutOptions.ifAbsent` + `StorageObjectExistsError`; the upload service, two routes, two handlers and six plugin-API files over the platform; `ConfirmedUpload.binding`; `MemoryStorage` (`@testkit/unit`), `testStorage(env)` | S2 | 19 source, 10 test files (+ `platform-storage.test.ts`, `mocks/storage.ts`, baselines, the plugin API list, docs) | **6** (374 → 368): cloudflare −5 (`services/storage.ts` `R2Bucket`/`R2Object`, `uploads/targets.ts` `R2Bucket`, `plugins/api/storage.ts` `R2Bucket`, `plugins/api/uploads.ts` `Cloudflare`), alias −1 (`uploads/service.ts → targets.ts#UploadTarget`). `binding-read` **6** (34 → 28); `FILES` 6 → 1 (`tests/mocks/bindings.ts`, S15) and the `[computed]` line gone | high: the signed URL is pinned to a golden computed from the old code |
| **S5. Rate limits and locks** (done) | `rateLimiter`/`locks`; `platform/cloudflare/rate-limits.ts` (the KV algorithm, unchanged); `enforceRateLimit`; `operationLock(locks: Locks \| null)`; 10 call sites, each a required capability; the `ai-test` limit moved into `testAiConfigAs`; `MemoryRateLimiter`/`MemoryLocks` (`@testkit/unit`), `testLocks`/`testRateLimiter` | S2 | 15 source, 10 test files (+ 2 new tests, baselines, docs) | **0** boundary edges (379 → 379: the KV surface was a structural interface, so no line ever carried it). `binding-read`: **3** (51 → 48); `RATE_LIMIT_KV` 5 → 2 (`public-site-switch.ts`, not a limit; `tests/mocks/bindings.ts`, S15) | low |
| **S6. AI** (done) | `platform.ai`/`converter` (`platform/cloudflare/ai.ts`: `cloudflareAi` = the binding, `cloudflareConverter` over `toMarkdown`); `AiEnv`, `WorkersAiBinding`, `markdownConverterOf` deleted; every former `AiEnv` parameter is a required `Pick<Platform,'ai'>` (`'ai'\|'converter'` for `ingestFile`/`convertAndIndexDocument`/`canConvert`/`convertToText`); `AgentRunEnv` lost `AI`; `AgentToolContext`/`AgentContext` gain `platform`; `executeRun` and `ReplayOptions` take `platform`; `plugins/api/models.ts` (`modelsOf`); `RecordingModelRuntime`/`RecordingConverter` (`@testkit/unit`) | S2 | 52 source, script and eval files, ~55 test files (+ 2 new tests, baselines, docs) | **47** (374 → 327): alias 101 → 56, cloudflare 50 → 49, upward 42 → 41. `binding-read` **7** (34 → 27); `AI` 10 → 3 (`scripts/agent-replay.ts`, `tests/helpers/ai.ts`, `tests/mocks/bindings.ts`). Merged over S4: 368 → **321**, binding reads 28 → **21** | medium (zero-key path, `DEV_WORKERS_AI=off`) |
| **S7. Run engine and Workflow factory** (done) | `platform.runs` (`platform/cloudflare/runs.ts`: `cloudflareRuns` = the binding) and `versionId`; every former `AgentRunsEnv` parameter is a required `runs: AgentRunEngine \| null`; step bodies take `Pick`s of `RunPlatform`; `runAgentRun` requires `config` + `platform`; `createAgentRunWorkflow(host)`, declared as a class in `worker.ts`; `RecordingRunEngine` (`@testkit/unit`); real run in Miniflare | S6 | 21 source, 30 test files | 0 edges; binding reads 21 → 19 | **high** (needs the Miniflare run test) |
| **S8. Remaining entry points and database opening** (done) | `host.database` (`cloudflareDatabase`); `Invocation` + `invocationOf`; `scheduledHandler(host)`, `emailHandler(host)`; `InboundEmail`; `dispatchScheduled(inv, cron)`, `dispatchEmail(inv, message)`; `databaseMiddleware(open)`; `trackDeferred` and the close-after-settled rule at fetch, cron and email; `TaskContext.platform` required; `prunePendingUploads(db, platform)`; `processJobsBatch` `createDb` required; `streamDatabase` and the span store over the request's opener | S3 | 24 source and test files changed, 8 new (+ 2 baselines, the plugin API list, docs) | **8** (368 → 360): cloudflare 45 → 38 (net −7: eight `ExecutionContext`/`ScheduledController`/`ForwardableEmailMessage`/`Hyperdrive`/`Cloudflare`/`R2Bucket` lines gone, `ForwardableEmailMessage` moved to `plugins/api/email.ts`), alias 99 → 99 (`plugins/types.ts → …#EmailHandler` renamed). `binding-read` **6** (28 → 22); `HYPERDRIVE` 9 → 3. Merged over S6: 321 → **313**, binding reads 21 → **15** | medium |
| **S9a. Kit units and job/cron dispatch** (done) | `api/units.ts` (`CoreUnit`, `UnitListError`); four kit unit files; `host.units`, `CoreHost`; job, cron and email dispatch over the units; `onJobDropped`; `ScheduledTask` requires the tenancy choice; no unit-list read at import on the dispatch path (`liveRecord`, `onceRecord`); the governance test (filters wait for S9d) | S3, S8 | 21 source and test files changed, 11 new (+ 2 baselines, the plugin API list, docs) | **14** net (313 → 299): upward −9, shell −6, testkit shell +1. `binding-read` unchanged (15; 12 merged over S7) | **high** (behaviour) |
| **S9b. Grants, features, home, upload targets** (done) | `unitsMiddleware` / `unitsOf(c)`; `CoreUnit` gains `grants`, `access`, `dependsOn`, `deploymentFeatures`, `homeSections`, `uploadTargetHandlers`; `buildAbility`, the features, the governed lists, Home and the upload targets take `units`; the governance filters, tested with the kit units present; Home parts and `documents` on the kit units; `installedUnits()` door for the uncarried paths | S9a | 48 source and test files changed, 7 new (+ the fixture, the baseline, docs) | **11** net (299 → 288; 290 → 279 merged over S11): upward −7, shell −4. `binding-read` unchanged (12) | **high** (permissions) |
| **S9c. Hooks, subscribers, app registries** (done) | `CoreUnit.hooks` / `eventHandlers` / `eventSubscribers()`; `onTenantSuspended` (kit-agents) and `onMembershipEnded` (kit-mcp) through `services/unit-hooks.ts`; the tenant hooks, subscribers, emit and the org services take `units` (required); `JobContext.units`; `app-handlers.ts` deleted; `units/plugin-doors.ts` for the plugin API | S9a, S7 | 31 source, 4 CLAUDE.md and 27 test files changed, 3 new (+ the fixture, the baselines, docs) | **10** net (217 → 207): upward −5, shell −3 (−5, +2 doors), alias −2. `binding-read` unchanged (12) | medium |
| **S9d. Remaining units-list readers take `units`** (done) | every reader takes the list (required): `visibilityResources(units)`, the prompt registry, budgets, autonomy, inventory, the tool units, the knowledge registry, `apiPrefixes(units)`, `runRequester` / `authRequester`, `unitPlacement`, `tenantFeatures`; `isGovernedUnit` wherever a list is shown, granted or killed; `createApp(units)` + a lazy `app`; `PluginContext.units`; both doors deleted (`installedUnits()`, `units/plugin-doors.ts`); the off-step `kit.agent-run.settled`; four kit-ai context crossings fixed | S9a, S10 | 91 source and eval files, about 60 test files, 10 new (+ the fixture, the baselines, the plugin API list, docs) | **20** removed, **2** added (147 → 129 alone; 109 → 91 merged): the `units/server`, `plugins/server` and door edges; added `scripts/{tool-egress,agent-replay}.ts` → `kit.ts`. `binding-read` unchanged (11 alone, 10 merged). Contexts **5 → 1** | medium |
| **S10. Agents registry split** (done) | `services/agents/definition.ts` (types, `AgentEntry`, `AgentDirectory`, `createAgentDirectory`); `registry.ts` keeps the list and `agentDirectory`; every agent service and `budgets.ts` take `agents`; `plugins/api/app-agents.ts` is the one door for the zero-argument members; `tests/helpers/agent-directory.ts`; `tests/config/agent-directory.test.ts` | S1 | 42 source, script and eval files, 37 test files | **13** net (407 → 394): shell −14 (196 → 182; −5 type-only), alias +1 (109 → 110: ten renames, three new). `-> registry.ts` lines 20 → 6. `binding-read` **+2** (53 → 55), see §4 | medium |
| **S11. AI/agents boundary** (done) | `services/agents/tools/` → `services/ai/tools/` (all twelve files); `ai/budgets.ts` (neutral error, arithmetic, chat caps); `ai/tracing.ts` (`traceChatClient`); `ToolRequester` → `member-ability.ts`; evals and feedback → kit-agents in place; **`runToolLoop` requires `admission`** (`ToolLoopAdmission`, `ctx.admission`, `tool_loop_unadmitted`) | S10, S6 | 12 moved, ~30 source, ~25 test files (+ 1 new test, baselines, docs) | **9** (313 → 304): upward 41 → 32. `binding-read` 12 → 12. Merged over S9a: 299 → **290** (upward 23) | medium |
| **S12. Plugin facade** (done in part: kill switch and email type left) | `PluginContext.platform` required, every plugin context built from its invocation's platform; `storageOf`/`jobsOf`/`modelsOf`/`runsOf`/`hubOf` deleted; `index.ts` and `peers.ts` shell; structural `durableObject`; `workflowCtxOn(step: Step, invocation)` + `cloudflareStep` in `platform/cloudflare/step.ts`; `adaptPluginUploadTarget` in the sdk, applied in `units/server.ts`; `PluginConfirmedUpload.storage`; public and UI slot types in kit-core/kit-ui | S3, S4, S10 | 40 source and test files, 6 new | **60** (217 → 157): upward 15 → 5, shell 111 → 109, cloudflare 37 → 23, alias 54 → 20. `binding-read` **1** (12 → 11: `plugins/api/workflow.ts -> HYPERDRIVE`). Merged over S9c: 207 → **147** (upward 0), binding reads 12 → **11** | **high** (plugin API) |
| **S13. Schema barrel** (done) | ~~agents and mcp right after S1; ai after S11~~ (done: `pkg/*.ts` slices, relation parts, 61 importers); ~~core after S9c plus the `files.ts` reclassification; sdk/testkit/evals/tools last; relation parts~~ (done: 43 importers, `files` to core, `pkg/core-relations.ts`); ~~`client.ts` takes schema; `KitDatabase`~~ (done: registry-typed `Database`, `KitDatabase<S>` and per-package views; functions retyped later) | see left | 104 importers | 102 shell (2 became upward) | low (mechanical); `KitDatabase` medium |
| **S14. `ai_usage` FK** (done) | `.references()` dropped; `pkg/agents-supplements.ts`; `0046_kit-ai-usage-run-fk.sql` runs the supplement instead of the generated `DROP`; `aiUsageRelations` composed in the shell | H4 | 6 source, 1 migration, 1 test | **1** upward (229 → 228) | medium (migration) |
| **S15. testkit, evals, tools** (done) | binding fakes → the Cloudflare package's testing entry (`tests/mocks/{bindings,cloudflare-workers}.ts`; the neutral fakes → kit-core's); `scriptPlatformChat` and `withWorkersAi` beside them; the app handed to the test kit by `tests/test-app.ts` (shell) through a lazy loader (`tests/helpers/test-app.ts`); seed, replay and egress report split into `scripts/lib/*` + shell entries at the old paths; replay borrows AI through `kit.platform`; `runCron` (deprecated alias `dispatchScheduled`); `makeAgentToolContext` | S2–S8 | ~45 source and test files, 7 new (+ baselines, the plugin API list, docs) | **43** (91 → 48: shell 53 → 33, cloudflare 23 → 5, alias 13 → 8, upward 2). `binding-read` **8** (10 → 2). No kit-testkit, kit-tools or kit-evals line left but `tests/helpers/plugins.ts → plugins/types.ts#AnyServerPlugin` (alias; `EmailHandler`, S16) | low |
| **S16. Cleanup** (done in part: see the note below) | kill switch → `platform.publicSiteSwitches`; `DatabaseEnv.poolerUrl`; plugin `workflowCtx` through `kit`; the documents' visibility resource and Home's spend part on the kit AI unit; `EmailHandler` message and the upload target's raw bucket through the type registry; the `AppBindings` alias deleted; six `SPLIT` entries dropped; prompt keys, the event registry and the inventory's public functions off the shell | all | ~70 | **23** of its own (91 → 68 before S15 landed; 48 → **30** after merging it: shell 28, cloudflare 2). `binding-read` **0** (its two lines: the switch and the driver seam) | low |

**As built (S12).** Contexts carry the platform: `PluginContext` gains a REQUIRED `platform: PluginPlatform` (= `Platform`), so `RequestCtx`, `DetachedCtx`, `PublicCtx`, `JobCtx`, `CronCtx`, `EmailCtx`, `EventCtx`, `StepCtx` and `WorkflowCtx` all have it, set from the invocation's own (`platformOf(c)`, the batch's, the tick's, the run's); `ToolCtx` and `AgentCtx` take `storage()`/`emit` from the core context's platform, whose `Pick`s widened (`AgentToolContext.platform: Pick<'ai'|'storage'>`, `AgentContext.platform` and `ReplayOptions.platform: Pick<'ai'|'storage'|'jobs'>`, `RunPlatform` + `storage`/`jobs`). `ctx.env` is unchanged.

**Correction (plugin compatibility).** S6 made `AgentToolContext.platform` required, and the plugin slot `ServerPlugin.tools(ctx)` was typed with that internal type, so a plugin test that calls its own builder with a hand-written literal (`web-knowledge` 3.17.0, `{ db, cfg, env, scope }`) stopped compiling (TS2741). The published `AgentToolContext` (`plugins/api/ai.ts`, the slot's type) is now the internal one with `platform` optional and deprecated (required at 1.0); the kit's own type and every construction site keep it required (a type test in `plugin-hand-built-contexts.test.ts`), and `toolCtx` in `@/plugins/api` supplies the app's platform when it is missing, as `platformFor` does for the knowledge helpers.

| Helper or site | Was | Is |
|---|---|---|
| `backgroundMethods` (`enqueue`, `nudge`, `storage()`) | `jobsOf(env)`, `hubOf(env)`, `storageOf(ctx)` | `ctx.platform.jobs` / `.realtime` / `.storage` |
| `requestCtx`, `detached()`, `publicCtx` | `jobsOf(c.env)`, `storageOf` | `platformOf(c)` |
| `eventCtx`, `tenantEmitter`, `eventEmitter` | `jobsOf(env)`, `hubOf(env)` | `ctx.platform` (`EmitterContext = db + logger + platform.jobs`) |
| `agentRunStarter` | `runsOf(env)`, `createStepRealtimeFor(env)` | `platform.runs`, `stepRealtime(platform.realtime)` |
| `toolCtx` / `agentCtx` `storage()`, `agentCtx` `emit` | `storageOf`, `jobsOf(env)` | the core context's `platform` |
| `ingestDocument`, `ingestDocumentFile`, `deleteIngestedDocument`, `ingestPlatformDocument` | `modelsOf(env)`, `jobsOf(env)`, `storageOf` | `ctx.platform` |
| `searchKnowledge`, `chatModelAvailable` | `modelsOf(env)` | sdk `searchKnowledgeWith` / `chatModelAvailableWith` take `platform: Pick<'ai'>`; the shell members of the published names fill it from `env` for a hand-built context |
| `provisionFor` | `hubOf(env)` | `ctx.platform.realtime` (shell member fills a hand-built context's) |
| `createStepRealtimeFor(env)` | sdk, `hubOf(env)` | shell, `stepRealtime(cloudflareRealtime(env))`; the sdk has `stepRealtime(hub)` |
| `workflowCtx(step, env, config, logger)` | sdk, `WorkflowStep`, `withStepDatabase` over `env` | shell, `workflowCtxOn(cloudflareStep(step), { env, config, logger, platform, openDatabase })`; each step opens and closes its own handle through `openDatabase` |
| `listAgents()` | sdk over `app-agents` | shell over `listAgentsIn(directory)` |
| `durableObject` (+ `RequestCtx`, `BackgroundMethods`, `EventCtx` members) | `DurableObjectNamespace<T>` → `DurableObjectStub<T>` | `<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, …): Stub` — inference gives the same stub type |
| plugin upload targets | adapted in core `targets.ts` (upward to `http.ts`/`uploads.ts`) | `adaptPluginUploadTarget(id, declared, rawBucket)` in `plugins/api/upload-targets.ts`, applied by the shell (`units/server.ts`, plugins and domains) with `r2UploadBucket`; core sees only `uploadTargetHandlers` |

Deviation from H5: there is no `sdk.ts`. `index.ts` keeps its explicit, ordered re-export list from the sdk files, then imports what its own members need at the END: under the test runner an `export * from './sdk'` hides the whole SDK from a plugin module evaluated inside the barrel cycle until all of it has loaded (`createRouter is not a function`), and `./identity` must still be requested after `./http` and `./ai` (`plugin-api-load-order.test.ts`). The boundary lint treats a plugin's import of the two declared shell entries (`PLUGIN_SHELL_ENTRIES`) as legal; a kit package importing them is still a `shell` crossing.

Slot types: `PluginPublicMount`, `PluginPublicMountOptions`, `PublicSiteCsp`, `PublicSiteFormPath`, `PublicSitesDeclaration` live in `api/middleware/public-types.ts` (with `PublicSiteUnit`, what `publicSitesMiddleware` reads); `PluginHeaderItem`, `PluginHeaderPlacement`, `PluginHomeCard` in `ui/components/plugin-slots.ts` (types only: a `.tsx` there pulled `ErrorBoundary`'s `import.meta.env` into the evals typecheck); `PluginNavGroup` in `SideNav.tsx`; `PluginSettingsTab` in `useNavigationEntries.ts`. `plugins/types.ts` re-exports each under its name. `inventory.ts` takes `ServerUnit` from `units/server.ts` (already a shell edge there).

Three baseline lines are relocations, not new crossings: `inventory.ts -> units/server.ts#ServerUnit` (was `-> plugins/types.ts#ServerUnit`), and `upload-targets.ts -> uploads.ts#PluginUploadTarget` / `#PluginConfirmedUpload` (were `targets.ts`'s; the second types the deprecated raw `bucket`).

Not done, left for a later slice: the public-site kill switch still reads `RATE_LIMIT_KV` (`services/public-site-switch.ts`); `EmailHandler` is still typed against `ForwardableEmailMessage`; chat stats and the MCP consent screen still take `env`, because `ToolCtx.env` stays and `toolsFor` hands it to plugin tools.

**As built (S16).** Every change was pinned on the base before it moved; the access-control parts (the documents' grant read, the kill switch) have mutation tables in the slice's report.

- **Kill switch.** `Platform.publicSiteSwitches: PublicSiteSwitches | null` (`read(unitId)`, `write(unitId, value)`), built by `cloudflarePublicSiteSwitches(env)` in `platform/cloudflare/public-site-switches.ts` over `RATE_LIMIT_KV` with the key it always had; `services/public-site-switch.ts` keeps the value and when to bump it, and takes the capability. `runUnitToggledHooks` and `DomainSettingsWriteDeps` take `platform`. The middleware's `ExecutionContext` is Hono's, so the cloudflare line in `public-sites.ts` went too.
- **Database.** `DatabaseEnv.poolerUrl` replaces `HYPERDRIVE`; `cloudflareDatabaseEnv(env, config)` fills it, and a 9-case table pinned on the base proves each driver opens the same URL. `provideApp(kit)` stores the host, so the plugin barrel's `workflowCtx` takes `host.platform` / `host.database` like the Workflow class. No kit-agents or kit-sdk file reads `HYPERDRIVE`.
- **Upward imports.** `services/ai/document-visibility.ts` (knowledge context) holds the documents' `VisibilityResource`, carried on `kitAiUnit.visibilityResources`; `visibilityResources(units)` is a plain flat-map, kit units first, so documents still lead. `services/ai/home-spend.ts` (spend context) is the `spend` home section. Both `upward` lines are gone.
- **Plugin types.** `KitRegistry` gains `emailMessage` and `objectBucket`, registered by `src/env.ts` as `ForwardableEmailMessage` and `R2Bucket`; `EmailHandler` and `PluginConfirmedUpload.bucket` read them (`RegisteredEmailMessage<InboundEmail>`, `RegisteredObjectBucket`), identical in the app (type tests), neutral alone. That removed the sdk's last two cloudflare lines and all 13 cloudflare-alias lines. The `AppBindings` alias in `api/types.ts` is deleted: it was never in `docs/plugin-surface.json`, so no plugin could import it through a declared entry.
- **SPLIT.** Dropped: `scheduled.ts`, `queues/jobs.ts`, `access.ts`, `email.ts`, `home.ts`, `ai/tools/index.ts` (an app's tool is a domain's `tools(ctx)`; `rules/tools.md` said otherwise and is corrected). Kept: `permissions/abilities.ts` (still names the ai, agents and mcp subjects), `prompts.ts` (the example agents' prompts are in `CORE_PROMPT_REGISTRY`), `config.ts`, the shared composers, the fat routes and pages, `seed.ts`.
- **Shell crossings closed.** `prompts.ts` and `events/registry.ts` read `RegisteredUnits` for their types; the event table is built from the caller's units (`eventDefinitions(units)`, memoised per list; `bindableAgentsOpenTo` takes `units`); the inventory takes `publicFunctions` from the shell route.

Left, with the reason:
- `config.ts → shared/units.ts`: `pluginConfigShape` is built from the units at module load; the config builder is step 6.
- `packages/shared/src/{ai/agents,features,jobs,permissions,realtime}.ts → units.ts`: the builder call lives there and about 130 consumers import the composed schemas by these names; re-pointing them is a slice of its own.
- `knowledge/registry.ts → knowledge/entity-types.ts`: `APP_ENTITY_TYPES` is the documented home of bare (unprefixed) app entity types. Injecting it means a load-time global or retiring bare names in favour of domain-prefixed ones, which is a design decision.
- `workflows/agent-run-body.ts` and `plugins/api/app-agents.ts → services/agents/registry.ts`: the run body's default directory and the sdk's `AgentKey` typing both come from the module-scope registry; no design that keeps the key enum's typing was proven, so neither moved.
- Chat stats and MCP consent still take `env`: they build the tool list, and a plugin's `ToolCtx.env` is published, so a plugin tool may read its own bindings.
- `binding-read`: empty after merging S15 (S16 removed the public-site switch's and the driver seam's lines). The two `cloudflare` lines left are `services/mcp/{authorization,tools}.ts` naming `Cloudflare.Env` for the tool context's `env`.

**As built (S15).** The test kit reads the app through one shell-owned setup point. `tests/test-app.ts` (shell, first in every project's `setupFiles` and `globalSetup`, and imported by `apps/evals/setup.ts`) registers a loader with `provideTestApp`; the loader imports `@/kit`, the schema barrel, `@/plugins/server` and `@/app` one at a time when first called. Testkit modules call `needTestApp()` at import, the setup files `beforeAll(preloadTestApp)`, and async readers (`request`, `runCron`, `withServerPlugins`) `await loadTestApp()`. Loading lazily keeps a test file's `vi.mock` of an app module effective: vitest does not apply a test file's mocks to modules a setup file imported. The pooled harness handle (`setupTestDatabase`) is a Proxy that opens the drizzle handle over `testApp().schema` on first use. A value read while a file is collected throws, naming the fix (`wrangler-parity.test.ts` now reads its unit-derived lists inside the tests). `api-fixtures-setup.ts` became shell: it splices the fixture into the real barrel. The `@testkit/*` signatures are unchanged; the plugin API grew by `runCron`, `makeAgentToolContext` and `AgentToolContextOptions`.

The three tools are libraries over a `SeedApp` / `ReplayApp` / `{ units, agents }` argument (`scripts/lib/{seed,agent-replay,tool-egress}.ts`). Their entries stay at the old paths, because `pnpm seed`, `pnpm web agent:replay`, `scripts/plugin.mjs` and `.rocketflare.json` name them. The schema-slices pin now expects no kit package file to import the schema barrel. The `SPLIT` entry for `scripts/seed.ts` is gone. Verified against the base: `seed --demo` on a fresh pgvector database printed the same lines (bar the random key), a re-run added nothing, and the replay and egress outputs were byte-identical.

**Decision (S15): where a package's database tests live.** They stay in the app's `api` projects (`apps/web/tests/api/**`), on the real per-checkout Postgres, reaching the app through `tests/test-app.ts`. No package gets a database harness of its own in Phase A. Reasons: a kit package's tables exist only inside the app's database, migrated from the app's migrations (the host generates the DDL from the app's schema, plugins and domains included, and RLS and grants run over all of it). A package-local suite would need migrations no package owns. Plugins already test this way, in the host's projects. The boundary rule is carried by the loader rather than by the location: a kit test file is kit-testkit code and reaches the app only through `testApp()`. Revisit when a package is extracted to its own repository: that needs a schema-only migration step per package.

**What can run in parallel:**
- after S1: S2 and S10 and S13-agents/mcp;
- after S2: S3, S4, S5, S6 (each touches disjoint call sites; merge one at a time because `host.ts`, `api/index.ts` and `platform/types.ts` are shared);
- S9b and S9c after S9a;
- S12 and S15 at the end.

S1 is the smallest precondition. S2 is the smallest slice that shows every pattern at once: a Platform member, the CF builder, `host.ts`, a middleware export, a factory-made class, a carrier reshaped, and a protocol router thinned.

### 7. Where the code contradicts the plan

1. **§6 "header names declared in core"**: Rocketpod's `RealtimeHub.accept(request, member)` removes them entirely. That is better.
2. **§8.13's member list** differs from Rocketpod's actual `Platform`: it has `rateLimiter` + `locks`, `converter`, `mailer`, `publicFetch`, `guide`, and storage as `TenantStorageFactory` with a required `presignPut`.
3. **§8.5's "74 relational uses"**: the count is 80, with zero `with:`. The `never` hazard is latent, and kit code uses none of `relations.ts`' `many()` relations.
4. **The baseline undercounts upward edges** hidden behind the barrel (§0.5). `files.ts` is in kit-ai but core-owned.
5. **`peers.ts`** is listed as a split into kit-sdk + shell; it is wholly shell. The zero-argument declared members cannot "come from the host" without breaking the plugin API.
6. **§18 plugin prep step 3** ("replace any direct Cloudflare API use"): sites' own R2, KV and Images bindings have no neutral counterpart, so `ctx.env` must stay on plugin contexts.
7. **§8.3 "five modules read units at module load"**: `access.ts` reads at call time and memoises (`:178-195`). Load-time reads are `jobs.ts:99`, `scheduled.ts` `SCHEDULED_TASKS`, `email.ts:57`, `agents/registry.ts:312`, `prompts.ts:316`.
8. **`CORE_PROMPT_REGISTRY`** (`prompts.ts:221-233`) includes example-agent prompts, which are app-owned.
9. **`ai_usage.agent_run_id` FK** (`ai-usage.ts:29`) is the one upward edge that is a schema constraint.
10. **§6/SPLIT puts the agent loop in kit-agents**, but chat (kit-ai) runs the same tool loop and tools.
11. **`JobsQueue` (`services/jobs.ts:34-40`) names Cloudflare option types**; Rocketpod already has the neutral `JobSendOptions`/`JobSendRequest`.
12. **Outbound email** has no Cloudflare dependency. Listing it on the Platform only serves convergence with Rocketpod's `mailer`.

### 8. Decisions a human should take before work starts


**Decided 2026-12-01.** H1 (the registry), H2 (Rocketpod's names) and H9 (the `Realtime` and `Step`
shape changes) were taken as slices S1 and S2 were built. The user then chose: H3 a narrow `ai`
member with the adapters staying in kit-ai; H4 the foreign key restored by a kit-agents SQL
supplement; H6 one `host.units` list with `kind: 'kit'`; H7 tools, the tool loop and the budget
engine in kit-ai; H8 the test kit's integration entry may depend on the Cloudflare package for
1.0; H5 `@/plugins/api/index.ts` and `peers.ts` become shell files over the sealed SDK.

| # | Question | Options | Recommendation |
|---|---|---|---|
| H1 | How plugin-facing `env` is typed | Registry key `bindings`, the same type as today; or `Readonly<Record<string, unknown>>`, which breaks `sites-publishing.test.ts:757` | Registry. It extends §8.4's single entry to a second augmentation site in the app. |
| H2 | Platform names | Adopt Rocketpod's verbatim | Yes. The kit keeps `StorageService` + `bucket()` + optional `presignPut` in Phase A and converges on `TenantStorageFactory` later. |
| H3 | Workers AI | `ai: ModelRuntime \| null` with the workers_ai adapters staying in kit-ai; or a `models` member with the adapters moved into the CF package | The first, for Phase A |
| H4 | `ai_usage` → `agent_runs` FK | Drop `.references()` and restore it with a kit-agents SQL supplement; or drop the FK (loses `ON DELETE SET NULL`); or a link table | The supplement |
| H5 | `@/plugins/api/index.ts` and `peers.ts` | Make both shell files: index re-exports a kit-sdk `sdk.ts` plus `listAgents` and the CF `workflowCtx` overload | Yes. The plugin API is unchanged, and only shell files are allowed to depend on the app's assembled lists. |
| H6 | Where kit units sit | One `host.units` list with `kind: 'kit'` and a filter at the named governance sites; or a separate `host.kit` | One list |
| H7 | Tools, the tool loop and the budget engine | kit-ai (merge the concept); or kit-agents, as the plan says | kit-ai |
| H8 | kit-testkit `integration` entry | Accept that it depends on kit-platform-cloudflare | Accept for 1.0; the `unit` entry stays neutral |
| H9 | `Realtime` shape change, and `workflowCtx`'s neutral `Step` | Change, given zero known constructors or callers; or keep the old fields deprecated | Change, with the shell-barrel overload for `workflowCtx` |

### Critical Files for Implementation
- /Users/clifton/work/rf-phase-a/apps/web/src/platform/types.ts
- /Users/clifton/work/rf-phase-a/apps/web/src/api/types.ts
- /Users/clifton/work/rf-phase-a/packages/shared/src/kit/registry.ts
- /Users/clifton/work/rf-phase-a/apps/web/src/api/queues/jobs.ts
- /Users/clifton/work/rf-phase-a/apps/web/src/plugins/api/types.ts
- /Users/clifton/work/rf-phase-a/scripts/lib/kit-packages.mjs
- /Users/clifton/work/rocketpod/apps/web/src/platform/types.ts (the names to match)
