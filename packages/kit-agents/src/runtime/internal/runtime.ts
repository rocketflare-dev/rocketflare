/**
 * The agent runtime — the bodies of the three Workflow steps, kept as plain functions over
 * `(db, platform | cfg, …, logger, params)` so tests drive them against Postgres with a fake one:
 *   claimStep   — `claimRun` (row is the gate) + a `status: running` event. `false` = nothing to do.
 *   executeRun  — resolve the client for `meta.promptKey` (per-agent model assignment applies),
 *                 `withAgentTrace` + `traceChatClient`, build the `AgentContext`, run the agent,
 *                 validate the output, `finishRun`. Errors are CLASSIFIED: a cancel → `cancelled`;
 *                 a retryable fault (`AiError` unavailable/rate_limit, database unavailable) is
 *                 rethrown so the step retries — but only while `attempt <= EXECUTE_RETRIES`, so the
 *                 last attempt settles the row `failed` instead of escaping; anything else (bad
 *                 credentials, invalid request, a malformed tool answer, agent bugs) → `failed` at
 *                 once — a retry cannot fix it.
 *   finishStep  — two arms, then one last nudge, returning the terminal `{ runId, status }`: a
 *                 `queued|running` row after execute (the step threw past its retries) is marked
 *                 failed; an `awaiting_input` row at the END OF THE WORKFLOW is a park nothing can
 *                 wake any more, and settles `cancelled` with `error` NULL.
 * Progress events are awaited (a Workflow step has no `waitUntil`) and never fail the run.
 *
 * A retry re-enters `executeRun` from the top, so two pieces of `ctx` exist to make that cheap and
 * safe: `ctx.checkpoint` (the tool loop resumes from `agent_runs.checkpoint` rather than replaying
 * every turn) and `ctx.once` (work with a side effect runs once per run, not once per attempt).
 * The ledger is not the checkpoint's business: every call through `ctx.chat.client` and
 * `ctx.decide` writes its own `ai_usage` row through the run's meter as it returns, so a resumed
 * loop's carried-forward `usage` is a tally for the agent, never a second bill. The meter starts
 * from the rows earlier attempts wrote, which is what makes a budget the RUN's rather than the
 * attempt's; `AgentBudgetExceededError` settles `failed` with event code `agent_budget_exceeded`
 * and is never retried.
 */

import { toolsFor } from '@rocketflare/kit-ai/knowledge/tools'
import {
  AiError,
  AiNotConfiguredError,
  describeAiError,
  isRetryableAiError,
  redactSecrets,
} from '@rocketflare/kit-ai/models/internal/errors'
import {
  DECISIONS_FALLBACK_PROMPT_KEY,
  resolveChat,
  resolveDecisions,
} from '@rocketflare/kit-ai/models/internal/resolve'
import { traceChatClient } from '@rocketflare/kit-ai/models/internal/tracing'
import type {
  ChatClient,
  ChatParams,
  ModelCallOptions,
  ModelPrivacy,
} from '@rocketflare/kit-ai/models/types'
import {
  promptPlatformModel,
  type RegistryPromptKey,
  resolvePrompt,
} from '@rocketflare/kit-ai/prompts/internal/registry'
import {
  InterruptDeclinedError,
  InterruptRequested,
  modelCallParams,
  StructuredOutputError,
  ToolLoopExhaustedError,
  ToolLoopNotAdmittedError,
  tightenModelCall,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { ToolEgressUnansweredError } from '@rocketflare/kit-ai/tool-loop/internal/egress-required'
import {
  AgentAutonomyExceededError,
  AgentTrifectaError,
} from '@rocketflare/kit-ai/tool-loop/internal/governance'
import { requesterUrlsForRun } from '@rocketflare/kit-ai/tool-loop/internal/requester-urls'
import type { AgentSteeringNote } from '@rocketflare/kit-contracts/ai/interrupts'
import { rejectionFor, steeringNoteDataSchema } from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  type AgentRunStatus,
  isRunActive,
  MAX_INTERRUPT_ROUNDS,
} from '@rocketflare/kit-contracts/registry/agents'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { unitEntityProblem } from '@rocketflare/kit-contracts/registry/realtime'
import { asAppConfig } from '@rocketflare/kit-core/config/registry'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import { started } from '@rocketflare/kit-core/db/internal/in-order'
import { notificationAnnouncer } from '@rocketflare/kit-core/events/internal/notification-events'
import { classifyInfrastructureError } from '@rocketflare/kit-core/http/errors'
import { platformActingAs } from '@rocketflare/kit-core/jobs/internal/job-actor'
import { ATTR, rootAttributes } from '@rocketflare/kit-core/observability/internal/genai-attributes'
import { databaseSpanStore } from '@rocketflare/kit-core/observability/internal/span-store'
import {
  rootSpanIdForRun,
  traceIdForRun,
} from '@rocketflare/kit-core/observability/internal/trace-ids'
import { tracerFor, withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Telemetry } from '@rocketflare/kit-core/observability/telemetry'
import { isUnitOff, unitsOff } from '@rocketflare/kit-core/org/internal/domain-switch'
import { tenantStatusOf } from '@rocketflare/kit-core/org/internal/tenant-status'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import { runRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { RoleMatrix } from '@rocketflare/kit-core/permissions/roles'
import type { Platform, RealtimeHub } from '@rocketflare/kit-core/platform/types'
import {
  type AnnounceNotifications,
  nudge,
  type Realtime,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, asc, eq } from 'drizzle-orm'
import { chainRunBudget, resolveBudgetChain } from '../../budgets/budgets'
import {
  AgentBudgetExceededError,
  budgetFor,
  createRunMeter,
  meterChatClient,
} from '../../budgets/internal/meter'
import { runTreeSpend } from '../../budgets/internal/run-spend'
import type { AgentsConfig } from '../../config'
import type {
  AgentContext,
  AgentDirectory,
  AgentEvent,
  AgentRunEnv,
  AnyAgentDefinition,
} from '../../definition'
import { auditedTools, type ToolAuditDeps } from '../../governance/audit'
import { tenantAutonomyFor } from '../../governance/autonomy-limits'
import { runLoopAdmission } from '../../governance/internal/loop-admission'
import type { AgentsDatabase } from '../../internal/database'
import { askLinkOf, askTiming, notifyApprovers } from '../../interrupts/internal/hitl'
import {
  answersForRun,
  expireInterrupts,
  type RunAnswers,
  requestInterrupt,
} from '../../interrupts/internal/interrupts'
import { toAgentArtifact, upsertArtifact } from '../../runs/internal/artifacts'
import {
  AgentCancelledError,
  type AgentRunParams,
  appendEvent,
  cancelRun,
  claimEffect,
  claimRun,
  errorMessage,
  failRun,
  finishRun,
  getRun,
  isCancelRequested,
  lastEventSeq,
  loadCheckpoint,
  nudgeRun,
  parkRun,
  recordCommitted,
  runOnce,
  saveCheckpoint,
} from '../../runs/internal/runs'
import { nudgeSubject, subjectOf } from '../../runs/internal/subject'
import { runActor } from '../../runs/run-actor'
import { type AgentRunRow, agentRunEvents, agentRunTurns } from '../../schema'
import { abortableChatClient, watchCancel } from '../cancel'
import {
  ChildRunFailedError,
  ChildRunPending,
  cancelChildren,
  createSpawn,
  wakeParent,
} from '../children'
import { withFanout } from '../fanout'
import { attemptKeys, EffectKeyConflictError, effectKey } from '../keys'
import { loopEventSink, recordingChatClient } from '../recording'
import { createTurnJournal } from '../turns'
import { checkRunVersion } from '../versions'
import { createDecide } from './decisions'

/** `step.do('execute', { retries: { limit } })` — the runtime counts attempts against the same number. */
export const EXECUTE_RETRIES = 2

/**
 * What the runtime hands the agent as `ctx.env` (and its tools): the bindings an agent may read.
 * Everything the runtime itself needs comes from the run's platform ({@link RunPlatform}).
 */
export type RuntimeEnv = AgentRunEnv

/**
 * The run's capabilities: the platform its engine built once for this `run()` and handed to every
 * step (`runtime/internal/agent-run-body.ts`). `realtime` takes the step's nudges, `ai` answers the
 * agent's models when no keyed provider does, `runs` starts and wakes other runs (`ctx.spawn`, a
 * version `rerun`, a parent woken by its child), `versionId` is recorded on the row, and `storage`
 * and `jobs` answer the agent's plugin context (`storage()`, `emit`). Each is required and may be
 * `null`: no nudges, keyed providers only, no engine (a spawn is a 503). `telemetry`, the app's
 * own, is optional: its span sink sees each step's spans and the run's own.
 */
export type RunPlatform = Pick<
  Platform,
  'ai' | 'realtime' | 'runs' | 'versionId' | 'storage' | 'jobs' | 'telemetry'
>

/**
 * The codes an {@link ExecuteOutcome} may carry. Each refusal's own code (the same one its `error`
 * event carries), `agent_failed` for any other failure, and `agent_interrupt_rounds_exceeded` for a
 * run the loop abandoned at `MAX_INTERRUPT_ROUNDS`, the one failure written by `finish`.
 */
export const RUN_ERROR_CODES = [
  ERROR_CODES.agentChildFailed,
  ERROR_CODES.agentBudgetExceeded,
  ERROR_CODES.agentEffectKeyConflict,
  ERROR_CODES.agentAutonomyExceeded,
  ERROR_CODES.trifectaRefused,
  ERROR_CODES.toolEgressUnanswered,
  ERROR_CODES.toolLoopUnadmitted,
  ERROR_CODES.agentPolicyExhausted,
  ERROR_CODES.agentVersionChanged,
  'agent_failed',
  'agent_interrupt_rounds_exceeded',
] as const
export type RunErrorCode = (typeof RUN_ERROR_CODES)[number]

export interface ExecuteOutcome {
  runId: string
  /**
   * `'awaiting_input'` is a real {@link AgentRunStatus}, not a second vocabulary word like
   * `'interrupted'`: the Workflow loop branches on it to decide whether to `waitForEvent`, and one
   * word that means one thing everywhere is what keeps the row and the outcome in step.
   */
  status: AgentRunStatus | 'skipped'
  /**
   * Why a `failed` run failed, as a code and never a sentence. The outcome is Workflow state: the
   * platform stores each step's return value, outside the database's region. The sentence a person
   * reads is written to the `agent_runs` row inside the step that failed it, and `finish` reads it
   * from there.
   */
  errorCode?: RunErrorCode
  /** Set only with `status: 'awaiting_input'` — the asks a person now owes an answer to. */
  interruptIds?: string[]
}

/**
 * A `Realtime` for a Workflow step: nudges are collected and awaited by `settle()` at the end of
 * the step (everything in a step is awaited; there is no `waitUntil`). A failed nudge is logged.
 */
export function createStepRealtime(
  hub: RealtimeHub | null | undefined,
  logger: Logger,
  /** Given by a step that may notify (`notificationAnnouncer`): sent before the step returns too. */
  announceNotifications?: AnnounceNotifications
) {
  const pending: Promise<unknown>[] = []
  const realtime: Realtime = {
    hub: hub ?? null,
    ...(announceNotifications && { announceNotifications }),
    defer: fn => {
      pending.push(fn().catch(err => logger.warn({ err }, 'agent-run: nudge failed')))
    },
  }
  return { realtime, settle: async () => void (await Promise.allSettled(pending.splice(0))) }
}

/** Per-run event writer: continues `seq` from the last stored event; never throws. */
export async function createEmitter(
  db: AgentsDatabase,
  params: AgentRunParams,
  realtime: Realtime,
  logger: Logger
) {
  let seq = await lastEventSeq(db, params.tenantId, params.runId)
  return async (event: AgentEvent): Promise<void> => {
    seq += 1
    try {
      await appendEvent(db, { ...params, seq, type: event.type, data: event.data, realtime })
    } catch (err) {
      logger.warn({ err, seq, type: event.type }, 'agent-run: could not record progress event')
    }
  }
}

/** Step 1: claim the row. `false` when the run was cancelled while queued (or already settled). */
export async function claimStep(
  db: AgentsDatabase,
  /** Where the claim's `status: running` nudge goes. */
  platform: Pick<Platform, 'realtime' | 'telemetry'>,
  logger: Logger,
  params: AgentRunParams,
  options: {
    /** Given by the workflow's claim step: the FIRST claim records the run's `run started` span. */
    cfg?: AgentsConfig
    /** The app's role matrix (`roleMatrixOf(units)`): who hears the run's subject change. */
    roles: RoleMatrix<string>
  }
): Promise<boolean> {
  const row = await claimRun(db, params.tenantId, params.runId)
  if (!row) {
    logger.info(params, 'agent-run: nothing to claim (settled before start)')
    return false
  }
  const { realtime, settle } = createStepRealtime(platform.realtime, logger)
  const emit = await createEmitter(db, params, realtime, logger)
  await emit({ type: 'status', data: { status: 'running', attempt: row.attempt } })
  nudgeSubject(db, realtime, row, options.roles)
  await settle()
  if (options.cfg && row.attempt === 1) {
    await recordRunStarted(db, options.cfg, logger, row, platform.telemetry)
  }
  return true
}

/**
 * `gen_ai.conversation.id` for a run's spans: the run IS its thread (AG-UI's `threadId` is the run
 * id). The attribute only — `rocketflare.conversation_id` and the `ai_spans` column stay a CHAT
 * thread's, which is what `traces list --conversation` filters on.
 */
function runConversation(runId: string) {
  return { [ATTR.conversationId]: runId }
}

/**
 * The run's start, visible in the backend BEFORE it settles: a zero-length `run started` span,
 * a child of the root id {@link recordRunRoot} records at the end, carrying the trace's name,
 * tags and session so a backend lists the run at once. An OTLP span cannot be updated, so this
 * is a span of its own (the "pending span" pattern) rather than an early copy of the root: a
 * backend that keeps the first span it sees for an id would otherwise keep the unfinished one.
 * The app's telemetry sees it as an `agent-run` span. Never throws.
 */
export async function recordRunStarted(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  logger: Logger,
  run: { id: string; tenantId: string; agentKey: string; requestedByUserId: string | null },
  telemetry?: Telemetry | null
): Promise<void> {
  try {
    const tracer = tracerFor(cfg, {
      logger,
      store: databaseSpanStore(db),
      telemetry,
      db: () => db,
      origin: { kind: 'agent-run' },
    })
    if (!tracer.enabled) return
    const span = tracer.startTrace({
      name: run.agentKey,
      tenantId: run.tenantId,
      userId: run.requestedByUserId ?? undefined,
      runId: run.id,
      traceId: traceIdForRun(run.id),
      parentSpanId: rootSpanIdForRun(run.id),
      spanName: 'run started',
      kind: 'span',
    })
    span.setAttributes({
      ...rootAttributes({ name: run.agentKey, tags: ['agent', run.agentKey] }),
      ...runConversation(run.id),
      [ATTR.runPending]: true,
    })
    span.end()
    await tracer.flush()
  } catch (err) {
    logger.warn({ err, runId: run.id }, 'agent-run: could not record the run start')
  }
}

/** A fault a retry can plausibly fix: the provider was unreachable/overloaded or the DB was down. */
export function isRetryableRunError(err: unknown): boolean {
  if (err instanceof AiError) return isRetryableAiError(err)
  if (err instanceof StructuredOutputError || err instanceof AgentCancelledError) return false
  // A budget is spent, not unavailable: a retry would only spend more.
  if (err instanceof AgentBudgetExceededError) return false
  // A policy that ran out would run out again: the retry resumes the same transcript.
  if (err instanceof ToolLoopExhaustedError) return false
  // The same tools compute the same tier on every attempt.
  if (err instanceof AgentAutonomyExceededError) return false
  // So does the trifecta.
  if (err instanceof AgentTrifectaError) return false
  // A tool with no `egress` answer is missing it on every attempt.
  if (err instanceof ToolEgressUnansweredError) return false
  // A loop built without an admission is built the same way on every attempt.
  if (err instanceof ToolLoopNotAdmittedError) return false
  // Neither interrupt type is a fault, and retrying either one re-asks a person who has already
  // been asked — or, worse, one who has already said no. They are handled by their own catch arms
  // above this classification; answering `true` here would let a step retry overtake them.
  if (err instanceof InterruptRequested || err instanceof InterruptDeclinedError) return false
  return classifyInfrastructureError(err) === 'database_unavailable'
}

/** The sentence stored on the row / event — provider bodies redacted, never a stack. */
export function describeRunError(err: unknown): string {
  if (err instanceof AiError) return describeAiError(err)
  return redactSecrets(errorMessage(err)).slice(0, 500)
}

/**
 * `ctx.chat.client` under the agent's `meta.modelCall`: every request carries the agent's options,
 * tightened by the call's own (`tightenModelCall`) — so the trace wrapper, the adapters and the
 * resolver's guard below see one answer per call. Unwrapped when the agent declares none.
 */
export function withModelCall(
  client: ChatClient,
  modelCall: ModelCallOptions | undefined
): ChatClient {
  if (!modelCall) return client
  const tighten = (params: ChatParams): ChatParams => ({
    ...params,
    ...modelCallParams(tightenModelCall(modelCall, params)),
  })
  return {
    provider: client.provider,
    ...(client.countTokens && { countTokens: client.countTokens.bind(client) }),
    complete: params => client.complete(tighten(params)),
    stream: params => client.stream(tighten(params)),
  }
}

/**
 * `ctx.chat` for a run whose tenant has no chat provider. Reading the model or the provider, or
 * calling the client, throws the resolver's own `AiNotConfiguredError` — the run fails with the
 * sentence it always did — while an agent that never touches them runs. The per-call cap is
 * configuration, so it reads normally. Unwrapped: no call is recorded, metered or traced, because
 * none is made.
 */
export function unconfiguredChat(
  err: AiNotConfiguredError,
  maxOutputTokens: number
): AgentContext['chat'] {
  const refuse = (): never => {
    throw err
  }
  const client: ChatClient = {
    get provider() {
      return refuse()
    },
    complete: async () => refuse(),
    // biome-ignore lint/correctness/useYield: it refuses before the first delta
    stream: async function* () {
      refuse()
    },
  }
  return {
    client,
    get model() {
      return refuse()
    },
    maxOutputTokens,
  }
}

/**
 * Steering notes this run has not been handed yet, in the order they were sent, marked delivered as
 * they are read. The cursor is the EXISTING `agent_run_effects` ledger keyed `steering:<eventId>`,
 * which is why steering needs no table of its own: the note is an `agent_run_events`
 * row, and "has it been delivered?" is a decision, not a result — `claimEffect`, not `runOnce`.
 *
 * A note whose `data` no longer parses is CLAIMED and skipped rather than retried forever.
 */
export async function takeSteeringNotes(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentSteeringNote[]> {
  const rows = await db
    .select()
    .from(agentRunEvents)
    .where(
      and(
        eq(agentRunEvents.tenantId, tenantId),
        eq(agentRunEvents.runId, runId),
        eq(agentRunEvents.type, 'steering')
      )
    )
    .orderBy(asc(agentRunEvents.seq))
  const notes: AgentSteeringNote[] = []
  for (const row of rows) {
    if (!(await claimEffect(db, tenantId, runId, `steering:${row.id}`))) continue
    const parsed = steeringNoteDataSchema.safeParse(row.data)
    if (!parsed.success) continue
    notes.push({ ...parsed.data, eventId: row.id, at: row.at })
  }
  return notes
}

/** Who a run acts as (`../../runs/run-actor.ts`). */
export { runActor }

function spawnOf(spawner: ReturnType<typeof createSpawn> | undefined) {
  if (!spawner) throw new Error('ctx.spawn before the run meter exists')
  return spawner
}

/**
 * The reads an attempt makes after its gates, started at once (each `started`: awaited later, or
 * never when a gate settles the run first). `resolved` answers `AiNotConfiguredError` rather than
 * rejecting with it: an agent with no provider still runs.
 */
function startRunReads(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  options: {
    agents: AgentDirectory<AnyAgentDefinition>
    platform: RunPlatform
    units: readonly CoreUnit[]
    contracts: KitContracts
  },
  run: AgentRunRow,
  meta: AnyAgentDefinition['meta']
) {
  const { tenantId, id: runId } = run
  const modelCall = meta.modelCall
  return {
    resolved: started(
      resolveChat(db, cfg, options.platform, tenantId, {
        promptKey: meta.promptKey,
        platformModel: promptPlatformModel(options.units, meta.promptKey),
        ...(modelCall?.requireConfigured && { requireConfigured: true }),
        ...(modelCall?.privacy === 'strict' && { privacy: 'strict' as const }),
      }).catch((err: unknown) => {
        if (err instanceof AiNotConfiguredError) return err
        throw err
      })
    ),
    requester: started(runRequester(db, cfg, options, tenantId, run.requestedByUserId)),
    answers: started(answersForRun(db, tenantId, runId)),
    chain: started(
      resolveBudgetChain(db, cfg, options.agents, options.units, tenantId, meta.key, run.domain)
    ),
    spent: started(runTreeSpend(db, tenantId, runId)),
    tenantLimit: started(tenantAutonomyFor(db, options.agents, tenantId, meta.key)),
  }
}

/** Step 2: run the agent. Returns the terminal outcome, or throws ONLY to request a step retry. */
export async function executeRun(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  env: RuntimeEnv,
  logger: Logger,
  params: AgentRunParams,
  options: {
    /** The app's agents (`registry.ts` `agentDirectory`): the run's definition, its children's. */
    agents: AgentDirectory<AnyAgentDefinition>
    /** The run's platform ({@link RunPlatform}). Required; each member may be `null`. */
    platform: RunPlatform
    /**
     * The app's units (`kit.units`): the requester's doors, the tools and knowledge sources the run
     * may see, its prompts and its unit's spend caps — read from this list, never a barrel.
     */
    units: readonly CoreUnit[]
    /** The app's contracts (`kit.contracts`), beside `units`: the requester's features resolve over them. */
    contracts: KitContracts
    /** The Workflow round (`execute#N`) — names this step's span. */
    round?: number
    /** How often the attempt reads its row for a cancel; `CANCEL_POLL_MS` unless a test lowers it. */
    cancelPollMs?: number
  }
): Promise<ExecuteOutcome> {
  const { tenantId, runId } = params
  const run = await getRun(db, tenantId, runId)
  if (!run) throw new Error(`agent-run: ${runId} not found in tenant`)
  if (run.status !== 'running') {
    return { runId, status: run.status === 'queued' ? 'skipped' : run.status }
  }
  const { agents, units, contracts } = options
  // A key no installed unit declares (a removed plugin's run) fails the run inside the `try`
  // below, on its first read of `agent.meta`, as it always has.
  const agent = agents.get(run.agentKey) as AnyAgentDefinition
  const { realtime, settle } = createStepRealtime(
    options.platform.realtime,
    logger,
    notificationAnnouncer(() => ({ db, platform: options.platform, units, logger }))
  )
  // The gates' reads start together, with the emitter's sequence read, and are judged below in
  // the order they have always run (the tenant, the unit, a cancel). Each is `started`, so a gate
  // that settles the run first leaves no rejection unhandled. The status and the unit's settings
  // come from the step's memo.
  const tenantRead = started(tenantStatusOf(db, tenantId))
  const unitOffRead = started(isUnitOff(db, tenantId, run.domain))
  const cancelRead = started(isCancelRequested(db, tenantId, runId))
  const emit = await createEmitter(db, params, realtime, logger)
  // Flushed in `finally`, while this step's client is still open — no `waitUntil` in a step. The
  // app's sink, made here inside the step, is told the step's top span hangs off the run's root.
  const tracer = tracerFor(cfg, {
    logger,
    store: databaseSpanStore(db),
    telemetry: options.platform.telemetry,
    db: () => db,
    origin: { kind: 'agent-step', remoteParentSpanId: rootSpanIdForRun(runId) },
  })
  const checkCancelled = async () => {
    if (await isCancelRequested(db, tenantId, runId)) throw new AgentCancelledError()
  }
  // The other half of cancel: a request reaches the model call IN FLIGHT, not just the next poll.
  const cancel = watchCancel(() => isCancelRequested(db, tenantId, runId), {
    logger,
    intervalMs: options.cancelPollMs,
  })
  // Outside the `try`, so the catch arm can wait for every spawn of this attempt before parking.
  let spawner: ReturnType<typeof createSpawn> | undefined

  try {
    // The step's memo: the requester's grant below reads the same status without a statement.
    const tenant = await tenantRead
    // A run queued before its organisation was suspended settles cancelled here, before any
    // model call — a suspended organisation runs no agents.
    if (tenant?.status !== 'active') {
      await cancelRun(db, tenantId, runId)
      await expireInterrupts(db, tenantId, runId, realtime)
      await emit({ type: 'status', data: { status: 'cancelled', reason: 'tenant_suspended' } })
      return { runId, status: 'cancelled' }
    }
    // The same for a run whose unit was turned off for the organisation since it was queued, or
    // while it was parked: off means the unit's code does not run, so the run settles here.
    if (await unitOffRead) {
      await cancelRun(db, tenantId, runId)
      await expireInterrupts(db, tenantId, runId, realtime)
      await emit({ type: 'status', data: { status: 'cancelled', reason: 'domain_unavailable' } })
      return { runId, status: 'cancelled' }
    }
    if (await cancelRead) throw new AgentCancelledError()
    // Past the gates (a suspended organisation's or a turned-off unit's run resolves no model):
    // the rest of the prelude starts at once; its requester is judged first, the rest after the
    // version check.
    const prelude = startRunReads(db, cfg, options, run, agent.meta)
    // A person's run goes on only while that person still holds access. Once they are removed
    // from the organisation or blocked, the run settles cancelled here, queued or resumed, before
    // any model call or tool — as a follow-up for them is refused (`startFollowUp`).
    if (run.requestedByUserId !== null && !(await prelude.requester).requester) {
      await cancelRun(db, tenantId, runId)
      await expireInterrupts(db, tenantId, runId, realtime)
      await emit({ type: 'status', data: { status: 'cancelled', reason: 'requester_lost_access' } })
      return { runId, status: 'cancelled' }
    }
    // Before anything is asked: a run that recorded another `meta.version` meets the agent's
    // `onVersionChange` here, and `fail` / `rerun` settle it without running the agent.
    const version = await checkRunVersion(
      db,
      cfg,
      options.platform,
      logger,
      agents,
      units,
      run,
      agent.meta,
      emit
    )
    if (version.settled) return { runId, ...version.settled }
    const input = agent.meta.inputSchema.parse(run.input)
    // An agent that calls no model needs no provider: with none, the run goes on and `ctx.chat`
    // answers the resolver's own 503 at its first use, so an agent that does call it fails as before.
    // The agent's `meta.modelCall` picks the chain too: `requireConfigured` stops it at the
    // organisation's own rows, `strict` refuses Workers AI — both the same lazy 503 as no model.
    const modelCall = agent.meta.modelCall
    const strict = modelCall?.privacy === 'strict'
    const resolved = await prelude.resolved
    const requester = await prelude.requester
    const toolScope = requester.scope
    // Who the run acts as: the requester while they still may, else its unit's system actor.
    const actor = runActor(run, requester.actor)
    // What the agent and its tools enqueue is stamped with that actor, as a request's is.
    const actingPlatform = platformActingAs(options.platform, actor)
    // Answers to this run's gated tool calls, read ONCE per attempt and handed to the agent as
    // `ctx.approvals`. The agent never queries for them, so there is one set of approval rules.
    const { approvals, questions }: RunAnswers = await prelude.answers
    const timing = askTiming(cfg, agent.meta.hitl)
    // Keys are claimed per ATTEMPT: across attempts the same key is how a retry finds its work.
    const onceKeys = attemptKeys('once', { orderDerived: agent.meta.pinned === true })
    // Every model call and decision of this attempt goes through ONE meter, which starts from
    // what earlier attempts already spent — the budget is the run's, not the attempt's.
    const meter = await createRunMeter({
      db,
      tenantId,
      runId,
      userId: run.requestedByUserId,
      agentKey: agent.meta.key,
      domain: run.domain,
      // A child's `budget` column is its share of the parent's remainder; the lower cap wins. Above
      // the run, the agent's and its domain's daily caps (overrides included) join the chain.
      budget: chainRunBudget(budgetFor(cfg, agent.meta.budget, run.budget), await prelude.chain),
      spent: prelude.spent,
      billedToPlatform: !(resolved instanceof AiNotConfiguredError) && resolved.billedToPlatform,
      logger,
    })
    spawner = createSpawn({
      db,
      cfg,
      runs: options.platform.runs,
      agents,
      units,
      run,
      meter,
      logger,
      host: { units, contracts },
    })
    const output = await withAgentTrace(
      agent.meta.key,
      {
        tracer,
        tenantId,
        userId: run.requestedByUserId ?? undefined,
        runId,
        tags: ['agent', agent.meta.key],
        metadata: {
          attempt: run.attempt,
          ...(!(resolved instanceof AiNotConfiguredError) && { model: resolved.model }),
          // A child's trace says whose it is: the parent run and the parent's trace.
          ...(run.parentRunId && {
            parent_run_id: run.parentRunId,
            parent_trace_id: traceIdForRun(run.parentRunId),
          }),
        },
        input,
        // A strict run's every span — model calls, tools, decisions — is recorded without content.
        ...(strict && { content: false as const }),
        // Every step of the run joins ONE trace derived from the run id; this span is the
        // step, a child of the root `finishStep` records once the run has settled.
        traceId: traceIdForRun(runId),
        parentSpanId: rootSpanIdForRun(runId),
        spanName: `execute#${options.round ?? 0}`,
        kind: 'span',
      },
      async trace => {
        trace.setAttributes(runConversation(runId))
        // Metered OUTSIDE the trace wrapper, so a call the budget refuses opens no span; recorded
        // outside the meter, so a refused call still shows on the timeline as the failure it was.
        const chat =
          resolved instanceof AiNotConfiguredError
            ? unconfiguredChat(resolved, cfg.AGENT_MAX_OUTPUT_TOKENS)
            : {
                client: withModelCall(
                  abortableChatClient(
                    recordingChatClient(
                      meterChatClient(
                        traceChatClient(
                          resolved.client,
                          trace,
                          { provider: resolved.provider },
                          tracer
                        ),
                        meter
                      ),
                      emit,
                      { invocation: `${options.round ?? 0}.${crypto.randomUUID().slice(0, 8)}` }
                    ),
                    cancel.signal
                  ),
                  modelCall
                ),
                model: resolved.model,
                maxOutputTokens: resolved.maxOutputTokens,
              }
        // The organisation's autonomy limit on this agent (its own row or its unit's), read at
        // every attempt so a change reaches a resumed run too.
        const tenantLimit = await prelude.tenantLimit
        const toolAudit: ToolAuditDeps = {
          db,
          tenantId,
          runId,
          agentKey: agent.meta.key,
          domain: run.domain,
          actorUserId: run.requestedByUserId,
          actor,
          approvals,
          questions,
          fullArgs: cfg.AGENT_AUDIT_FULL_ARGS,
          logger,
        }
        const ctx = withFanout({
          db: asAppDatabase(db),
          cfg: asAppConfig(cfg),
          env,
          platform: actingPlatform,
          units,
          contracts,
          logger: logger.child({ runId, agentKey: agent.meta.key }),
          tracer,
          tenantId,
          runId,
          userId: run.requestedByUserId,
          actor,
          subject: subjectOf(run),
          actAs: run.actAsUserId ? { userId: run.actAsUserId, triggerKey: run.agentKey } : null,
          input,
          emit,
          nudge: (entity, id) => {
            // The agent's own unit's entities only: one unit never invalidates another's screens.
            const problem = unitEntityProblem(run.domain, entity)
            if (problem) throw new Error(`ctx.nudge: ${problem}`)
            nudge(
              realtime,
              realtimeEvent('entity.changed', tenantId, { entity, ...(id && { id }) })
            )
          },
          checkCancelled,
          signal: cancel.signal,
          chat,
          // Built here, at EXECUTE time, from the run's requester — current membership, not
          // a snapshot taken when the run was enqueued. No requester ("system") reads tenant-wide
          // documents only, never an owner's restricted ones.
          // Every execution is in the audit record — written before the handler runs.
          tools: auditedTools(
            await toolsFor('agents', {
              db: asAppDatabase(db),
              cfg: asAppConfig(cfg),
              env,
              platform: actingPlatform,
              units,
              contracts,
              actor,
              scope: toolScope,
              can: requester.can,
              ...(requester.requester
                ? { requester: requester.requester }
                : run.requestedByUserId === null
                  ? // Nobody's doors to ask for a system run: only the units turned off stay out.
                    { unitsOff: await unitsOff(db, tenantId) }
                  : // A requester who lost access settled the run cancelled above; were one to
                    // reach here, their scope would open no unit.
                    {}),
              ...(run.actAsUserId && {
                actAs: { userId: run.actAsUserId, triggerKey: run.agentKey },
              }),
              // Recomputed every attempt, so a resumed run keeps them. Only a person's own input.
              requesterUrls: requesterUrlsForRun(run, input),
            }),
            toolAudit
          ),
          checkpoint: {
            load: () => loadCheckpoint(db, tenantId, runId),
            save: cp => saveCheckpoint(db, tenantId, runId, cp),
          },
          once: async (label, fn, onceOptions) => {
            // Before the record is read: a second call under this key in THIS attempt is a
            // different call, and answering it from the first one's result is the silent bug.
            const key = onceKeys.claim(await effectKey(label, onceOptions?.inputs))
            return runOnce(db, tenantId, runId, key, fn)
          },
          // Not keyed and not scoped: one value per run, replaced by each call, kept by every settle.
          committed: value => recordCommitted(db, tenantId, runId, value),
          journal: {
            ...createTurnJournal(db, tenantId, runId),
            onEvent: loopEventSink(emit),
            // A source rule's 'user' source: the URLs in the input the requester submitted.
            requesterUrls: requesterUrlsForRun(run, input),
            // Always there: a run has somebody to ask, its agent's `approvers`, else the admins.
            questions,
          },
          // Every tool loop, with a journal or without: refused above `maxAutonomy` (or the
          // organisation's limit), or holding the trifecta, before its first turn; under a limit,
          // every write or egress tool the loop runs asks a person first.
          admission: runLoopAdmission(agent.meta, tenantLimit, toolAudit, logger.child({ runId })),
          spawn: (key, agentKey, input) => spawnOf(spawner).spawn(key, agentKey, input),
          approvals,
          interrupt: async ask => {
            // Create-or-read on `(run_id, key)`: the SECOND time this line runs — a resumed or
            // retried attempt re-entering `run()` from the top — it finds the answer.
            const row = await requestInterrupt(db, {
              tenantId,
              runId,
              key: ask.key,
              spec: ask.spec,
              toolCallId: ask.toolCallId ?? null,
              ...timing,
            })
            if (row.status === 'pending') {
              throw new InterruptRequested([
                {
                  key: row.key,
                  spec: row.spec,
                  ...(row.toolCallId ? { toolCallId: row.toolCallId } : {}),
                },
              ])
            }
            if (row.status === 'resolved') {
              return {
                interruptId: row.id,
                status: 'resolved',
                payload: row.payload ?? null,
                resolvedByUserId: row.resolvedByUserId,
              }
            }
            // `cancelled` and `expired` take the same path: nobody is going to answer this, and
            // what that MEANS is the ask's own rejection semantics. `cancel_run` stops the run;
            // everything else hands the refusal back so the agent can try another route.
            if (rejectionFor(row.spec) === 'cancel_run') {
              const payload = (row.payload ?? {}) as { note?: string }
              throw new InterruptDeclinedError(row.id, payload.note)
            }
            return {
              interruptId: row.id,
              status: 'cancelled',
              payload: row.payload ?? null,
              resolvedByUserId: row.resolvedByUserId,
            }
          },
          steering: () => takeSteeringNotes(db, tenantId, runId),
          decide: createDecide({
            db,
            tenantId,
            runId,
            userId: run.requestedByUserId,
            actor,
            agentKey: agent.meta.key,
            modelCall,
            resolve: async engine =>
              resolveDecisions(db, cfg, options.platform, tenantId, {
                ...engine,
                fallbackSystem: await resolvePrompt(
                  db,
                  units,
                  tenantId,
                  DECISIONS_FALLBACK_PROMPT_KEY,
                  {
                    appName: cfg.APP_NAME,
                    tenantName: tenant?.name ?? '',
                  }
                ),
                // Metered like `ctx.chat.client`, but on who pays for the `agent-decide` model.
                wrapChat: (chatClient, chat) =>
                  abortableChatClient(
                    meterChatClient(
                      traceChatClient(
                        chatClient,
                        trace,
                        { provider: chat.provider, name: 'decide' },
                        tracer
                      ),
                      meter,
                      {
                        feature: `agent:${agent.meta.key}:decide`,
                        billedToPlatform: chat.billedToPlatform,
                      }
                    ),
                    cancel.signal
                  ),
              }),
            emit: data => emit({ type: 'decision', data }),
            meter,
          }),
          artifact: async input => {
            const row = await upsertArtifact(db, tenantId, runId, input)
            await emit({
              type: 'artifact',
              data: { artifactId: row.id, key: row.key, kind: row.kind, title: row.title },
            })
            return toAgentArtifact(row)
          },
          prompt: (vars, promptKey) =>
            resolvePrompt(
              db,
              units,
              tenantId,
              promptKey ?? (agent.meta.promptKey as RegistryPromptKey),
              {
                appName: cfg.APP_NAME,
                tenantName: tenant?.name ?? '',
                ...vars,
              }
            ),
          step: (key, label, status, detail) =>
            emit({ type: 'step', data: { key, label, status, ...(detail ? { detail } : {}) } }),
          recordUsage: call => meter.record(call),
        })
        return agent.meta.outputSchema.parse(await agent.run(ctx))
      }
    )
    const settled = await finishRun(db, tenantId, runId, output)
    // The row may have been cancelled from outside during the final write; report what it says.
    const status: AgentRunStatus = settled?.status ?? 'cancelled'
    await emit({ type: 'status', data: { status } })
    return { runId, status }
  } catch (err) {
    // An aborted attempt is a cancel whatever surfaced it — the race's own error, or a provider's
    // abort error, which would otherwise read as a retryable `unavailable`.
    if (err instanceof AgentCancelledError || cancel.signal.aborted) {
      await cancelRun(db, tenantId, runId)
      await expireInterrupts(db, tenantId, runId, realtime)
      await emit({ type: 'status', data: { status: 'cancelled' } })
      return { runId, status: 'cancelled' }
    }
    // Waiting on a child: park with no ask. The child's settle (or the sweeper) wakes this run.
    if (err instanceof ChildRunPending) {
      // Every spawn of this attempt has created its child before the park — a `Promise.all` of
      // spawns rejects on the FIRST, while the others are still being created.
      await spawner?.settled()
      const parked = await parkRun(db, tenantId, runId)
      if (!parked) {
        const current = await getRun(db, tenantId, runId)
        return { runId, status: current?.status ?? 'cancelled' }
      }
      await emit({
        type: 'status',
        data: { status: 'awaiting_input', reason: 'child', childRunId: err.childRunId },
      })
      // A child that settled before the park could not wake us; do it now, as an answer would.
      await wakeParent(db, options.platform.runs, tenantId, runId, realtime)
      return { runId, status: 'awaiting_input' }
    }
    if (err instanceof ChildRunFailedError) {
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          willRetry: false,
          code: err.code,
          details: { childRunId: err.childRunId, childStatus: err.childStatus },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    // Park. **The order below is the safety property**: a row with no parked run
    // simply re-asks on the next attempt, while a parked run with no row is a hang — nothing for
    // anybody to answer and a seven-day `waitForEvent` to sit through. So the rows go first.
    if (err instanceof InterruptRequested) {
      const rows = []
      for (const request of err.requests) {
        rows.push(
          await requestInterrupt(db, {
            tenantId,
            runId,
            key: request.key,
            spec: request.spec,
            toolCallId: request.toolCallId ?? null,
            ...(request.question && { question: request.question }),
            ...askTiming(cfg, agent.meta.hitl),
          })
        )
      }
      // NOT `settle()`: `finishedAt` stays NULL and the checkpoint survives, which is what makes
      // the resumed attempt cheap.
      const parked = await parkRun(db, tenantId, runId)
      if (!parked) {
        // Settled underneath us — cancelled from outside while the gate was being raised. The row
        // is the truth: expire the questions nobody will answer and report what it says.
        await expireInterrupts(db, tenantId, runId, realtime)
        const current = await getRun(db, tenantId, runId)
        return { runId, status: current?.status ?? 'cancelled' }
      }
      const agentTitle = agent.meta.title
      const approverPolicy = agent.meta.approvers ?? 'requester'
      for (const row of rows) {
        await emit({
          type: 'interrupt',
          data: {
            interruptId: row.id,
            key: row.key,
            kind: row.kind,
            message: row.message,
            toolCallId: row.toolCallId,
            expiresAt: row.expiresAt,
          },
        })
        // A re-entered `execute` re-raises the same ask; `claimEffect` is what stops it also
        // re-notifying everybody who was told the first time.
        if (await claimEffect(db, tenantId, runId, `notify:${row.id}`)) {
          try {
            await notifyApprovers(
              db,
              run,
              agentTitle,
              approverPolicy,
              row,
              realtime,
              roleMatrixOf(units),
              { link: askLinkOf(agent.meta, run.input) }
            )
          } catch (notifyErr) {
            logger.warn({ err: notifyErr }, 'agent-run: could not notify approvers')
          }
        }
      }
      await emit({ type: 'status', data: { status: 'awaiting_input' } })
      return { runId, status: 'awaiting_input', interruptIds: rows.map(row => row.id) }
    }
    if (err instanceof InterruptDeclinedError) {
      // A refusal is a STATUS, not a message: `agent_runs.error` stays NULL and the reason lives
      // on the event row, so the UI never renders "this run failed because a person said no".
      await cancelRun(db, tenantId, runId)
      await expireInterrupts(db, tenantId, runId, realtime)
      await emit({ type: 'status', data: { status: 'cancelled', reason: 'rejected' } })
      return { runId, status: 'cancelled' }
    }
    if (err instanceof AgentBudgetExceededError) {
      // A failure with a reason a person can act on (raise the budget, or narrow the input), so it
      // carries the code and the numbers rather than only the sentence.
      logger.warn(
        { limit: err.limit, used: err.used, max: err.max, key: err.key },
        'agent-run: budget exceeded'
      )
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          attempt: run.attempt,
          willRetry: false,
          code: err.code,
          details: {
            limit: err.limit,
            used: err.used,
            max: err.max,
            ...(err.key !== undefined && { key: err.key }),
          },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    if (err instanceof EffectKeyConflictError) {
      // A bug in the agent, not a fault a retry fixes: say which key, and how to fix it.
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          attempt: run.attempt,
          willRetry: false,
          code: err.code,
          details: { primitive: err.primitive, key: err.key },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    if (err instanceof AgentAutonomyExceededError) {
      // Refused before the loop's first turn: nothing ran. A change to the tools, not a fault.
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          attempt: run.attempt,
          willRetry: false,
          code: err.code,
          details: {
            tier: err.assessment.tier,
            maxAutonomy: err.assessment.maxAutonomy,
            raisedBy: err.assessment.raisedBy,
            limitedBy: err.limitedBy,
          },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    if (err instanceof AgentTrifectaError) {
      // Refused before the loop's first turn: nothing ran. A change to the tools, not a fault.
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          attempt: run.attempt,
          willRetry: false,
          code: err.code,
          details: {
            readers: err.assessment.trifecta.readers,
            egress: err.assessment.trifecta.egress,
          },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    if (err instanceof ToolEgressUnansweredError) {
      // Refused while the tools were built: nothing ran. A tool to answer, not a fault.
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          attempt: run.attempt,
          willRetry: false,
          code: err.code,
          details: { tools: err.tools },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    if (err instanceof ToolLoopNotAdmittedError) {
      // Refused before the loop's first turn: its tools were never judged, so none ran. A bug in
      // the agent (it built a loop without `admission: ctx.admission`), not a fault.
      logger.error({ agentKey: run.agentKey }, 'agent-run: refused — a tool loop without admission')
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: { message: err.message, attempt: run.attempt, willRetry: false, code: err.code },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: err.code }
    }
    if (err instanceof ToolLoopExhaustedError) {
      // The same shape as a budget: a reason a person can act on (loosen the policy), not a fault.
      await failRun(db, tenantId, runId, err.message)
      await emit({
        type: 'error',
        data: {
          message: err.message,
          attempt: run.attempt,
          willRetry: false,
          code: ERROR_CODES.agentPolicyExhausted,
          details: { reason: err.reason, turns: err.turns },
        },
      })
      await emit({ type: 'status', data: { status: 'failed' } })
      return { runId, status: 'failed', errorCode: ERROR_CODES.agentPolicyExhausted }
    }
    const message = describeRunError(err)
    // A structured-output failure carries the zod issues: the one thing a person needs to see.
    const details = err instanceof StructuredOutputError ? err.issues : undefined
    if (isRetryableRunError(err) && run.attempt <= EXECUTE_RETRIES) {
      logger.warn({ err, attempt: run.attempt }, 'agent-run: retryable failure, step will retry')
      await emit({ type: 'error', data: { message, attempt: run.attempt, willRetry: true } })
      await settle()
      throw err
    }
    logger.warn({ err, details, attempt: run.attempt }, 'agent-run: failed')
    await failRun(db, tenantId, runId, message)
    await emit({
      type: 'error',
      data: { message, attempt: run.attempt, willRetry: false, ...(details ? { details } : {}) },
    })
    await emit({ type: 'status', data: { status: 'failed' } })
    return { runId, status: 'failed', errorCode: 'agent_failed' }
  } finally {
    cancel.stop()
    // Every exit of the step — a settle, a park, a retry — is a state change its subject hears.
    nudgeSubject(db, realtime, run, roleMatrixOf(units))
    await settle()
    await tracer.flush()
  }
}

/**
 * The last step: settle anything the loop left unsettled, and nudge one last time.
 *
 * **Two arms, and the difference between them matters.** The backstop predicate stays
 * `queued | running` — widening it to `ACTIVE_RUN_STATUSES` would turn every legitimately
 * parked run into a `failed` row. A row that is `awaiting_input` when the WORKFLOW IS ENDING is a
 * different fact: the instance that would have woken it is finishing, so nobody can ever resume it.
 * That is the expiry arm — `cancelled` with **`error` NULL**, because a cancel is a status, not a
 * message, and the reason goes on a `status` event row where the UI can render it as one. The one
 * exception is a park the loop ABANDONED (`MAX_INTERRUPT_ROUNDS`), which arrives with
 * `outcome.status === 'failed'`: a runaway agent is a bug and belongs in the failed bucket with a
 * sentence explaining itself. It is the OUTCOME that says so, never the row.
 *
 * Called twice on the expiry path (once as `expire#N`, once as `finish`) and idempotent: the second
 * call finds a settled row and only nudges.
 */
export async function finishStep(
  db: AgentsDatabase,
  /** Where the last nudges go, and the engine that wakes a parent this run's settle releases. */
  platform: Pick<Platform, 'realtime' | 'runs' | 'telemetry'>,
  logger: Logger,
  params: AgentRunParams,
  outcome: ExecuteOutcome | undefined,
  /**
   * Given ONLY by the workflow's final `finish` step, which records the run's root span
   * (`invoke_agent <key>`) — the expiry arm calls this too, and one root per run is the point.
   * `roles` is the app's role matrix (`roleMatrixOf(units)`): who hears the run's subject change.
   */
  options: {
    cfg?: AgentsConfig
    roles: RoleMatrix<string>
    /**
     * The agent's `meta.modelCall.privacy`, by key. A `strict` agent's settled run loses its tool
     * loop journal (`agent_run_turns`) here, and its root span records no input or output.
     */
    privacyOf?: (agentKey: string) => ModelPrivacy | undefined
    /** The body's round cap, named in the sentence an abandoned run's row records. */
    maxInterruptRounds?: number
  }
): Promise<ExecuteOutcome> {
  const { tenantId, runId } = params
  const { realtime, settle } = createStepRealtime(platform.realtime, logger)
  let row = await getRun(db, tenantId, runId)
  // The workflow is ENDING. A row still parked at this point can never be woken — the instance
  // that would have heard the answer is finishing — so the open asks go either way.
  if (row?.status === 'awaiting_input') await expireInterrupts(db, tenantId, runId, realtime)
  // The one case where a parked row is a FAILURE rather than an expiry: the loop gave up on an
  // agent that kept asking (`MAX_INTERRUPT_ROUNDS`) and said so in the outcome. It is the outcome
  // that decides, never the row's status — never widen the predicate below.
  const abandoned = row?.status === 'awaiting_input' && outcome?.status === 'failed'
  // NOT `ACTIVE_RUN_STATUSES`. A parked run is not a failure, and this list must never grow.
  if (row && (row.status === 'queued' || row.status === 'running' || abandoned)) {
    // The outcome carries a code, never a sentence: every failure `execute#N` settled is already
    // on the row (and so not `queued | running` here). What reaches this arm is a step that
    // exhausted its retries, or the loop's abandonment, whose sentence is written here.
    const message =
      outcome?.errorCode === 'agent_interrupt_rounds_exceeded'
        ? `The agent asked for input more than ${options.maxInterruptRounds ?? MAX_INTERRUPT_ROUNDS} times without finishing`
        : 'The agent run did not complete (execute step exhausted its retries)'
    row = (await failRun(db, tenantId, runId, message)) ?? row
    const emit = await createEmitter(db, params, realtime, logger)
    await emit({ type: 'error', data: { message, willRetry: false } })
    await emit({ type: 'status', data: { status: 'failed' } })
  } else if (row && row.status === 'awaiting_input') {
    row = (await cancelRun(db, tenantId, runId)) ?? row
    const emit = await createEmitter(db, params, realtime, logger)
    await emit({ type: 'status', data: { status: 'cancelled', reason: 'expired' } })
  }
  nudgeRun(realtime, tenantId, runId)
  if (row) nudgeSubject(db, realtime, row, options.roles)
  if (row && !isRunActive(row.status)) {
    // A run that did not succeed takes its active children with it; one that did has none left.
    if (row.status !== 'succeeded')
      await cancelChildren(db, platform.runs, tenantId, runId, options.roles, realtime)
    // A child's settle is what wakes the parent parked on it.
    if (row.parentRunId) await wakeParent(db, platform.runs, tenantId, row.parentRunId, realtime)
  }
  await settle()
  const strict = row ? options.privacyOf?.(row.agentKey) === 'strict' : false
  // A strict run keeps its transcript only while it may still resume: a settled one never will.
  if (row && strict && !isRunActive(row.status)) {
    await db
      .delete(agentRunTurns)
      .where(and(eq(agentRunTurns.tenantId, tenantId), eq(agentRunTurns.runId, runId)))
  }
  if (options.cfg && row) {
    await recordRunRoot(db, options.cfg, logger, row, platform.telemetry, { strict })
  }
  const status = row?.status ?? outcome?.status ?? 'failed'
  return {
    runId,
    status,
    ...(status === 'failed' ? { errorCode: outcome?.errorCode ?? 'agent_failed' } : {}),
  }
}

/**
 * The run's root span: `invoke_agent <key>` from the first claim to now, with the run's
 * input and output, an error status when it failed, and the settled status as an attribute. Its id
 * is derived from the run id, so the `execute#N` spans every earlier step recorded — each in its
 * own Worker invocation — already point at it. The app's telemetry sees it as an `agent-run` span.
 * Never throws: a trace is not worth a failed step.
 */
export async function recordRunRoot(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  logger: Logger,
  run: {
    id: string
    tenantId: string
    agentKey: string
    status: AgentRunStatus
    input: unknown
    output: unknown
    error: string | null
    requestedByUserId: string | null
    startedAt: Date | null
    createdAt: Date
    attempt: number
  },
  telemetry?: Telemetry | null,
  /** `strict`: the run's root records no input or output (a strict agent's). */
  options: { strict?: boolean } = {}
): Promise<void> {
  try {
    const tracer = tracerFor(cfg, {
      logger,
      store: databaseSpanStore(db),
      telemetry,
      db: () => db,
      origin: { kind: 'agent-run' },
    })
    if (!tracer.enabled) return
    const root = tracer.startTrace({
      name: run.agentKey,
      tenantId: run.tenantId,
      userId: run.requestedByUserId ?? undefined,
      runId: run.id,
      tags: ['agent', run.agentKey],
      metadata: { status: run.status, attempts: run.attempt },
      input: run.input,
      ...(options.strict && { content: false as const }),
      traceId: traceIdForRun(run.id),
      spanId: rootSpanIdForRun(run.id),
      startTime: run.startedAt ?? run.createdAt,
    })
    root.setAttributes(runConversation(run.id))
    root.end(
      run.status === 'failed'
        ? { error: run.error ?? 'The agent run failed' }
        : { output: run.output ?? undefined }
    )
    await tracer.flush()
  } catch (err) {
    logger.warn({ err, runId: run.id }, 'agent-run: could not record the trace root')
  }
}
