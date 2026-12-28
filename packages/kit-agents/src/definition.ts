/**
 * What an agent IS, as the runtime reads it: an `AgentDefinition` = the shared `AgentMeta` (key,
 * title, schemas, promptKey, exclusive) + a server-side `run(ctx)`, and the `AgentContext` that
 * `run()` receives. The runtime (`runtime.ts`, driven by `runtime/internal/agent-run-body.ts`) owns
 * the lifecycle — claim, trace, client, cancellation, persistence, events — so an agent is a
 * declarative meta and one async function that reads `ctx.input`, calls the model through
 * `ctx.chat` (with `ctx.tools`), emits progress and returns its output.
 *
 * Which agents an app HAS is not here: that list is the app's (`registry.ts`), and it reaches every
 * service below as an {@link AgentDirectory} its caller hands in. Nothing in this directory but
 * `registry.ts` imports the list.
 */

import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import type { RegistryPromptKey } from '@rocketflare/kit-ai/prompts/internal/registry'
import type {
  Tool,
  ToolApproval,
  ToolLoopAdmission,
  ToolLoopCheckpoint,
  ToolLoopJournal,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentArtifact, AgentArtifactInput } from '@rocketflare/kit-contracts/ai/artifacts'
import type {
  AgentInterruptSpec,
  AgentSteeringNote,
} from '@rocketflare/kit-contracts/ai/interrupts'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type {
  AgentKey,
  AgentMeta,
  AgentRunEventType,
  RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { EventName } from '@rocketflare/kit-core/events/internal/registry'
import type {
  AgentEventBinding,
  AgentEventTrigger,
} from '@rocketflare/kit-core/events/internal/types'
import type { JobsQueue } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { MeteredCall } from './budgets/internal/meter'
import type { MapOptions } from './runtime/fanout'
import type { AgentDecide } from './runtime/internal/decisions'

/** Emitted by the run into `agent_run_events` (and nudged to viewers). */
export interface AgentEvent {
  type: AgentRunEventType
  data: unknown
}

/**
 * The bindings a run hands its agent as `ctx.env` — structural slices, so tests hand in stubs. The
 * run engine and the version id are not here: the runtime takes them from the run's platform
 * (`platform.runs`, `platform.versionId`).
 */
export interface AgentRunEnv {
  JOBS_QUEUE?: JobsQueue | null
}

/** What an agent asks a person through {@link AgentContext.interrupt}. */
export interface AgentInterruptAsk {
  /**
   * **Yours, and it must be stable across attempts.** A resumed or retried `execute` step
   * re-enters `run()` from the TOP and reaches this call again; `(run_id, key)` is what makes the
   * second call find the ANSWER rather than opening a second question. Derive it from
   * something durable — the entity id, the step name — never from a counter or `Date.now()`.
   */
  key: string
  /** What is being asked, in the shape the panel needs to draw it. */
  spec: AgentInterruptSpec
  /** The tool call this ask gates, when it gates one. Set by the tool loop, rarely by an agent. */
  toolCallId?: string
}

/**
 * The answer. `status` is AG-UI's own `ResumeEntry` vocabulary and there is deliberately no
 * `approved` boolean: two ways to say no is how a UI and a server end up disagreeing.
 *
 * A `cancelled` answer only ever REACHES an agent for a kind whose rejection means "tell the
 * model" — `choice`, `input`, `form`. A declined `approval` throws `InterruptDeclinedError`
 * instead, because a person saying no to an action means stop.
 */
export interface AgentInterruptAnswer {
  interruptId: string
  status: 'resolved' | 'cancelled'
  /** Validated against `interruptPayloadSchema(spec)` at the route — parse it with the same schema. */
  payload: unknown
  resolvedByUserId: string | null
}

/** How a replay treats one `ctx.once` — see {@link AgentContext.once}. */
export interface OnceOptions {
  /**
   * `'serve'` (default) — hand back the recording; `'rerun'` — a live replay calls `fn` again (a
   * pure model call); `'inner'` — every replay calls `fn` again and serves what is recorded INSIDE
   * it. `'inner'` is for a `once` that only memoises other recorded calls — `ctx.map`'s items.
   */
  replay?: 'serve' | 'rerun' | 'inner'
  /**
   * What makes THIS call different from another with the same label — the query, the item id.
   * The recorded key becomes `label#<hash of inputs>`, so `for (q of queries) ctx.once('search',
   * fn, { inputs: q })` is one record per query rather than the first query's result three times.
   * jsonb-shaped; must be the same value on every attempt.
   */
  inputs?: unknown
}

/** What `run()` receives. Never carries a client-supplied tenant id. */
export interface AgentContext<Input = unknown> {
  db: Database
  cfg: AppConfig
  env: AgentRunEnv
  /**
   * The run's capabilities an agent reaches: its hosted models (`platform.ai`, what the kit services
   * it calls resolve through), and the store and queue its plugin context answers `storage()` and
   * `emit` with (`agentCtx`).
   */
  platform: Pick<Platform, 'ai' | 'storage' | 'jobs'>
  /** The app's units (`kit.units`): whose subscribers hear what the agent emits (`agentCtx`). */
  units: readonly CoreUnit[]
  /** The app's contracts (`kit.contracts`), beside `units`: what the kit services it calls read. */
  contracts: KitContracts
  logger: Logger
  tracer: Tracer
  tenantId: string
  runId: string
  /** Who asked (attached to usage and the trace); null for a system-triggered run. */
  userId: string | null
  /**
   * Who the run acts as: the requester while they still hold access, else its unit's system actor
   * (on their behalf, when there was one). Optional only so a hand-built context (a test's) still
   * compiles; the runtime always sets it.
   */
  actor?: Actor
  /**
   * The record the run is about (`{ type, id }`), set when it was started; null for none. A child
   * run has its parent's. The kit nudges it on each state change of the run.
   */
  subject: RunSubject | null
  /** The person the run acts as on integrations (`AgentEventTrigger.actAs`); null for none. */
  actAs?: { readonly userId: string; readonly triggerKey: string } | null
  /** Validated against `meta.inputSchema` at enqueue AND before `run()`. */
  input: Input
  /** Append a durable progress event (+ realtime nudge). Never throws. */
  emit(event: AgentEvent): Promise<void>
  /**
   * Tell this organisation's open screens that one of THIS unit's entities changed —
   * `entity.changed { entity, id }`, sent at once (the step awaits it before it ends). `entity` is
   * in the agent's unit's namespace (`<unit id>:<name>`, the query-key root of the screens to
   * refresh); another is a bug, and throws. A nudge carries no data: the screens re-query.
   */
  nudge(entity: string, id?: string): void
  /** Throws `AgentCancelledError` when the run was asked to stop — call between model turns. */
  checkCancelled(): Promise<void>
  /**
   * Aborts the moment a cancel is requested (polled every few seconds while the attempt runs).
   * Every call through `ctx.chat.client` already carries it; pass it to `runToolLoop` as `signal`
   * and to your own `fetch`es, so a cancel reaches work in flight instead of waiting for it.
   */
  signal: AbortSignal
  /**
   * The resolved (traced) client for `meta.promptKey` and the model/max_tokens to pass it. With no
   * chat provider for the tenant, reading `model` or `client.provider` or calling the client throws
   * `AiNotConfiguredError`; an agent that never touches them runs anyway.
   */
  chat: { client: ChatClient; model: string; maxOutputTokens: number }
  /**
   * The built-in tools, tenant-scoped to this run (`tools/`: `search_knowledge` over
   * everything indexed in the knowledge base, `get_document` to read one in full or by window).
   * Hand them to `runToolLoop` alongside the agent's own tools; a forced single-tool agent may
   * ignore them.
   */
  tools: Tool[]
  /**
   * The tool loop's resume point for THIS run. Pass `load()`'s result to `runToolLoop` as `resume`
   * and `save` as `onCheckpoint`, and a retried `execute` step continues the conversation instead of
   * replaying every turn from the seed. `load()` returns null when there is nothing to resume — a
   * first attempt, or a stored value that no longer parses (which starts fresh, never fails).
   */
  checkpoint: {
    load(): Promise<ToolLoopCheckpoint | null>
    save(checkpoint: ToolLoopCheckpoint): Promise<void>
  }
  /**
   * The tool loop's journal (`agent_run_turns`) — hand it to `runToolLoop` as `journal`. Every
   * model turn and tool result is recorded as it settles, so a retried attempt is never billed for
   * a turn it already took and never re-runs a tool that already finished, even part-way through a
   * turn; a `Tool.sideEffects` call that may have run settles as an unknown outcome instead. It is
   * also what a strict `agent:replay` answers a tool-loop agent from. Scoped like every keyed
   * primitive, so a loop inside `ctx.map` has a journal of its own.
   */
  journal: ToolLoopJournal
  /**
   * The run's judgement of a tool loop — hand it to `runToolLoop` as `admission`, which REQUIRES
   * it. Before the loop's first turn it computes the tools' autonomy tier and the trifecta and
   * refuses a set above the agent's `maxAutonomy` (or the organisation's limit) or one holding
   * organisation content beside unanswered egress; every tool the loop runs is recorded in the
   * audit record and, under a limit, asks a person first. A loop with no journal is judged too.
   */
  admission: ToolLoopAdmission
  /**
   * Run `fn` at most once per `key` across every attempt of this run, replaying its recorded result
   * afterwards. **Anything with a side effect the run must not repeat goes through here** — an
   * ingest, a ledger write, an outbound call — because an `execute` retry re-enters `run()` from the
   * top. `key` is yours and must be stable across attempts; **the same key twice in one attempt
   * throws `EffectKeyConflictError`** — a call that repeats with different arguments passes them
   * as `options.inputs`, which become part of the key. The result is stored as jsonb: return ids
   * and scalars, not rows. At-least-once with a recorded result, not exactly-once.
   *
   * `options.replay` matters only to a REPLAY of the run (`agent:replay`), never to the run
   * itself: `'rerun'` marks `fn` as a pure model call a live replay may make again — so a changed
   * prompt shows up as a changed answer — where the default `'serve'` hands back the recording,
   * because `fn` may have a side effect.
   */
  once<T>(key: string, fn: () => Promise<T>, options?: OnceOptions): Promise<T>
  /**
   * Record what this run has durably done, past its point of no return — the record it saved, the
   * booking it made — so a run that fails or is cancelled later still says what was kept. Call it
   * after the {@link AgentContext.once} that made the change, with ids and scalars. One value per
   * run, on its row (`agent_runs.committed`): each call replaces it, so a retried attempt that
   * records it again keeps one. A page reads it as `run.committed`; null when never called.
   */
  committed(value: unknown): Promise<void>
  /**
   * Start another agent as a CHILD run — its own instance and attempts, `parent_run_id` = this
   * run — and resolve with its output. While it runs, this run parks (it costs nothing) and is
   * woken when the child settles. `key` is yours and must be stable across attempts, like every
   * key: it is what a retried or resumed run uses to find the same child. A child that failed or
   * was cancelled throws `ChildRunFailedError` (catch it to carry on). Its budget is what this run
   * could still spend; a cancel of this run cancels it. For a short sub-task, call inline instead.
   */
  spawn<Output = unknown>(key: string, agentKey: AgentKey, input: unknown): Promise<Output>
  /**
   * Ask a person, and suspend the run until they answer.
   *
   * Three things are true of every call and each one has bitten somebody:
   *
   * 1. **`key` is yours and must be stable across attempts.** A resumed `execute` re-enters
   *    `run()` from the top and reaches this line again; `UNIQUE (run_id, key)` is what makes the
   *    second call find the answer instead of asking again, forever.
   * 2. **Everything after this call is on the far side of a Worker deploy.** The run may resume
   *    days later, in a different isolate, on different code. Anything with a side effect goes
   *    behind {@link AgentContext.once}, exactly as it would after any retry.
   * 3. **Rejection differs by kind.** An `approval` that is declined throws
   *    `InterruptDeclinedError` and settles the run `cancelled`; `choice` / `input` / `form`
   *    resolve normally with `{ status: 'cancelled' }`, because declining to answer is an answer.
   *
   * The first call raises `InterruptRequested`, which the runtime turns into a row and a parked
   * run — so it does not return on that attempt at all.
   */
  interrupt(ask: AgentInterruptAsk): Promise<AgentInterruptAnswer>
  /**
   * Notes a person has sent to this run and that this run has not seen yet — delivered **exactly
   * once** across every attempt (`agent_run_effects`, keyed by the note's event id), so a step
   * retry never replays them. Feed them to the model through `runToolLoop`'s `beforeTurn`, which
   * folds them in with `appendUserText` rather than opening a second consecutive user turn.
   */
  steering(): Promise<AgentSteeringNote[]>
  /**
   * Record something the run PRODUCED that a person opens — a draft, a table, the document it
   * wrote. `key` is the UPSERT key, so a redrafted artifact replaces itself instead of piling up.
   * Safe to call again on a retry for that reason; it also writes a thin `artifact` event so the
   * timeline says where it appeared.
   */
  artifact(input: AgentArtifactInput): Promise<AgentArtifact>
  /**
   * Answers to this run's gated TOOL calls, keyed by `toolCallId` — hand it to `runToolLoop` as
   * `approvals`. **Built by the runtime; an agent never queries for it and never assembles it**,
   * which is what keeps one set of approval rules in one place.
   */
  approvals: ReadonlyMap<string, ToolApproval>
  /**
   * Ask typed questions about a state and get probabilities back — `ctx.decide(key, { state,
   * questions })`, or the shapes `ctx.decide.sift(key, …)` (the same yes/no of every item, one
   * decision) and `ctx.decide.pick(key, …)` (one item, or none). Answered by the tenant's decisions
   * engine — TypeSafe's Jev when configured, else Clef, else the chat model (`llm_self_report`, uncalibrated)
   * — and recorded in `agent_run_decisions`.
   *
   * **`key` is yours and must be stable across attempts**, exactly like `once` and `interrupt`: a
   * re-entered `run()` gets the RECORDED answer back, so the run takes the branch it took before.
   * Re-using a key with different questions throws. The rule the API is shaped around: a question
   * decides what a thing IS; your code decides what follows — the threshold is a number here.
   */
  decide: AgentDecide
  /**
   * `resolvePrompt(meta.promptKey, vars)` with `appName`/`tenantName` pre-filled. `promptKey`
   * names ANOTHER registry entry — for an agent that hands a case to a second agent's body (the
   * `triage-research` escalation runs `research-topic` on its own prompt).
   */
  prompt(vars?: Record<string, string | undefined>, promptKey?: RegistryPromptKey): Promise<string>
  /** Shortcut for a `step` event: `step('summarize', 'Summarising', 'running')`. */
  step(
    key: string,
    label: string,
    status: 'running' | 'done' | 'error',
    detail?: string
  ): Promise<void>
  /**
   * This context with every keyed primitive — `once`, `decide`, `interrupt`, `artifact`, `step` —
   * namespaced under `prefix`, so the same code can run for many items without their keys
   * colliding. Scopes nest. A scope has no checkpoint (a tool loop inside one restarts on a retry).
   */
  scope(prefix: string): AgentContext<Input>
  /**
   * Run `fn` over `items`, a few at a time (`fanout.ts`): each item is a `once` keyed
   * `key[index]` (or `key[keyOf(item)]`) and gets its own `scope`, so a retried step replays the
   * items that finished and runs only the rest. Concurrency is `min(options.concurrency ?? 4, 6)`.
   * The first error stops scheduling; asks from several items become ONE park. `fn`'s result is
   * stored as jsonb — return ids and scalars. Freeze the item list (`once`) before mapping it.
   */
  map<T, R>(
    key: string,
    items: readonly T[],
    fn: (item: T, ctx: AgentContext<Input>) => Promise<R>,
    options?: MapOptions<T>
  ): Promise<R[]>
  /**
   * Ledger a model call that did NOT go through `ctx.chat.client` or `ctx.decide` — a client of
   * the agent's own. One `ai_usage` row carrying this run's id, counted toward its budget.
   * Calls through `ctx.chat.client` and `ctx.decide` are metered already: never record those.
   */
  recordUsage(call: MeteredCall): Promise<void>
}

/**
 * What the kit's services read of an agent without running it: its meta and the events that start
 * it. Platform-neutral — it names no binding — so a service that only lists, checks or enqueues
 * agents never reaches the run's context. An {@link AgentDefinition} adds `run`.
 */
interface AgentEntry<Input = unknown, Output = unknown> {
  meta: AgentMeta<Input, Output>
  /**
   * Plugin events that START this agent on their own — `eventTrigger(event, { where?, input })`
   * from `@rocketflare/kit-sdk/agent-runs`. Each matching event is one run through `enqueueRun` (input validated, the
   * exclusive slot, the active-run cap, the daily budget), idempotent per (event, agent), with no
   * requester (`requestedByUserId` NULL, so the knowledge tools read tenant-visible documents only)
   * and `triggerEvent` naming the event on the run and its activity row.
   */
  triggers?: readonly AgentEventTrigger<EventName, Input>[]
  /**
   * Plugin events this agent OPTS IN to being started by when a subject names it — an editor
   * pointing a form block at it. Never started by the event alone: the subject's own handler calls
   * `EventCtx.startBoundAgent(key)`, which re-checks this list. `GET /api/agents/bindable?event=`
   * is the picker's source.
   */
  bindable?: readonly AgentEventBinding<EventName, Input>[]
}

export interface AgentDefinition<Input = unknown, Output = unknown>
  extends AgentEntry<Input, Output> {
  run(ctx: AgentContext<Input>): Promise<Output>
}

// biome-ignore lint/suspicious/noExplicitAny: the catalog mixes agent input/output types.
export type AnyAgentEntry = AgentEntry<any, any>

// biome-ignore lint/suspicious/noExplicitAny: the catalog mixes agent input/output types.
export type AnyAgentDefinition = AgentDefinition<any, any>

/**
 * The app's agents as the kit reads them — handed in by the caller (`registry.ts` exports the
 * app's as `agentDirectory`), so no kit module imports the app's list. Built by
 * {@link createAgentDirectory}; a test builds its own over a few hand-written definitions.
 *
 * `Def` is what `get` answers: an {@link AgentEntry} for the services that list, check and enqueue
 * (the default), the full {@link AgentDefinition} for the runtime that calls `run`. The app's
 * directory is the latter, and so serves both.
 */
export interface AgentDirectory<Def extends AnyAgentEntry = AnyAgentEntry> {
  /** Every installed agent key, in the registry's order (core first, then each unit's). */
  keys(): readonly string[]
  /** The agent's definition; `undefined` for a key no installed unit declares. */
  get(agentKey: string): Def | undefined
  /** The unit that owns an agent: a plugin's or domain's id, else `core`. */
  unitOf(agentKey: string): string
}

/**
 * A directory over a table of definitions, read LIVE (a test that swaps an entry is seen) and only
 * through `Object.hasOwn`, so `toString` is not an agent. `unitOf` defaults to `core` for every key.
 */
export function createAgentDirectory<Def extends AnyAgentEntry>(
  agents: Readonly<Record<string, Def>>,
  unitOf: (agentKey: string) => string = () => CORE_UNIT_ID
): AgentDirectory<Def> {
  return {
    keys: () => Object.keys(agents),
    get: key => (Object.hasOwn(agents, key) ? agents[key] : undefined),
    unitOf,
  }
}

/** Is `key` an installed agent — narrowing it to `AgentKey`. */
export function isInstalledAgent(agents: AgentDirectory, key: string): key is AgentKey {
  return agents.get(key) !== undefined
}

/**
 * The definition of an agent a caller already knows is installed (a run's row, a validated
 * request). A key no unit declares is a bug upstream, so it throws rather than answering `undefined`.
 */
export function agentOf<Def extends AnyAgentEntry>(agents: AgentDirectory<Def>, key: string): Def {
  const agent = agents.get(key)
  if (!agent) throw new Error(`Unknown agent: ${key}`)
  return agent
}

/** Every installed definition, in {@link AgentDirectory.keys} order. */
export function agentDefinitions<Def extends AnyAgentEntry>(agents: AgentDirectory<Def>): Def[] {
  return agents.keys().flatMap(key => agents.get(key) ?? [])
}
