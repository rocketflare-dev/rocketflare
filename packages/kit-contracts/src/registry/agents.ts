/**
 * Agent runtime contracts, the generic half: the agent roster, the run lifecycle, the `agent_runs`
 * row the API returns, the request/list/event shapes. The server's registry
 * (`apps/web/src/api/services/agents/registry.ts`) attaches a `run()` to each `AgentMeta`; the UI
 * only ever needs what is here. "DB is the truth": progress is durable in `agent_run_events`, the
 * WebSocket carries an `entity.changed { entity: 'agent-run', id }` nudge.
 *
 * The kit owns NO agent key: the agents it ships are examples an app keeps, changes or deletes, so
 * their keys are the app's and arrive like any unit's (`packages/shared/src/ai/example-agents.ts`).
 * The closed set may therefore be EMPTY — compiled alone it is `never` — and `agentKeySchema` is a
 * refined string rather than a `z.enum`, which needs a non-empty tuple.
 *
 * Two kinds of export. Everything that does not mention an agent key is a plain module export
 * below. Everything that EMBEDS the closed key set — the roster, the run row and every schema
 * built on it, the requests that name an agent, the stats, the run timeline — is built by
 * `buildAgentContracts(units)`, which an app calls with its unit tuple
 * (`packages/shared/src/ai/agents.ts` is that call). `agentKeyBaseSchema` carries a key without
 * checking it (a row, a log line).
 *
 * Nothing derives JSON Schema from `agentKeySchema` (a tool's input schema never embeds it, and
 * `agentInfoSchema.inputJsonSchema` is the AGENT's input), so the enum's `enum: […]` listing was
 * never shown to a model or an MCP client. The UI's agent filter and the CLI list `AGENT_KEYS`.
 */
import { z } from 'zod'
import { agentArtifactEventDataSchema, agentArtifactSchema } from '../ai/artifacts'
import type { ModelCallOptions } from '../ai/config'
import { type MaxAutonomy, maxAutonomySchema } from '../ai/governance'
import { agentDecisionEventDataSchema, agentRunDecisionSchema } from '../ai/internal/decisions'
import {
  agentApproversSchema,
  agentInterruptEventDataSchema,
  agentInterruptResolvedEventDataSchema,
  agentRunInterruptSchema,
  jsonSchemaSchema,
  steeringNoteDataSchema,
} from '../ai/interrupts'
import { promptKeySchema } from '../ai/prompts'
import { rowVisibilitySchema } from '../org/domain-grants'
import { paginationQuerySchema } from '../pagination'
import { agentTimelineEntrySchema, agentTimelineSpendSchema as spendSchema } from './agent-timeline'
import type { FeatureName } from './features'
import { UNIT_ENTITY_MAX, UNIT_ENTITY_RE } from './realtime'
import type { RegisteredUnits } from './registry'
import type { ContractUnit, DeclaredBy } from './units'

/** The agent keys the given units declare, in unit order; `never` when they declare none. */
export type DeclaredAgentKeyFrom<U extends readonly ContractUnit[]> = NonNullable<
  DeclaredBy<U[number], 'agentKeys'>
>[number]

/**
 * The agent keys the given units declare. With nothing registered (`U` is the empty tuple: a kit
 * package compiled alone) that is `never`. An app whose units declare no agent at all (every
 * example agent removed, none of its own yet) gets `string` instead: there is no key to narrow
 * to, and `never` would leave the app's own agent code (its registry, its test fixtures)
 * untypeable. Nothing is accepted at runtime either way: `agentKeySchema` refuses every key.
 */
export type AgentKeyFrom<U extends readonly ContractUnit[]> = U extends readonly []
  ? never
  : [DeclaredAgentKeyFrom<U>] extends [never]
    ? string
    : DeclaredAgentKeyFrom<U>

/** An agent key carried without checking it against an app's agents (a row, a log line). */
export const agentKeyBaseSchema = z.string().min(1)

/**
 * Per-agent metadata the server registry and the UI share. `inputSchema` validates the request
 * body at the route (BEFORE any row exists); `outputSchema` validates what the run persists.
 * `exclusive` = at most one ACTIVE run per (tenant, agent), where active is
 * {@link ACTIVE_RUN_STATUSES} — `queued`, `running` **and `awaiting_input`**, so a run parked on a
 * question still holds the slot. Enforced by a partial unique index on `agent_runs` whose predicate
 * is rendered from that same list, never by memory. `exclusive: false` opts out — the run row
 * holds no slot (`agent_runs.concurrency_key` NULL) and sits outside the index, so any number may
 * be active at once (one person's conversation with an agent, where two people at once is normal).
 * A server caller narrows either kind to one active run per key with
 * `enqueueRun({ concurrencyKey })`. `approvers` is who may answer this agent's
 * interrupts: `'requester'` (the default — whoever can see the run) or `'admin'`.
 */
export interface AgentMeta<Input = unknown, Output = unknown> {
  /** The agent's key, unique among the app's agents: `<unit id>.<name>` by convention. */
  key: AgentKey
  /** The name a person sees in the agent list and on a run. */
  title: string
  /** One line saying what the agent does, shown under its title. */
  description: string
  /**
   * Validates a run's input at the route and again before `run()`. Output type `Input` — the raw
   * (`unknown`) side may carry defaults/coercions.
   */
  inputSchema: z.ZodType<Input, unknown>
  /** Validates what `run()` returns before the run persists it as its output. */
  outputSchema: z.ZodType<Output, unknown>
  /** Registry prompt (and `agent_models` assignment key) the agent runs with. */
  promptKey: z.infer<typeof promptKeySchema>
  /**
   * True: at most one active run (queued, running or awaiting input) per organisation. False: any
   * number at once.
   */
  exclusive: boolean
  /**
   * Who may answer this agent's interrupts. `'requester'` (the default) is "whoever
   * may cancel this run may answer it" — the SAME rule `visible()` already implements, so there is
   * one mental model rather than two. `'admin'` is the opt-in for agents that touch money,
   * customers or deletion. It is not a new CASL subject: an app wanting approvals on its own axis
   * adds its own subject.
   */
  approvers?: z.infer<typeof agentApproversSchema>
  /**
   * Where a question of a run with this input is answered, when that is not the run page: the screen
   * that shows it, as a path in this app (`/…`). The notification that a run waits, and its reminder,
   * open it. Absent, null, or anything but such a path: the run page.
   */
  askLink?: { bivarianceHack(input: Input): string | null }['bivarianceHack']
  /**
   * A feature flag this agent ships behind (a rollout switch, `CONCEPTS §15`): where the flag is
   * off for the organisation, the agent is not listed (`GET /api/agents`, the bindable picker) and
   * a person's start (`POST /api/agents/runs`, `/runs/batch`, `RequestCtx.startAgentRun`) is a 404
   * `feature_disabled`. Read from the session's `features`, never the ability. Not the unit's
   * on/off for the organisation (the kill switch): that is the unit's door, and applies anyway.
   */
  feature?: FeatureName
  /**
   * `'unit'` means only its unit's code starts this agent (`RequestCtx.startAgentRun` from its own unit
   * or one that `dependsOn` it, a job's or a trigger's start), as a domain's page starts its own
   * agents. The kit's generic doors leave it out for everyone but a run admin of its unit (owner,
   * admin, support, a member granted the unit's admin): `GET /api/agents` does not list it and
   * `POST /api/agents/runs` / `/runs/batch` answer 403 `agent_unit_only`, whatever the person's
   * `create AgentRun` cell allows. It is never bindable: a `bindable` entry on it is refused by the
   * app's checks, and `startBoundAgent` answers 403 `agent_not_bindable` for it. Absent: any door
   * that person may use starts it.
   */
  startedBy?: 'unit'
  /**
   * What ONE run of this agent may spend (`maxTokens` / `maxCostUsd`), overriding
   * `AGENT_RUN_MAX_TOKENS` / `AGENT_RUN_MAX_COST_USD`, and what all its runs may spend per day or
   * hold at once (`dailyCostUsd` / `maxActiveRuns`). Checked before every model call and decision the run makes; a run
   * over it fails with event code `agent_budget_exceeded`. Tokens include prompt-cache reads and
   * writes. Decision engines with no price (TypeSafe) count toward `maxTokens` only; a chat model
   * with no known price is refused while a cost cap applies.
   */
  budget?: AgentBudget
  /**
   * How far ONE run's tool loop may go, and what happens when it runs out. Enforced by
   * `runToolLoop` when the agent passes it (`policy: meta.policy`); `AGENT_MAX_TURNS` stays the
   * ceiling a policy cannot raise. Absent, a loop behaves exactly as before: it stops at the turn
   * cap and hands back no answer.
   */
  policy?: AgentPolicy
  /**
   * The agent's version, `1` when absent. **Bump it when a change would move what a run in
   * flight already recorded**: its `once` / `decide` / `interrupt` / `spawn` keys or their order,
   * or what a decision is asked about. A prompt edit or a new tool does not need one — model turns are
   * recorded by what was asked (`request_hash`), not by where. Every run records the version it
   * runs under (`agent_runs.agent_version`); a run that resumes under another meets
   * {@link AgentMeta.onVersionChange}, and the gate's recorded-run replay fails a key-order change
   * that did not bump it.
   */
  version?: number
  /**
   * True keys `ctx.once` calls by their order, not their data. A repeated `ctx.once` label is the
   * next occurrence (`label@2`) rather than a conflict. Only sound when a run never meets another version of the code, so a
   * pinned agent's `onVersionChange` is always `fail`.
   */
  pinned?: boolean
  /**
   * What a run does when it resumes (a retry, or an answered ask) under a different
   * {@link AgentMeta.version} than the one it recorded. `continue` (the default): carry on —
   * sound because keys come from recorded data. `fail`: settle it `failed`, code
   * `agent_version_changed` (forced for `pinned`). `rerun`: cancel it and start a new run of the
   * same input under today's version (the new run's id is on the old run's `status` event).
   */
  onVersionChange?: AgentVersionChangePolicy
  /** Human-in-the-loop timing for this agent's asks. */
  hitl?: AgentHitl
  /**
   * The highest autonomy tier this agent's tool loops may compute to — a guard against a later
   * tool change raising it unnoticed. The tier itself is never declared: it is computed from the
   * tools a loop is handed (`suggest` all read-only, `approve` every write or egress tool asks a
   * person, `act` otherwise). A loop whose tools compute above it is refused before its first
   * turn (event code `agent_autonomy_exceeded`); the gate warns when the tools the agent is
   * offered already do. Absent = no ceiling.
   */
  maxAutonomy?: MaxAutonomy
  /**
   * Model options for every model call of every run of this agent: `ctx.chat.client`, the tool
   * loop and `ctx.decide` (`ModelCallOptions`, `@rocketflare/kit-contracts/ai/config`). A call's
   * own options sit on top, and can only tighten these: `privacy: 'strict'` here makes every call
   * strict and the run's journal (`agent_run_turns`) is deleted when it settles; `requireConfigured`
   * here holds for every call. A call's `temperature` wins over this one. Absent, every call is as
   * it always was.
   */
  modelCall?: ModelCallOptions
}

export const AGENT_VERSION_CHANGE_POLICIES = ['continue', 'fail', 'rerun'] as const
export type AgentVersionChangePolicy = (typeof AGENT_VERSION_CHANGE_POLICIES)[number]

/**
 * `remindAfter` (a Workflows duration, `'1 day'`): the assignees of an ask still pending after it
 * are reminded ONCE, by the sweeper. `onTimeout` is what an ask that expired means: `expire` (the
 * default) cancels the run; `reject` answers it as a rejection and the run carries on — an
 * approval gate with `onReject: 'tell_model'` then tells the model, any other ask cancels. Never
 * approve-by-default: silence is not consent.
 */
export interface AgentHitl {
  /**
   * How long an ask stays open (a Workflows duration), capped at `AGENT_INTERRUPT_TIMEOUT` —
   * the Workflow's own wait. Set it at least an hour SHORTER than that for `onTimeout: 'reject'`:
   * the sweeper (hourly, so up to an hour late) applies it, and at the cap the Workflow's wait
   * ends first and cancels.
   */
  timeout?: string
  remindAfter?: string
  onTimeout?: 'expire' | 'reject'
}

/**
 * An agent's caps. `maxTokens` / `maxCostUsd` are PER RUN — either may be absent and the
 * deployment's default applies. `dailyCostUsd` / `maxActiveRuns` are per tenant across all of this
 * agent's runs (unset = no agent-level cap); a tenant admin may lower them, never raise them
 * (`@rocketflare/kit-contracts/budgets`).
 */
export interface AgentBudget {
  maxTokens?: number
  maxCostUsd?: number
  /** What this agent's runs may spend per UTC day, in USD, per tenant. */
  dailyCostUsd?: number
  /** This agent's runs queued, running or waiting at once, per tenant. */
  maxActiveRuns?: number
}

export const AGENT_EXHAUSTION_MODES = ['final-answer', 'fail'] as const
export type AgentExhaustionMode = (typeof AGENT_EXHAUSTION_MODES)[number]

/**
 * A tool loop's limits, every one counted across ALL attempts of the run — the turns and
 * the active time ride the checkpoint, the tool calls and the failures are read back out of the
 * transcript — so a retried step never gets a fresh allowance. Time spent parked on a person is
 * not active time.
 *
 * `onExhaustion` decides what running out means. `'final-answer'` (the default) makes ONE forced
 * call to the loop's terminal tool over the transcript so far — the salvage `research-topic` used
 * to carry by hand — and fails the run when that call fails. `'fail'` fails the run straight away.
 */
export const agentPolicySchema = z.object({
  /** Model turns. Clamped to `AGENT_MAX_TURNS`. */
  maxTurns: z.number().int().positive().optional(),
  /** Tool calls executed (the terminal tool's call is the answer, not one of these). */
  maxToolCalls: z.number().int().positive().optional(),
  /** Maximum number of tool calls to execute concurrently in one turn. Defaults to 4. */
  maxConcurrentToolCalls: z.number().int().positive().optional(),
  /** Seconds of active loop time. */
  maxDurationSeconds: z.number().positive().optional(),
  /** Consecutive tool calls that came back as errors. A success resets the count. */
  repeatedFailureLimit: z.number().int().positive().optional(),
  onExhaustion: z.enum(AGENT_EXHAUSTION_MODES).optional(),
})
export type AgentPolicy = z.infer<typeof agentPolicySchema>

// ---- Run lifecycle -------------------------------------------------------------------------------

/**
 * `queued` = row exists, Workflow instance created, not yet claimed; `running` = claimed by the
 * execute step; `awaiting_input` = parked on a human decision, which is a real
 * lifecycle state and not a terminal one. Terminal: `succeeded` / `failed` / `cancelled` (a
 * status, never a message — a cancel must not be a `failed` row with prose).
 *
 * Appended LAST because it is a `z.enum` mirrored by a text column.
 */
export const agentRunStatusSchema = z.enum([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'awaiting_input',
])
export type AgentRunStatus = z.infer<typeof agentRunStatusSchema>

/**
 * Statuses that still owe an answer — the exclusive partial unique index, `findActiveRun`,
 * `settle()`, `saveCheckpoint` and {@link isRunActive} all read THIS list. A parked run is still
 * *the* active run for `(tenant, agentKey)`: leave it out and a second enqueue slips past the
 * exclusive guarantee while the first waits on a human.
 */
export const ACTIVE_RUN_STATUSES = ['queued', 'running', 'awaiting_input'] as const

/**
 * Statuses the `claim` step may take over — **narrower than {@link ACTIVE_RUN_STATUSES} on
 * purpose**. A parked row is not claimable: the resolve route flips it back to `running` as part
 * of its compare-and-set BEFORE nudging the instance, so by the time any claim runs the row is
 * `running` again. **The answer is the transition.** Widen this and a restarted instance claims a
 * row nobody has answered.
 */
export const CLAIMABLE_RUN_STATUSES = ['queued', 'running'] as const

/** Whether a run still owes an answer — the ONE predicate for "this agent is busy". */
export const isRunActive = (status: AgentRunStatus): boolean =>
  (ACTIVE_RUN_STATUSES as readonly string[]).includes(status)

/**
 * Who asked for a run, by name — what the runs list shows instead of a user id. Null for a run
 * nobody asked for (an event, a job) and for a requester whose account has since gone.
 */
export const agentRunRequesterSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
})
export type AgentRunRequester = z.infer<typeof agentRunRequesterSchema>

// ---- The run's subject -----------------------------------------------------------------------

/** The longest subject id accepted: an app keys its records as it likes (a uuid, a slug, a path). */
export const RUN_SUBJECT_ID_MAX = 200

/** The longest `concurrencyKey` a caller may send: room for a subject type, `:` and its id. */
const RUN_CONCURRENCY_KEY_MAX = 300

/**
 * A subject's `type`: a unit's entity name, `<unit id>:<name>` (`example-sales:leads`) — the rule a
 * unit's query-key roots and `entity.changed` nudges share (`./realtime.ts`). Name it after the
 * query-key root of the record's screens and every nudge the run sends refreshes them.
 */
export const runSubjectTypeSchema = z
  .string()
  .max(UNIT_ENTITY_MAX)
  .regex(UNIT_ENTITY_RE, 'A subject type is <unit id>:<name>, lower-case')

/** A subject's `id`: opaque, the app's own key for the record. */
export const runSubjectIdSchema = z.string().trim().min(1).max(RUN_SUBJECT_ID_MAX)

/**
 * The record a run is ABOUT: a label, stored and indexed on the run, listed by
 * (`GET /api/agents/runs?subjectType=&subjectId=`) and nudged on each state change of the run, to the
 * people who may see the run. It grants nothing: the run's own visibility rule still decides who
 * sees it, and listing by a subject goes through that rule.
 */
export const runSubjectSchema = z.object({ type: runSubjectTypeSchema, id: runSubjectIdSchema })
export type RunSubject = z.infer<typeof runSubjectSchema>

/**
 * `type:id` (the CLI's `--subject`) → a subject, or `null`. The type is the first two
 * colon-separated parts (a type holds exactly one colon), the id everything after the second colon.
 */
export function parseRunSubject(value: string): RunSubject | null {
  const first = value.indexOf(':')
  const second = first < 0 ? -1 : value.indexOf(':', first + 1)
  if (second < 0) return null
  const parsed = runSubjectSchema.safeParse({
    type: value.slice(0, second),
    id: value.slice(second + 1),
  })
  return parsed.success ? parsed.data : null
}

// ---- The kit's own events ----------------------------------------------------------------------

/**
 * Emitted by the kit, once, when a run settles (`succeeded`, `failed` or `cancelled`). A unit
 * subscribes as to any event: an `eventHandlers` entry, or an agent's `triggers` — which is how
 * "run B after run A succeeds" is declared with no code. Only the kit emits a `kit.` event.
 */
export const KIT_RUN_SETTLED_EVENT = 'kit.agent-run.settled'

/**
 * How many settled-event follow-ups may chain before the kit stops starting more: a run started
 * by a trigger on another run's settle is one deeper than it, a child as deep as its parent.
 */
export const RUN_FOLLOW_UP_MAX_DEPTH = 8

/**
 * What a run's settle carries. Identifiers only — never the run's input, output or error, which
 * stay behind the run's own visibility rule: a subscriber in the run's unit reads the run by id.
 */
export const runSettledPayloadSchema = z.object({
  runId: z.string().uuid(),
  agentKey: z.string().min(1),
  /** The unit that owns the agent (`core`, a plugin's or a domain's id). */
  domain: z.string().min(1),
  status: z.enum(['succeeded', 'failed', 'cancelled']),
  /** Who asked; null for a run nobody asked for. A follow-up trigger starts as this person. */
  requestedByUserId: z.string().uuid().nullable(),
  subject: runSubjectSchema.nullable(),
  parentRunId: z.string().uuid().nullable(),
  /** The event that started the run, when one did. */
  trigger: z.object({ event: z.string(), eventId: z.string().uuid() }).nullable(),
  /** Follow-ups between this run and the first run of its chain (0 for a run nobody chained). */
  depth: z.number().int().nonnegative(),
})
export type RunSettledPayload = z.infer<typeof runSettledPayloadSchema>

/**
 * Emitted by the kit, after the commit, when a person joins or leaves an organisation. Today only
 * for an external user (`AddedRole.external`); staff will follow, so read `external`. Identifiers
 * only, as above. The same acts are the activity log's `member.joined` and `member.removed`.
 */
export const KIT_MEMBER_JOINED_EVENT = 'kit.member.joined'
export const KIT_MEMBER_LEFT_EVENT = 'kit.member.left'

const memberEventFields = {
  userId: z.string().uuid(),
  /** The role they joined with, or held when they left. */
  role: z.string().min(1),
  external: z.boolean(),
}
export const memberJoinedPayloadSchema = z.object({
  ...memberEventFields,
  via: z.enum(['registration', 'invitation']),
  /** The plugin that offers the role and asked for them. */
  pluginId: z.string().min(1),
  /** What `identityFor(c, id).invite` answered; null for a registration. */
  invitationId: z.string().uuid().nullable(),
})
export type MemberJoinedPayload = z.infer<typeof memberJoinedPayloadSchema>

export const memberLeftPayloadSchema = z.object({
  ...memberEventFields,
  /** `left`: they ended it themselves. */
  how: z.enum(['removed', 'left']),
})
export type MemberLeftPayload = z.infer<typeof memberLeftPayloadSchema>

/**
 * Emitted by the kit, after the commit and best effort, for every notification put in a person's
 * inbox: one event per person. Identifiers only, as above: a subscriber reads what the notification
 * says by its id, for the person it is for. Delivered to `eventHandlers` alone, never to an agent's
 * `triggers`: a run may ask a person something, which is a notification. A handler that itself
 * notifies hears its own, so it filters on `type`.
 */
export const KIT_NOTIFICATION_CREATED_EVENT = 'kit.notification.created'

export const notificationCreatedPayloadSchema = z.object({
  notificationId: z.string().uuid(),
  /** Whose inbox it is in. */
  userId: z.string().uuid(),
  /** The notification's type (`agent_run_awaiting_input`), what a subscriber filters on. */
  type: z.string().min(1),
})
export type NotificationCreatedPayload = z.infer<typeof notificationCreatedPayloadSchema>

/** Every event the kit emits, name → payload schema: the `kit.` namespace's whole content. */
export const KIT_EVENTS = {
  [KIT_RUN_SETTLED_EVENT]: runSettledPayloadSchema,
  [KIT_MEMBER_JOINED_EVENT]: memberJoinedPayloadSchema,
  [KIT_MEMBER_LEFT_EVENT]: memberLeftPayloadSchema,
  [KIT_NOTIFICATION_CREATED_EVENT]: notificationCreatedPayloadSchema,
} as const

// ---- Bindable agents -------------------------------------------------------------------------

/**
 * `GET /api/agents/bindable?event=` — the agents that opt in (`bindable`) to being started by one
 * plugin event when a subject names them: the list behind a no-code "On submit, start" picker.
 */
export const bindableAgentListQuerySchema = z.object({
  event: z.string().min(1).max(200),
})
export type BindableAgentListQuery = z.infer<typeof bindableAgentListQuerySchema>

// ---- Batch enqueue -------------------------------------------------------------------------

/** Most inputs one `POST /api/agents/runs/batch` takes — the Workflows `createBatch` ceiling. */
export const AGENT_RUN_BATCH_MAX = 100

// ---- Events ---------------------------------------------------------------------------------------

export const AGENT_RUN_EVENT_TYPES = [
  'step',
  'tool.start',
  'tool.end',
  'text',
  'status',
  'error',
  'interrupt',
  'interrupt.resolved',
  'steering',
  'artifact',
  'decision',
] as const
export const agentRunEventTypeSchema = z.enum(AGENT_RUN_EVENT_TYPES)
export type AgentRunEventType = z.infer<typeof agentRunEventTypeSchema>

/** `step` payload: a coarse stage row (`done` updates the row announced by `running`). */
export const agentStepEventDataSchema = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(['running', 'done', 'error']),
  detail: z.string().optional(),
})
export type AgentStepEventData = z.infer<typeof agentStepEventDataSchema>

/**
 * The other event payloads, promoted from convention into contract. Until now only `step` had a
 * schema and the UI parsed the rest with local lenient copies (`AgentSteps.tsx`) — a second source
 * of truth waiting to drift, and the timeline is the audit trail for "where did the answer come
 * from?", so drifting silently is exactly the wrong failure.
 *
 * `tool.*` payloads are `.passthrough()` because an agent may attach whatever it likes beside the
 * tool name (`style`, `keyPoints`, `isError`) and the timeline shows it as-is. The NAMED fields are
 * the contract; the rest is detail.
 */
export const agentToolStartEventDataSchema = z
  .object({
    name: z.string(),
    /** The model's arguments. Absent for an agent that only announces the call. */
    input: z.unknown().optional(),
    /**
     * The model's own id for this call, when it has one. The projection pairs `tool.start` with
     * `tool.end` by this when present and falls back to the name — pairing by name alone is wrong
     * the day two calls to the same tool run in one turn.
     */
    toolCallId: z.string().optional(),
    /**
     * `'model'`: a MODEL call the runtime recorded (`packages/kit-agents/src/runtime/recording.ts`)
     * — `name` is the model, `input` counts what was sent. Not a tool the model called: the AG-UI
     * projection and the evals export skip it. Absent: a tool call.
     */
    kind: z.literal('model').optional(),
  })
  .passthrough()
export type AgentToolStartEventData = z.infer<typeof agentToolStartEventDataSchema>

export const agentToolEndEventDataSchema = z
  .object({
    name: z.string(),
    result: z.unknown().optional(),
    isError: z.boolean().optional(),
    /** The call ran and its answer says it failed: a word of the tool's own (`Tool.failureType`). */
    failure: z.string().optional(),
    toolCallId: z.string().optional(),
    /** As on `tool.start`. */
    kind: z.literal('model').optional(),
  })
  .passthrough()
export type AgentToolEndEventData = z.infer<typeof agentToolEndEventDataSchema>

export const agentTextEventDataSchema = z.object({ text: z.string() })
export type AgentTextEventData = z.infer<typeof agentTextEventDataSchema>

export const agentStatusEventDataSchema = z
  .object({
    status: z.string(),
    attempt: z.number().int().positive().optional(),
    /** Why, when the status alone does not say it — `'rejected'` for a declined approval. */
    reason: z.string().optional(),
  })
  .passthrough()
export type AgentStatusEventData = z.infer<typeof agentStatusEventDataSchema>

export const agentErrorEventDataSchema = z
  .object({
    message: z.string(),
    attempt: z.number().int().positive().optional(),
    willRetry: z.boolean().optional(),
    /**
     * What the runtime knows and the message cannot hold: the zod issues, or — when a forced tool
     * produced no call — `{ reason, stopReason, text }` with what the model actually said.
     */
    details: z.unknown().optional(),
    /** A machine-readable reason, when there is one — `agent_budget_exceeded`. */
    code: z.string().optional(),
  })
  .passthrough()
export type AgentErrorEventData = z.infer<typeof agentErrorEventDataSchema>

/**
 * Event type → the schema its `data` parses with. ONE lookup, so the timeline, the AG-UI
 * projection and any app code read the same shapes. `data` stays `z.unknown()` on
 * {@link agentRunEventSchema} deliberately: a row written by a newer server must still list.
 */
export const AGENT_RUN_EVENT_DATA = {
  step: agentStepEventDataSchema,
  'tool.start': agentToolStartEventDataSchema,
  'tool.end': agentToolEndEventDataSchema,
  text: agentTextEventDataSchema,
  status: agentStatusEventDataSchema,
  error: agentErrorEventDataSchema,
  interrupt: agentInterruptEventDataSchema,
  'interrupt.resolved': agentInterruptResolvedEventDataSchema,
  steering: steeringNoteDataSchema,
  artifact: agentArtifactEventDataSchema,
  decision: agentDecisionEventDataSchema,
} as const satisfies Record<AgentRunEventType, z.ZodTypeAny>

export const agentRunEventSchema = z.object({
  id: z.string().uuid(),
  runId: z.string().uuid(),
  /** Position within the run's stream, from 1; a retried attempt continues the numbering. */
  seq: z.number().int().positive(),
  type: agentRunEventTypeSchema,
  data: z.unknown(),
  at: z.coerce.date(),
})
export type AgentRunEvent = z.infer<typeof agentRunEventSchema>

// ---- Per-agent stats (GET /api/agents/stats) -----------------------------------------------------

export const agentStatsQuerySchema = z.object({
  /** The window, in days back from now. */
  days: z.coerce.number().int().min(1).max(365).default(30),
})
export type AgentStatsQuery = z.infer<typeof agentStatsQuerySchema>

// ---- Suspend / resume ----------------------------------------------------------------------------

/**
 * Cloudflare Workflows event type names allow **only letters, digits, `-` and `_`**. A `.` is
 * rejected with `workflow.invalid_event_type`
 * (https://developers.cloudflare.com/workflows/build/events-and-parameters/).
 *
 * This is here rather than only in a test because nothing else would catch a bad name: the Node
 * suite's `createFakeWorkflowStep` never validates it, so a `.` would first surface as *a parked
 * run that can never be resumed*, in production, on the first approval anyone ever gives.
 */
export const WORKFLOW_EVENT_TYPE_PATTERN = /^[A-Za-z0-9_-]{1,100}$/

/**
 * The Workflow event a resolved interrupt sends to wake a parked run.
 *
 * **It is a nudge, not the answer.** The payload carries `{ interruptId }` only and the step
 * re-reads the row: an answer travelling in the event would be a second source of truth that can
 * disagree with the audit row — the same rule the WebSocket hub already follows.
 */
export const AGENT_RESUME_EVENT = 'agent-resume'

/** Most park/resume rounds one run may go through, so a buggy agent cannot grow step state forever. */
export const MAX_INTERRUPT_ROUNDS = 32

// ---- Live run streaming ---------------------------------------------------------------------------

/**
 * `GET /api/agents/runs/:id/agui/stream` tails `agent_run_events` on an open connection. These are
 * PROTOCOL numbers the client agrees with, not `[vars]`: making them configurable would add parity
 * surface and buy nothing, because both ends ship from one tag.
 *
 * The cadence is adaptive because an agent's output is bursty — fast matters just after a row, not
 * during a two-minute model call — and the slowest tick is still below today's 3 s poll, so the
 * stream's worst case beats the poll's best.
 */
export const RUN_STREAM_POLL_MS = 500
/** After this many empty ticks, slow to {@link RUN_STREAM_SLOW_MS}. Any row resets the cadence. */
export const RUN_STREAM_SLOW_AFTER_TICKS = 10
export const RUN_STREAM_SLOW_MS = 1_000
/** After this many empty ticks, slow to {@link RUN_STREAM_IDLE_MS}. */
export const RUN_STREAM_IDLE_AFTER_TICKS = 30
export const RUN_STREAM_IDLE_MS = 2_000
/** Rows one tick may read — bounds its CPU and frame burst; a full page re-loops immediately. */
export const RUN_STREAM_TAIL_LIMIT = 200
/** Comment frame keeping the connection off an idle proxy's timeout. */
export const RUN_STREAM_HEARTBEAT_MS = 15_000
/**
 * Five minutes of complete silence: the run is wedged or inside one very long step, and the
 * connection is better recycled than held. Closes with NO terminal event, which means "reconnect".
 */
export const RUN_STREAM_IDLE_CAP_MS = 300_000
/**
 * Ten minutes, whatever is happening. It keeps the tick count provably under the 1 000-subrequest
 * ceiling, bounds mid-stream session expiry, matches the `execute` step timeout, and — the real
 * reason — **makes a redeploy indistinguishable from the normal path**, so the reconnect is
 * exercised on every stream rather than only during an incident.
 */
export const RUN_STREAM_MAX_MS = 600_000
/**
 * Connections that delivered NOTHING before the client stops reconnecting and falls back to
 * polling `GET /runs/:id/agui`. Three, because one empty connection is a quiet run and two is bad
 * luck; three in a row means the stream is not reaching this browser (a proxy that buffers
 * `text/event-stream`, a corporate middlebox, an exhausted HTTP/1.1 connection pool) and polling —
 * exactly today's behaviour against a different URL — is better than an invisible outage.
 */
export const RUN_STREAM_FALLBACK_ATTEMPTS = 3

/**
 * `GET /api/agents/runs/:id/agui/stream?afterSeq=`: the resume cursor, the `agent_run_events.seq`
 * already rendered (0, or absent, from the beginning). It wins over a `Last-Event-ID` header; a
 * value that is not a non-negative integer is a 400.
 */
export const agentRunStreamQuerySchema = z.object({
  afterSeq: z.coerce.number().int().nonnegative().optional(),
})

/** `GET /api/agents/runs/:id?events=0`: the bare row, without its events, asks and spend. */
export const agentRunRowQuerySchema = z.object({ events: z.literal('0') })

// ---- The contracts that embed the closed key set ---------------------------------------------

/**
 * The closed agent contracts for a unit tuple: `AGENT_KEYS` (every unit's, in unit order),
 * `isAgentKey`, `agentKeySchema` (accepts exactly those keys), and every schema that embeds it.
 *
 * Each embedded schema validates the CLOSED set, as it always has: a request naming an agent the
 * app does not have is refused at the route, and a response parses to `AgentKey`, not `string`.
 * Code that only carries a key takes `agentKeyBaseSchema` instead of one of these.
 */
export function buildAgentContracts<const U extends readonly ContractUnit[]>(units: U) {
  type Key = AgentKeyFrom<U>
  // Cast: `flatMap` answers `string[]`, which a generic body cannot relate to the deferred
  // `AgentKeyFrom<U>` (not even as comparable, hence through `unknown`).
  const AGENT_KEYS = units.flatMap(unit => unit.agentKeys ?? []) as unknown as readonly Key[]
  const known: ReadonlySet<string> = new Set(AGENT_KEYS)
  const isAgentKey = (value: string): value is Key => known.has(value)
  const agentKeySchema = z.string().refine(isAgentKey, { message: 'Unknown agent' })

  /** `GET /api/agents` item — the meta without its zod schemas (not serialisable). */
  const agentInfoSchema = z.object({
    key: agentKeySchema,
    title: z.string(),
    description: z.string(),
    promptKey: promptKeySchema,
    exclusive: z.boolean(),
    approvers: agentApproversSchema.default('requester'),
    /** The agent's tool-loop policy, when it declares one — the Agents page shows it. */
    policy: agentPolicySchema.optional(),
    /** The unit (plugin or app domain) the agent belongs to; `core` for a built-in one. */
    unit: z.string().optional(),
    /** The ceiling the agent asserts on its computed autonomy tier, when it asserts one. */
    maxAutonomy: maxAutonomySchema.optional(),
    /**
     * `'unit'` when only its unit's code starts it (`AgentMeta.startedBy`): the Agents pages show
     * no Run for it, only that it starts on its own. Absent: a person may start it.
     */
    startedBy: z.literal('unit').optional(),
    /**
     * The agent's `inputSchema` as JSON Schema, produced server-side by `toolInputSchema()`
     * (`@rocketflare/kit-ai/tool-loop/agent-loop`). Three reasons it is this and not zod: the
     * conversion already exists; it keeps zod off the client, which is what holds the zod-3/zod-4
     * boundary; and it is the SAME shape `Interrupt.responseSchema` carries, so ONE renderer serves
     * both the run form and the `form` interrupt kind — which is why that kind costs almost
     * nothing.
     */
    inputJsonSchema: jsonSchemaSchema.nullable().optional(),
  })

  const agentListResponseSchema = z.object({ items: z.array(agentInfoSchema) })

  const agentRunSchema = z.object({
    id: z.string().uuid(),
    tenantId: z.string().uuid(),
    agentKey: agentKeySchema,
    status: agentRunStatusSchema,
    input: z.unknown(),
    output: z.unknown().nullable(),
    error: z.string().nullable(),
    /**
     * What the run recorded it had durably done (`ctx.committed`), whatever its end: on a failed
     * or cancelled run, what was saved before it stopped. Null when nothing was recorded; defaulted
     * for an older server.
     */
    committed: z.unknown().nullable().default(null),
    requestedByUserId: z.string().uuid().nullable(),
    /** The Workflow instance id (= run id). Null only for a row created outside the runtime. */
    instanceId: z.string().nullable(),
    /** Execute attempts started (1 on the first try; a Workflow step retry re-claims and bumps it). */
    attempt: z.number().int().nonnegative(),
    startedAt: z.coerce.date().nullable(),
    finishedAt: z.coerce.date().nullable(),
    cancelRequestedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    /**
     * Whether this run held its agent's exclusive slot — copied from `meta.exclusive` at enqueue,
     * so the database predicate does not depend on the code that is deployed today. Defaulted for a
     * response from an older server.
     */
    exclusive: z.boolean().default(true),
    /** The `POST /runs/batch` call that created this run; null for a single enqueue. */
    batchId: z.string().uuid().nullable().default(null),
    /**
     * The plugin event that started this run — an agent `trigger` or a `bindable` start — e.g.
     * `sites.form.submitted`; null for a run a person or a job started. Defaulted for an older server.
     */
    triggerEvent: z.string().nullable().default(null),
    /** That event's `plugin_events` id. The row is pruned after the retention window; this is not. */
    triggerEventId: z.string().uuid().nullable().default(null),
    /** The `meta.version` the run executes under. Defaulted for an older server. */
    agentVersion: z.number().int().positive().default(1),
    /** The Worker deployment the run last executed on, when the deployment says. */
    workerVersionId: z.string().nullable().default(null),
    /** The run that spawned this one (`ctx.spawn`); null for a top-level run. */
    parentRunId: z.string().uuid().nullable().default(null),
    /**
     * The unit that owns the agent (`core`, or a plugin's or domain's id), stamped at enqueue. An
     * admin of that unit sees the run as a tenant admin does. This server always sends it; optional
     * so an older server's response and an existing fixture still parse — absent means `core`.
     */
    domain: z.string().optional(),
    /**
     * Who may see the run beyond the usual rule, stored at creation from its unit's access mode
     * (`@rocketflare/kit-contracts/org/domain-grants`). Optional like `domain`: absent means
     * `tenant`.
     */
    visibility: rowVisibilitySchema.optional(),
    /**
     * The record the run is about (`runSubjectSchema`); null for none. This server always sends
     * it; optional like `domain`, so an older server's response and an existing fixture still parse.
     */
    subject: runSubjectSchema.nullable().optional(),
  })

  /** A `GET /api/agents/runs` item: the run and its requester's name. Defaulted for an older server. */
  const agentRunListItemSchema = agentRunSchema.extend({
    requestedBy: agentRunRequesterSchema.nullable().default(null),
  })

  /** `POST /api/agents/runs` → 202. `deduplicated` = an active run already existed (exclusive). */
  const createAgentRunResponseSchema = agentRunSchema.extend({
    deduplicated: z.boolean().optional(),
  })

  const agentRunListQuerySchema = paginationQuerySchema.extend({
    agentKey: agentKeySchema.optional(),
    status: agentRunStatusSchema.optional(),
    /** Only the runs one batch created. */
    batchId: z.string().uuid().optional(),
    /** The children one run spawned. Without it the list holds top-level runs only. */
    parentRunId: z.string().uuid().optional(),
    /** Created at or after this instant. */
    since: z.coerce.date().optional(),
    /** Created before this instant (exclusive) — with `since`, one day of runs. */
    until: z.coerce.date().optional(),
    /** Runs that recorded this `meta.version` — the ones a version change affects. */
    agentVersion: z.coerce.number().int().positive().optional(),
    /** Only the runs of one unit's agents (`core`, a plugin's or a domain's id). */
    domain: z.string().min(1).max(64).optional(),
    /** Only the runs about records of this type; through the same visibility rule as every list. */
    subjectType: runSubjectTypeSchema.optional(),
    /** Only the runs about this record (with `subjectType`, one record). */
    subjectId: runSubjectIdSchema.optional(),
  })

  /** `input` is validated a second time against the agent's own `inputSchema` in the service. */
  const createAgentRunRequestSchema = z.object({
    agentKey: agentKeySchema,
    input: z.unknown(),
    /** The record the run is about; stored on the run, never checked against the record. */
    subject: runSubjectSchema.optional(),
    /**
     * The slot the run holds: one active run per key (`${type}:${id}` for one per record). An
     * exclusive agent becomes exclusive per key; without one it keeps its one slot per tenant.
     */
    concurrencyKey: z.string().trim().min(1).max(RUN_CONCURRENCY_KEY_MAX).optional(),
  })

  const bindableAgentSchema = z.object({
    key: agentKeySchema,
    title: z.string(),
    description: z.string(),
  })

  const bindableAgentListResponseSchema = z.object({ items: z.array(bindableAgentSchema) })

  /**
   * `POST /api/agents/runs/batch`: many runs of ONE non-exclusive agent in one request, and one
   * `AGENT_RUN_WORKFLOW.createBatch()` call. Each input is validated against the agent's own
   * `inputSchema` in the service, item by item — an invalid one is reported, the rest still run.
   */
  const createAgentRunBatchRequestSchema = z.object({
    agentKey: agentKeySchema,
    inputs: z.array(z.unknown()).min(1).max(AGENT_RUN_BATCH_MAX),
  })

  /**
   * One input's fate, at its `index` in the request. `run` is set whenever a row exists — including
   * a row whose Workflow instance could not be created, which is settled `failed` and carries the
   * error too. `run: null` means the input never became a row (it did not validate).
   */
  const agentRunBatchItemSchema = z.object({
    index: z.number().int().nonnegative(),
    run: agentRunSchema.nullable(),
    error: z
      .object({ code: z.string(), message: z.string(), details: z.unknown().optional() })
      .nullable(),
  })

  /** 202. `created` counts runs that are queued; `failed` counts every item with an `error`. */
  const createAgentRunBatchResponseSchema = z.object({
    batchId: z.string().uuid(),
    agentKey: agentKeySchema,
    created: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    items: z.array(agentRunBatchItemSchema),
  })

  const agentRunWithEventsSchema = agentRunSchema.extend({
    /** Who asked for it, by name (as on the runs list). Defaulted for an older server. */
    requestedBy: agentRunRequesterSchema.nullable().default(null),
    events: z.array(agentRunEventSchema),
    /** Every ask this run has made, newest last — pending ones are what the action panel draws. */
    interrupts: z.array(agentRunInterruptSchema).default([]),
    /** What the run produced that a person opens, keyed by `key` and upserted as it is redrafted. */
    artifacts: z.array(agentArtifactSchema).default([]),
    /** Every typed question the run asked — answers, probabilities, the engine that gave them. */
    decisions: z.array(agentRunDecisionSchema).default([]),
    /** What the run spent, every attempt included — its `ai_usage` rows, summed. */
    usage: z
      .object({
        calls: z.number().int().nonnegative(),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        /** Priced calls only, in microcents (1e-8 USD); an unpriced call counts in the tokens alone. */
        costMicrocents: z.number().int().nonnegative(),
      })
      .optional(),
  })

  /**
   * One agent's runs in the window, as the caller may see them (a member: their own; admin+: all) —
   * child runs included, since they are runs of that agent. `lastRun` is the newest top-level run
   * the caller may see, in or out of the window.
   */
  const agentStatsSchema = z.object({
    agentKey: agentKeySchema,
    runs: z.number().int().nonnegative(),
    succeeded: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    /** Queued, running or awaiting input now. */
    active: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    /** Priced calls only; an unpriced model counts in `tokens` alone. */
    costUsd: z.number().nonnegative(),
    /** Mean wall-clock of the window's settled runs; null when none settled. */
    avgDurationMs: z.number().nonnegative().nullable(),
    lastRun: z
      .object({
        id: z.string().uuid(),
        status: agentRunStatusSchema,
        createdAt: z.coerce.date(),
        finishedAt: z.coerce.date().nullable(),
      })
      .nullable(),
  })

  const agentStatsResponseSchema = z.object({
    since: z.coerce.date(),
    items: z.array(agentStatsSchema),
  })

  /** `GET /api/agents/runs/:id/timeline` — the run inspector (`./agent-timeline.ts` holds the parts). */
  const agentRunTimelineSchema = z.object({
    run: agentRunSchema,
    versions: z.object({
      /** The `meta.version` the run last ran under, and today's. They differ for a run in flight. */
      agentVersion: z.number().int().positive(),
      currentAgentVersion: z.number().int().positive().nullable(),
      workerVersionId: z.string().nullable(),
    }),
    spend: z.object({
      own: spendSchema,
      /** The run and every run it spawned — what its budget is checked against. */
      tree: spendSchema,
      budget: z.object({
        maxTokens: z.number().int().nonnegative().optional(),
        maxCostUsd: z.number().nonnegative().optional(),
      }),
    }),
    children: z.array(
      z.object({
        id: z.string().uuid(),
        agentKey: agentKeySchema,
        status: agentRunStatusSchema,
        createdAt: z.coerce.date(),
        finishedAt: z.coerce.date().nullable(),
      })
    ),
    entries: z.array(agentTimelineEntrySchema),
  })

  return {
    AGENT_KEYS,
    isAgentKey,
    agentKeySchema,
    agentInfoSchema,
    agentListResponseSchema,
    agentRunSchema,
    agentRunListItemSchema,
    createAgentRunResponseSchema,
    agentRunListQuerySchema,
    createAgentRunRequestSchema,
    bindableAgentSchema,
    bindableAgentListResponseSchema,
    createAgentRunBatchRequestSchema,
    agentRunBatchItemSchema,
    createAgentRunBatchResponseSchema,
    agentRunWithEventsSchema,
    agentStatsSchema,
    agentStatsResponseSchema,
    agentRunTimelineSchema,
  }
}

/** What `buildAgentContracts` returns for a unit tuple. */
type AgentContractsFrom<U extends readonly ContractUnit[]> = ReturnType<
  typeof buildAgentContracts<U>
>

// ---- The registered app's closed set, for generic code -------------------------------------
//
// With nothing registered `AgentKey` is `never`, and every type below carries `never` where the
// app's types carry its keys. Generic code is handed the composed SCHEMAS by its host, never
// imports the app's.

/** The app's agent keys; `never` when nothing is registered. */
export type AgentKey = AgentKeyFrom<RegisteredUnits>

type Registered = AgentContractsFrom<RegisteredUnits>
export type AgentInfo = z.infer<Registered['agentInfoSchema']>
export type AgentRun = z.infer<Registered['agentRunSchema']>
export type AgentRunListItem = z.infer<Registered['agentRunListItemSchema']>
export type CreateAgentRunResponse = z.infer<Registered['createAgentRunResponseSchema']>
export type AgentRunListQuery = z.infer<Registered['agentRunListQuerySchema']>
export type CreateAgentRunRequest = z.infer<Registered['createAgentRunRequestSchema']>
export type BindableAgent = z.infer<Registered['bindableAgentSchema']>
export type CreateAgentRunBatchRequest = z.infer<Registered['createAgentRunBatchRequestSchema']>
export type AgentRunBatchItem = z.infer<Registered['agentRunBatchItemSchema']>
export type CreateAgentRunBatchResponse = z.infer<Registered['createAgentRunBatchResponseSchema']>
export type AgentRunWithEvents = z.infer<Registered['agentRunWithEventsSchema']>
export type AgentStats = z.infer<Registered['agentStatsSchema']>
export type AgentStatsResponse = z.infer<Registered['agentStatsResponseSchema']>
export type AgentRunTimeline = z.infer<Registered['agentRunTimelineSchema']>
