/**
 * `agent_runs` lifecycle service:
 *   enqueueRun  — validate input → the tenant is active (403 `tenant_suspended`) → (an active
 *                 run already holds this run's exclusive SLOT — the tenant for an `exclusive`
 *                 agent, or the caller's `concurrencyKey`? return it, `deduplicated`) → the tenant's active-run cap (429 `agent_runs_limit`) and daily
 *                 spend (429 `ai_budget_exceeded`) → insert `queued` with the slot (the partial
 *                 unique index rejects a second active run in it → the existing one) →
 *                 `runs.create({ id: runId })` → store `instanceId`. No run engine →
 *                 `AgentRunsNotConfiguredError` (503) BEFORE any write. An `idempotencyKey` derives
 *                 the run id from (tenant, agent, key), so a second call — a redelivered job —
 *                 answers the run the first one started, whatever its status, `deduplicated`.
 *   enqueueRunBatch — up to `AGENT_RUN_BATCH_MAX` inputs of ONE non-exclusive agent, one
 *                 multi-row insert sharing a `batch_id`, one `createBatch()`; when that call fails,
 *                 each instance is created on its own so only the inputs that really cannot start
 *                 are marked failed.
 *   claimRun    — `UPDATE … SET running, attempt+1 WHERE status IN (queued,running) RETURNING`:
 *                 the row is the idempotency gate; a retried step re-claims, a settled row is a no-op.
 *   requestCancel — queued → `cancelled` outright; running → `cancelRequestedAt` (the run polls).
 *   reconcileRun — on read: an active row whose instance is `not_found|errored|terminated|complete`
 *                 is stale → settle it. `not_found` is an ANSWER, not an error; no engine → no-op.
 *                 A caller with the run's log in hand passes `lastEventAt` and a recent row skips
 *                 the subrequest entirely — see RECONCILE_LIVENESS_MS.
 *   appendEvent — durable progress row + `entity.changed { entity: 'agent-run' }` nudge.
 *   loadCheckpoint / saveCheckpoint — the tool loop's resume point on `agent_runs.checkpoint`, so a
 *                 retried `execute` continues the conversation instead of replaying it. Cleared by
 *                 `settle`; an unparseable value reads as "no checkpoint", never as a failure.
 *   runOnce     — the durable-effect key (`agent_run_effects`): work that must not repeat across
 *                 attempts (an ingest, a ledger write) runs once and replays its recorded result.
 * Every query carries the tenant predicate; `runId` alone is never trusted.
 */

import {
  parseToolLoopCheckpoint,
  type ToolLoopCheckpoint,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  AgentKey,
  AgentRun,
  AgentRunEvent,
  AgentRunEventType,
  RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import {
  ACTIVE_RUN_STATUSES,
  AGENT_RESUME_EVENT,
  CLAIMABLE_RUN_STATUSES,
  isRunActive,
} from '@rocketflare/kit-contracts/registry/agents'
import { isUniqueViolation, type KitDatabase, rows } from '@rocketflare/kit-core/db/client'
import { started } from '@rocketflare/kit-core/db/internal/in-order'
import {
  ApiError,
  BadRequestError,
  ForbiddenError,
  ServiceUnavailableError,
  ValidationError,
} from '@rocketflare/kit-core/http/errors'
import { traceIdForRun } from '@rocketflare/kit-core/observability/internal/trace-ids'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  DomainUnavailableError,
  unitPlacement,
} from '@rocketflare/kit-core/org/internal/domain-settings'
import { type TenantStatus, tenantStatusOf } from '@rocketflare/kit-core/org/internal/tenant-status'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { PersonActor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { RoleMatrix } from '@rocketflare/kit-core/permissions/roles'
import type { RunEngine, RunStatus } from '@rocketflare/kit-core/platform/types'
import {
  nudge,
  type Realtime,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import { tenants } from '@rocketflare/kit-core/schema'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { assertChainCapacity, resolveBudgetChain } from '../../budgets/budgets'
import { assertTenantDailyBudget } from '../../budgets/internal/meter'
import type { AgentsConfig } from '../../config'
import { type AgentDirectory, agentOf } from '../../definition'
import { recordRunSettled } from '../../governance/audit'
import type { AgentsDatabase } from '../../internal/database'
import { TIMEOUT_REJECTION_NOTE } from '../../interrupts/internal/hitl'
import {
  expireInterrupts,
  listInterrupts,
  resolveInterrupt,
} from '../../interrupts/internal/interrupts'
import {
  type AgentRunEventRow,
  type AgentRunInterruptRow,
  type AgentRunRow,
  agentRunEffects,
  agentRunEvents,
  agentRuns,
} from '../../schema'
import { runActor } from '../run-actor'
import { nudgeSubject, subjectColumns, subjectOf } from './subject'

/** `{ runId, tenantId }` — everything else is re-read from the row (a retry must not trust a message). */
export interface AgentRunParams {
  runId: string
  tenantId: string
}

/**
 * The run engine as this service uses it: the platform's `runs` (`platform/types.ts`), typed by the
 * agent run's params. `null` where the deployment has none — starting a run is then a 503, and
 * every best-effort call on an instance is skipped. The test `RecordingWorkflow` satisfies it.
 */
export type AgentRunEngine = RunEngine<AgentRunParams>

/** 503 `agent_runs_not_configured`: the Workflow binding is missing from the toml. */
export class AgentRunsNotConfiguredError extends ServiceUnavailableError {
  constructor() {
    super(
      'Agent runs are not configured: add [[workflows]] binding = "AGENT_RUN_WORKFLOW" to apps/web/wrangler*.toml and run `pnpm types`',
      ERROR_CODES.agentRunsNotConfigured
    )
    this.name = 'AgentRunsNotConfiguredError'
  }
}

/** Thrown inside a run when `cancelRequestedAt` is set. A TYPE, so no message can reclassify it. */
export class AgentCancelledError extends Error {
  constructor() {
    super('Agent run cancelled')
    this.name = 'AgentCancelledError'
  }
}

/** `meta.version`, `1` when the agent declares none. */
export function agentVersionOf(meta: { version?: number }): number {
  return meta.version ?? 1
}

export function toAgentRun(row: AgentRunRow): AgentRun {
  return {
    id: row.id,
    tenantId: row.tenantId,
    agentKey: row.agentKey,
    status: row.status,
    input: row.input,
    output: row.output ?? null,
    error: row.error,
    committed: row.committed ?? null,
    requestedByUserId: row.requestedByUserId,
    instanceId: row.instanceId,
    attempt: row.attempt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    cancelRequestedAt: row.cancelRequestedAt,
    createdAt: row.createdAt,
    exclusive: row.concurrencyKey !== null,
    batchId: row.batchId,
    triggerEvent: row.triggerEvent,
    triggerEventId: row.triggerEventId,
    agentVersion: row.agentVersion,
    workerVersionId: row.workerVersionId,
    parentRunId: row.parentRunId,
    domain: row.domain,
    visibility: row.visibility,
    subject: subjectOf(row),
  }
}

export function toAgentRunEvent(row: AgentRunEventRow): AgentRunEvent {
  return { id: row.id, runId: row.runId, seq: row.seq, type: row.type, data: row.data, at: row.at }
}

/**
 * The three status lists diverge on purpose, and collapsing them back into one is how
 * a parked run gets claimed by nobody or failed by the backstop:
 *
 * - `ACTIVE` ({@link ACTIVE_RUN_STATUSES}, incl. `awaiting_input`) — "still owes an answer": the
 *   exclusive partial unique index, `findActiveRun`, `settle()` and `saveCheckpoint`. A parked run
 *   is still *the* active run for its agent, and it must remain cancellable.
 * - `CLAIMABLE` ({@link CLAIMABLE_RUN_STATUSES}) — `claimRun` ONLY. A parked row is not claimable;
 *   the resolve route flips it back to `running` before it nudges, so **the answer is the
 *   transition** and by the time any claim runs the row is `running` again.
 * - `finishStep`'s backstop keeps its own inline `queued|running` (in `runtime.ts`), because
 *   widening THAT one turns every legitimately parked run into a `failed` row.
 */
const ACTIVE = ACTIVE_RUN_STATUSES
const CLAIMABLE = CLAIMABLE_RUN_STATUSES

export async function getRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentRunRow | null> {
  const row = await db.query.agentRuns.findFirst({
    where: and(eq(agentRuns.id, runId), eq(agentRuns.tenantId, tenantId)),
  })
  return row ?? null
}

/** The active run holding an exclusive slot (`''` = the agent's tenant-wide one), if any. */
export async function findActiveRun(
  db: AgentsDatabase,
  tenantId: string,
  agentKey: AgentKey,
  concurrencyKey = ''
): Promise<AgentRunRow | null> {
  const row = await db.query.agentRuns.findFirst({
    where: and(
      eq(agentRuns.tenantId, tenantId),
      eq(agentRuns.agentKey, agentKey),
      eq(agentRuns.concurrencyKey, concurrencyKey),
      inArray(agentRuns.status, [...ACTIVE])
    ),
  })
  return row ?? null
}

export interface EnqueueRunInput {
  /** The app's agents (`registry.ts` `agentDirectory`): the definition, and the unit it is stamped with. */
  agents: AgentDirectory
  /** The app's units (`kit.units`): whether the agent's unit is on here, and its spend caps. */
  units: readonly CoreUnit[]
  tenantId: string
  agentKey: AgentKey
  input: unknown
  userId: string | null
  realtime?: Realtime
  /**
   * The exclusive slot, narrowed: at most one ACTIVE run per (tenant, agent, key), whatever the
   * agent's `exclusive` flag says. Omitted, an `exclusive` agent holds ONE slot per tenant and a
   * non-exclusive one none — it runs freely.
   */
  concurrencyKey?: string
  /**
   * At most one run EVER per (tenant, agent, key) — not just one active one. The run id is derived
   * from the three (`idempotentRunId`), so the primary key is the gate: a second call returns the
   * first call's run, settled or not, with `deduplicated: true`. What a background caller passes
   * so a redelivered message cannot start the same work twice.
   */
  idempotencyKey?: string
  /** The plugin event that started the run, stored as `trigger_event` / `trigger_event_id`. */
  trigger?: { event: string; eventId: string }
  /** The person the run acts as on integrations (`AgentEventTrigger.actAs`); never a requester. */
  actAsUserId?: string | null
  /**
   * The person named by `userId` typed `input` (the API routes only) — `input_from_requester`, which
   * makes the URLs in it `ToolCtx.requesterUrls`. Never set from a plugin or an event.
   */
  inputFromRequester?: boolean
  /**
   * The run spawning this one (`ctx.spawn`). A child holds no exclusive slot — its parent is what
   * the slot protects — and is left out of the runs list.
   */
  parentRunId?: string
  /** A cap below the agent's own `meta.budget`: a child's share of its parent's remainder. */
  budget?: { maxTokens?: number; maxCostUsd?: number }
  /**
   * The record the run is about (`runSubjectSchema`, validated by the caller's contract). A label:
   * stored, listed by and nudged on each state change, to the people who may see the run. It does
   * not narrow the exclusive slot — pass `concurrencyKey: \`${type}:${id}\`` for one active run of
   * this agent per record.
   */
  subject?: RunSubject | null
}

export interface EnqueueRunResult {
  run: AgentRunRow
  /**
   * An active run already held this run's exclusive slot; `run` is THAT run. Never true for a
   * non-exclusive agent enqueued without a `concurrencyKey`: it holds no slot, so every enqueue
   * is a run of its own.
   */
  deduplicated: boolean
}

/** 429 `agent_runs_limit`: the tenant has `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` runs active already. */
export class AgentRunsLimitError extends ApiError {
  constructor(active: number, max: number, tenantId = '') {
    super(
      429,
      `This organisation already has ${active} agent runs queued, running or waiting (the limit is ${max})`,
      ERROR_CODES.agentRunsLimit,
      { scope: 'tenant', key: tenantId, limit: max, spent: active, active, max }
    )
    this.name = 'AgentRunsLimitError'
  }
}

/** 400 `agent_exclusive`: a batch names an agent that runs one at a time. */
export class AgentExclusiveError extends BadRequestError {
  constructor(agentKey: AgentKey) {
    super(
      `${agentKey} is exclusive — one run at a time per organisation — so it cannot be batched`,
      ERROR_CODES.agentExclusive,
      { agentKey }
    )
    this.name = 'AgentExclusiveError'
  }
}

/**
 * The run id an `idempotencyKey` stands for: SHA-256 of (tenant, agent, key), shaped as a version-8
 * UUID. Deterministic, so the same three always name the same row and the same Workflow instance.
 */
export async function idempotentRunId(
  tenantId: string,
  agentKey: string,
  idempotencyKey: string
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`agent-run\u0000${tenantId}\u0000${agentKey}\u0000${idempotencyKey}`)
  )
  const bytes = new Uint8Array(digest).slice(0, 16)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** `create()` answered that the instance is there already — a retry of a call that half-landed. */
function isInstanceExistsError(err: unknown): boolean {
  return /already.?exists/i.test(errorMessage(err))
}

/** Runs the tenant has queued, running or parked — what the concurrency cap counts. */
export async function countActiveRuns(db: AgentsDatabase, tenantId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), inArray(agentRuns.status, [...ACTIVE])))
  return row?.n ?? 0
}

/**
 * A suspended organisation starts no runs, whoever asks — a route, a plugin, an event trigger.
 * 403 `tenant_suspended`, the refusal its members get at sign-in; a missing tenant reads the same.
 */
export async function assertTenantActive(db: KitDatabase, tenantId: string): Promise<void> {
  refuseUnlessActive(await tenantStatusOf(db, tenantId))
}

/** The refusal {@link assertTenantActive} makes, over a status already read. */
function refuseUnlessActive(tenant: TenantStatus | null): void {
  if (tenant?.status !== 'active') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }
}

/**
 * The gates every enqueue passes, as a chain (`budgets/budgets.ts`): the agent's and then its
 * domain's caps where any is set (active runs, counting the runs this call would ADD, then spend
 * today), then the two tenant-wide ones — the active-run cap and the daily agent spend. All are
 * counted then inserted, not locked — a burst of simultaneous requests can overshoot a cap by a
 * few, which is fine for a brake.
 */
async function assertCapacity(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  agents: AgentDirectory,
  units: readonly CoreUnit[],
  tenantId: string,
  agentKey: AgentKey,
  adding: number
) {
  // The tenant-wide reads do not depend on the chain: started with it, judged after its levels.
  const tenantActive = started(countActiveRuns(db, tenantId))
  const tenantSpend = started(assertTenantDailyBudget(db, cfg, tenantId))
  const chain = await resolveBudgetChain(db, cfg, agents, units, tenantId, agentKey)
  await assertChainCapacity(db, chain, tenantId, adding, async () => {
    const active = await tenantActive
    if (active + adding > cfg.AGENT_MAX_ACTIVE_RUNS_PER_TENANT) {
      throw new AgentRunsLimitError(active, cfg.AGENT_MAX_ACTIVE_RUNS_PER_TENANT, tenantId)
    }
    await tenantSpend
  })
}

/**
 * Validate → (exclusive: return the active run) → capacity → insert `queued` → create the Workflow
 * instance (id = run id) → store `instanceId`. A `create()` failure marks the row `failed`
 * (visible, releases the exclusive slot) and rethrows.
 *
 * An exclusive agent's active run is looked for BEFORE the capacity check, so asking again for a
 * run that is already going is never a 429; the unique index still decides a genuine race.
 *
 * With an `idempotencyKey` the derived run's row is looked for first of all (after validation), and
 * a hit is the answer. A hit still `queued` with no instance — the caller that inserted it died
 * before `create()`, or is mid-call — gets its instance created here; "already exists" counts as
 * started. A `create()` failure DELETES an idempotent row instead of failing it, because a failed
 * row under the derived id would answer every retry with "deduplicated" and the work would never run.
 */
export async function enqueueRun(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  runs: AgentRunEngine | null,
  input: EnqueueRunInput
): Promise<EnqueueRunResult> {
  if (!runs) throw new AgentRunsNotConfiguredError()
  const agent = agentOf(input.agents, input.agentKey)
  const parsed = agent.meta.inputSchema.safeParse(input.input)
  if (!parsed.success) throw new ValidationError(parsed.error.issues, 'Invalid agent input')
  const concurrencyKey = input.parentRunId
    ? (input.concurrencyKey ?? null)
    : (input.concurrencyKey ?? (agent.meta.exclusive ? '' : null))
  const runId = input.idempotencyKey
    ? await idempotentRunId(input.tenantId, input.agentKey, input.idempotencyKey)
    : crypto.randomUUID()
  const unitId = input.agents.unitOf(input.agentKey)

  // Four reads that do not depend on each other, started together and judged in the order the
  // gates have always run: the tenant is active, the unit is on, then the idempotent hit, then the
  // slot's active run. The status and the unit's settings come from the invocation's memo.
  const [tenant, placement, idempotentHit, activeInSlot] = await Promise.all([
    tenantStatusOf(db, input.tenantId),
    unitPlacement(db, input.units, input.tenantId, unitId),
    input.idempotencyKey ? getRun(db, input.tenantId, runId) : null,
    concurrencyKey !== null
      ? findActiveRun(db, input.tenantId, input.agentKey, concurrencyKey)
      : null,
  ])
  refuseUnlessActive(tenant)
  if (!placement.enabled) throw new DomainUnavailableError(unitId)
  if (idempotentHit) {
    return {
      run: await ensureInstance(db, runs, idempotentHit, input.tenantId),
      deduplicated: true,
    }
  }
  if (activeInSlot) return { run: activeInSlot, deduplicated: true }
  await assertCapacity(db, cfg, input.agents, input.units, input.tenantId, input.agentKey, 1)

  let row: AgentRunRow | undefined
  try {
    ;[row] = await db
      .insert(agentRuns)
      .values({
        // Minted here rather than by the column default so the trace id — derived from it —
        // is on the row from the first write.
        id: runId,
        traceId: traceIdForRun(runId),
        tenantId: input.tenantId,
        agentKey: input.agentKey,
        status: 'queued',
        // The slot, on the row so the partial unique index can read it: NULL (a non-exclusive
        // agent, no key) sits outside the predicate, and its enqueue never deduplicates.
        concurrencyKey,
        input: parsed.data,
        requestedByUserId: input.userId,
        inputFromRequester: input.inputFromRequester === true && input.userId !== null,
        agentVersion: agentVersionOf(agent.meta),
        domain: input.agents.unitOf(input.agentKey),
        visibility: placement.visibility,
        parentRunId: input.parentRunId ?? null,
        budget: input.budget ?? null,
        ...subjectColumns(input.subject),
        actAsUserId: input.actAsUserId ?? null,
        ...(input.trigger && {
          triggerEvent: input.trigger.event,
          triggerEventId: input.trigger.eventId,
        }),
      })
      .returning()
  } catch (err) {
    if (!isUniqueViolation(err)) throw err
    if (input.idempotencyKey) {
      // A concurrent call with the same key inserted first — its row is the answer.
      const same = await getRun(db, input.tenantId, runId)
      if (same) return { run: same, deduplicated: true }
    }
    if (concurrencyKey === null) throw err
    const existing = await findActiveRun(db, input.tenantId, input.agentKey, concurrencyKey)
    if (!existing) throw err // the slot freed between the insert and the read — a retry will win
    return { run: existing, deduplicated: true }
  }
  if (!row) throw new Error('agent_runs: insert returned no row')

  try {
    const instance = await runs.create({
      id: row.id,
      params: { runId: row.id, tenantId: input.tenantId },
    })
    row = (await storeInstanceId(db, input.tenantId, row.id, instance.id)) ?? row
  } catch (err) {
    if (input.idempotencyKey && isInstanceExistsError(err)) {
      row = (await storeInstanceId(db, input.tenantId, row.id, row.id)) ?? row
    } else if (input.idempotencyKey) {
      // Leave nothing under the derived id, so the caller's retry starts the run afresh.
      await db
        .delete(agentRuns)
        .where(and(eq(agentRuns.id, row.id), eq(agentRuns.tenantId, input.tenantId)))
      throw err
    } else {
      await failRun(
        db,
        input.tenantId,
        row.id,
        `Could not start the workflow: ${errorMessage(err)}`
      )
      throw err
    }
  }
  nudgeRun(input.realtime, input.tenantId, row.id)
  nudgeSubject(db, input.realtime, row, roleMatrixOf(input.units))
  return { run: row, deduplicated: false }
}

/**
 * An idempotent hit that never got its instance (`queued`, no `instanceId`): create it now. The id
 * is the run id, so a racing creator makes the platform answer "already exists", which is success.
 */
async function ensureInstance(
  db: AgentsDatabase,
  runs: AgentRunEngine,
  row: AgentRunRow,
  tenantId: string
): Promise<AgentRunRow> {
  if (row.instanceId || row.status !== 'queued') return row
  let instanceId = row.id
  try {
    instanceId = (await runs.create({ id: row.id, params: { runId: row.id, tenantId } })).id
  } catch (err) {
    if (!isInstanceExistsError(err)) throw err
  }
  return (await storeInstanceId(db, tenantId, row.id, instanceId)) ?? row
}

async function storeInstanceId(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  instanceId: string
): Promise<AgentRunRow | undefined> {
  const [updated] = await db
    .update(agentRuns)
    .set({ instanceId })
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.tenantId, tenantId)))
    .returning()
  return updated
}

export interface EnqueueBatchInput {
  /** As `EnqueueRunInput.agents`. */
  agents: AgentDirectory
  /** As `EnqueueRunInput.units`. */
  units: readonly CoreUnit[]
  tenantId: string
  agentKey: AgentKey
  inputs: unknown[]
  userId: string | null
  realtime?: Realtime
  /** As `EnqueueRunInput.inputFromRequester`. */
  inputFromRequester?: boolean
}

/** One input's fate — `row` whenever a row exists, `error` whenever it did not start. */
export interface EnqueueBatchItem {
  index: number
  row: AgentRunRow | null
  error: { code: string; message: string; details?: unknown } | null
}

export interface EnqueueBatchResult {
  batchId: string
  items: EnqueueBatchItem[]
}

/**
 * Many runs of ONE non-exclusive agent. The order of the gates is the contract:
 *
 * 1. no binding → 503; an exclusive agent → 400 `agent_exclusive` (it can only ever run one)
 * 2. every input is validated against the agent's schema; an invalid one is an item error with no
 *    row, and the rest carry on
 * 3. capacity for the VALID inputs only → 429 for the whole batch (never half a batch)
 * 4. ONE multi-row insert, all sharing a fresh `batch_id`
 * 5. ONE `createBatch()`. It is all or nothing, so when it throws each instance is created on its
 *    own — an instance that already exists counts as started (a retry of a call that half-landed),
 *    and only the rows whose `create()` really fails are settled `failed`
 */
export async function enqueueRunBatch(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  runs: AgentRunEngine | null,
  input: EnqueueBatchInput
): Promise<EnqueueBatchResult> {
  if (!runs) throw new AgentRunsNotConfiguredError()
  const agent = agentOf(input.agents, input.agentKey)
  if (agent.meta.exclusive) throw new AgentExclusiveError(input.agentKey)

  const batchId = crypto.randomUUID()
  const items: EnqueueBatchItem[] = []
  const valid: { index: number; data: unknown }[] = []
  input.inputs.forEach((raw, index) => {
    const parsed = agent.meta.inputSchema.safeParse(raw)
    if (parsed.success) valid.push({ index, data: parsed.data })
    else {
      items.push({
        index,
        row: null,
        error: {
          code: ERROR_CODES.validationFailed,
          message: 'Invalid agent input',
          details: parsed.error.issues,
        },
      })
    }
  })
  if (valid.length === 0) return { batchId, items }
  const unitId = input.agents.unitOf(input.agentKey)
  const [tenant, placement] = await Promise.all([
    tenantStatusOf(db, input.tenantId),
    unitPlacement(db, input.units, input.tenantId, unitId),
  ])
  refuseUnlessActive(tenant)
  if (!placement.enabled) throw new DomainUnavailableError(unitId)
  await assertCapacity(
    db,
    cfg,
    input.agents,
    input.units,
    input.tenantId,
    input.agentKey,
    valid.length
  )

  const ids = valid.map(() => crypto.randomUUID())
  const inserted = await db
    .insert(agentRuns)
    .values(
      valid.map((v, i) => ({
        id: ids[i] as string,
        traceId: traceIdForRun(ids[i] as string),
        tenantId: input.tenantId,
        agentKey: input.agentKey,
        status: 'queued' as const,
        input: v.data,
        requestedByUserId: input.userId,
        inputFromRequester: input.inputFromRequester === true && input.userId !== null,
        agentVersion: agentVersionOf(agent.meta),
        domain: input.agents.unitOf(input.agentKey),
        visibility: placement.visibility,
        batchId,
      }))
    )
    .returning()
  // Matched by the ids minted above, not by position: nothing promises `RETURNING`'s order.
  const byId = new Map(inserted.map(row => [row.id, row]))
  const rowsInOrder = valid.map((v, i) => {
    const row = byId.get(ids[i] as string)
    if (!row) throw new Error('agent_runs: batch insert returned fewer rows than it was given')
    return { index: v.index, row }
  })

  const params = (row: AgentRunRow) => ({
    id: row.id,
    params: { runId: row.id, tenantId: input.tenantId },
  })
  let started: Map<string, string> | null = null
  if (runs.createBatch) {
    try {
      const instances = await runs.createBatch(rowsInOrder.map(e => params(e.row)))
      started = new Map(rowsInOrder.map((e, i) => [e.row.id, instances[i]?.id ?? e.row.id]))
    } catch {
      // All or nothing: find out which ones cannot start, one at a time, below.
    }
  }

  for (const entry of rowsInOrder) {
    let instanceId = started?.get(entry.row.id)
    let failure: string | null = null
    if (!instanceId) {
      try {
        instanceId = (await runs.create(params(entry.row))).id
      } catch (err) {
        if (isInstanceExistsError(err)) instanceId = entry.row.id
        else failure = errorMessage(err)
      }
    }
    if (instanceId) {
      const row = (await storeInstanceId(db, input.tenantId, entry.row.id, instanceId)) ?? entry.row
      items.push({ index: entry.index, row, error: null })
      nudgeRun(input.realtime, input.tenantId, row.id)
      continue
    }
    const message = `Could not start the workflow: ${failure}`
    const row = (await failRun(db, input.tenantId, entry.row.id, message)) ?? entry.row
    items.push({
      index: entry.index,
      row,
      error: { code: 'workflow_create_failed', message: message.slice(0, 500) },
    })
  }
  items.sort((a, b) => a.index - b.index)
  return { batchId, items }
}

/**
 * The claim: queued|running → running, `attempt + 1`, `startedAt` kept from the first claim.
 * Returns the row, or null when it is already terminal (cancelled while queued, or settled by an
 * earlier attempt) — the caller skips.
 */
export async function claimRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentRunRow | null> {
  const [row] = await db
    .update(agentRuns)
    .set({
      status: 'running',
      startedAt: sql`coalesce(${agentRuns.startedAt}, now())`,
      attempt: sql`${agentRuns.attempt} + 1`,
    })
    .where(
      and(
        eq(agentRuns.id, runId),
        eq(agentRuns.tenantId, tenantId),
        inArray(agentRuns.status, [...CLAIMABLE])
      )
    )
    .returning()
  return row ?? null
}

/**
 * Terminal transitions only ever apply to an ACTIVE row — a settled run is never rewritten. Every
 * lifecycle timestamp is the DATABASE clock (`now()`), like `startedAt` in `claimRun`: a Workflow
 * isolate's `Date` can sit behind Postgres, and `finishedAt < startedAt` is not a row we want.
 */
/**
 * Who settles a run, for its `run.settled` row: a person who cancelled it, or `null` for the run
 * engine itself — recorded as the run's unit, on behalf of its requester (`runActor`).
 */
export type RunSettler = PersonActor | null

async function settle(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  patch: Partial<Pick<AgentRunRow, 'status' | 'output' | 'error'>>,
  settledBy: RunSettler
): Promise<AgentRunRow | null> {
  // The settle and its audit row commit together: a settled run is never missing from the record.
  return db.transaction(async tx => {
    const [row] = await tx
      .update(agentRuns)
      // The checkpoint is scratch space for a retry, so a settled run drops it: nothing will
      // resume, and a verbatim model transcript should not sit in the table for the life of the row.
      .set({ ...patch, finishedAt: sql`now()`, checkpoint: null })
      .where(
        and(
          eq(agentRuns.id, runId),
          eq(agentRuns.tenantId, tenantId),
          inArray(agentRuns.status, [...ACTIVE])
        )
      )
      .returning()
    if (row) await recordRunSettled(tx, row, settledBy ?? runActor(row, undefined))
    return row ?? null
  })
}

/** Settle `succeeded`, recorded as the run engine (`RunSettler`). */
export function finishRun(db: AgentsDatabase, tenantId: string, runId: string, output: unknown) {
  return settle(db, tenantId, runId, { status: 'succeeded', output, error: null }, null)
}

/** Settle `failed`, recorded as the run engine (`RunSettler`). */
export function failRun(db: AgentsDatabase, tenantId: string, runId: string, error: string) {
  return settle(db, tenantId, runId, { status: 'failed', error: error.slice(0, 2000) }, null)
}

/** Settle `cancelled`: by the person who cancelled it, or `null` for the run engine. */
export function cancelRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  settledBy: RunSettler = null
) {
  return settle(db, tenantId, runId, { status: 'cancelled', error: null }, settledBy)
}

/**
 * Park a run on a human decision: `running → awaiting_input`.
 *
 * **This is deliberately NOT `settle()`** — `finishedAt` stays NULL and, above all, **the
 * checkpoint survives**, which is the entire reason a resume is cheap: the resumed `execute` step
 * picks the transcript back up at the turn that asked instead of replaying and re-paying for every
 * turn before it. `settle()` nulls the checkpoint, because for a terminal run it is scratch space.
 *
 * Returns null when the row was not `running` — cancelled from outside while the step was raising,
 * most likely — and the caller reports what the row says rather than what it intended.
 */
export async function parkRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentRunRow | null> {
  const [row] = await db
    .update(agentRuns)
    .set({ status: 'awaiting_input' })
    .where(
      and(
        eq(agentRuns.id, runId),
        eq(agentRuns.tenantId, tenantId),
        eq(agentRuns.status, 'running')
      )
    )
    .returning()
  return row ?? null
}

/**
 * Un-park a run: `awaiting_input → running`, compare-and-set. **The answer IS the transition**:
 * the resolve route calls this BEFORE it nudges or restarts the instance, which is
 * what lets `claimRun` keep its narrow `queued|running` predicate — a restarted instance's `claim`
 * step finds a `running` row because somebody answered, and finds nothing when nobody did.
 *
 * Null means the row was not parked: 409 `run_not_awaiting_input`.
 */
export async function resumeRun(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentRunRow | null> {
  const [row] = await db
    .update(agentRuns)
    .set({ status: 'running' })
    .where(
      and(
        eq(agentRuns.id, runId),
        eq(agentRuns.tenantId, tenantId),
        eq(agentRuns.status, 'awaiting_input')
      )
    )
    .returning()
  return row ?? null
}

/**
 * Ask a run to stop. Queued → `cancelled` at once (the claim then finds nothing). Running → set
 * the flag; the run's `checkCancelled()` sees it between turns (a step in flight finishes).
 * Terminal → unchanged. Returns the row as it now is, or null if unknown in this tenant.
 */
/**
 * Cancel a run, escalating on the second ask.
 *
 * - `queued` → `cancelled` outright (nothing is executing yet).
 * - `running`, first ask → set `cancelRequestedAt`; the run polls it between turns and settles
 *   itself, which is the graceful path (the transcript and events stay coherent).
 * - `running`, asked AGAIN → **force**: terminate the Workflow instance and settle the row here.
 *   Cooperative cancellation only works while something is still polling, and a run whose model
 *   call hangs, whose instance was orphaned (a `wrangler dev` restart) or whose step died between
 *   polls would otherwise sit in `running` with "Cancelling…" forever, with no way out short of
 *   SQL. The second click is the way out; a terminate failure (already gone, no binding) does not
 *   stop the row being settled — the row is the truth.
 */
export async function requestCancel(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  realtime: Realtime | undefined,
  runs: AgentRunEngine | null,
  /** The person cancelling, or `null` for the kit (a suspension): what `run.settled` records. */
  settledBy: RunSettler,
  /** The app's role matrix (`roleMatrixOf(units)`): who hears the run's subject change. */
  roles: RoleMatrix<string>
): Promise<AgentRunRow | null> {
  const result = await requestCancelOne(db, tenantId, runId, realtime, runs, settledBy, roles)
  // A child cancelled before its instance ran ends no Workflow, so nothing else wakes its parent.
  if (result?.parentRunId && !isRunActive(result.status)) {
    await wakeParent(db, runs, tenantId, result.parentRunId, realtime)
  }
  // A cancel cascades to the run's children (`ctx.spawn`), and through this same call to theirs.
  const children = await db
    .select({ id: agentRuns.id, status: agentRuns.status })
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.parentRunId, runId)))
  for (const child of children) {
    if (isRunActive(child.status)) {
      await requestCancel(db, tenantId, child.id, realtime, runs, settledBy, roles)
    }
  }
  return result
}

/**
 * A suspended organisation's queued and parked runs settle `cancelled` (`kitAgentsUnit`'s
 * `onTenantSuspended`); a running one stops at its next cancel poll. Best effort per run — a run
 * that cannot be cancelled is logged and the next tried, the runtime re-checks the tenant anyway
 * — but a failure to READ them throws, and fails the suspend.
 */
export async function cancelIdleRuns(
  db: AgentsDatabase,
  tenantId: string,
  deps: {
    runs: AgentRunEngine | null
    realtime: Realtime | undefined
    logger: Pick<Logger, 'warn'>
    /** The app's role matrix: who hears a cancelled run's subject change. */
    roles: RoleMatrix<string>
  }
): Promise<void> {
  const idle = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(eq(agentRuns.tenantId, tenantId), inArray(agentRuns.status, ['queued', 'awaiting_input']))
    )
  for (const run of idle) {
    try {
      await requestCancel(db, tenantId, run.id, deps.realtime, deps.runs, null, deps.roles)
    } catch (err) {
      deps.logger.warn({ err, tenantId, runId: run.id }, 'suspend: could not cancel a run')
    }
  }
}

async function requestCancelOne(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  realtime: Realtime | undefined,
  runs: AgentRunEngine | null,
  settledBy: RunSettler,
  roles: RoleMatrix<string>
): Promise<AgentRunRow | null> {
  const row = await getRun(db, tenantId, runId)
  if (!row) return null
  // `queued` and `awaiting_input` are the two states where nothing is executing, so both settle
  // outright rather than waiting for a poll that will never come: a parked instance is asleep on
  // `step.waitForEvent` and polls nothing at all.
  if (row.status === 'queued' || row.status === 'awaiting_input') {
    const updated = await db.transaction(async tx => {
      const [settled] = await tx
        .update(agentRuns)
        .set({ status: 'cancelled', cancelRequestedAt: sql`now()`, finishedAt: sql`now()` })
        .where(
          and(
            eq(agentRuns.id, runId),
            eq(agentRuns.tenantId, tenantId),
            eq(agentRuns.status, row.status)
          )
        )
        .returning()
      if (settled) await recordRunSettled(tx, settled, settledBy ?? runActor(settled, undefined))
      return settled
    })
    if (row.status === 'awaiting_input') {
      // A question whose run is over must not sit in somebody's inbox, and the sleeping instance
      // has to be woken or it holds its seven-day `waitForEvent` for nothing — it wakes, reads a
      // settled row and exits. Both are best-effort: the ROW is the truth.
      await expireInterrupts(db, tenantId, runId, realtime)
      await sendResumeEvent(runs, updated ?? row, { interruptId: null })
    }
    if (updated) await recordOutOfBandSettle(db, updated, 'cancel_requested', realtime)
    nudgeRun(realtime, tenantId, runId)
    nudgeSubject(db, realtime, updated ?? row, roles)
    return updated ?? getRun(db, tenantId, runId)
  }
  if (row.status !== 'running') return row

  // No sign of life for longer than a step can run: no attempt holds this run (the Worker was
  // restarted, the isolate evicted), so there is no poll to wait for — cancel it now, as a force
  // would. A retried attempt that does turn up finds it settled and claims nothing.
  if (Date.now() - (await lastSignOfLife(db, row)).getTime() > ATTEMPT_DEAD_MS) {
    await terminateInstance(runs, row)
    const settled = await cancelRun(db, tenantId, runId, settledBy)
    if (settled) await recordOutOfBandSettle(db, settled, 'no_live_attempt', realtime)
    nudgeRun(realtime, tenantId, runId)
    nudgeSubject(db, realtime, settled ?? row, roles)
    return settled ?? getRun(db, tenantId, runId)
  }

  if (!row.cancelRequestedAt) {
    const [updated] = await db
      .update(agentRuns)
      .set({ cancelRequestedAt: sql`now()` })
      .where(and(eq(agentRuns.id, runId), eq(agentRuns.tenantId, tenantId)))
      .returning()
    nudgeRun(realtime, tenantId, runId)
    nudgeSubject(db, realtime, updated ?? row, roles)
    return updated ?? row
  }

  await terminateInstance(runs, row)
  const forced = await cancelRun(db, tenantId, runId, settledBy)
  if (forced) await recordOutOfBandSettle(db, forced, 'forced', realtime)
  nudgeRun(realtime, tenantId, runId)
  nudgeSubject(db, realtime, forced ?? row, roles)
  return forced ?? row
}

/**
 * An attempt runs inside a step with a 10-minute timeout, so a `running` row silent for longer
 * than that (plus a margin for the engine's own bookkeeping) has no live attempt.
 */
export const ATTEMPT_DEAD_MS = 12 * 60 * 1000

/** The newest of the row's own update and its newest event: what a live attempt keeps moving. */
async function lastSignOfLife(db: AgentsDatabase, row: AgentRunRow): Promise<Date> {
  const [latest] = await db
    .select({ at: agentRunEvents.at })
    .from(agentRunEvents)
    .where(and(eq(agentRunEvents.tenantId, row.tenantId), eq(agentRunEvents.runId, row.id)))
    .orderBy(desc(agentRunEvents.seq))
    .limit(1)
  const candidates = [row.updatedAt, row.startedAt, latest?.at].filter(
    (at): at is Date => at instanceof Date
  )
  return new Date(Math.max(...candidates.map(at => at.getTime()), row.createdAt.getTime()))
}

/**
 * A run settled from OUTSIDE its attempt — a cancel, a force, the sweeper or a read reconciling
 * with the engine — still ends its log with a `status` event, as one settled by its own attempt
 * does. Without it the log's last word is whatever the dead attempt last wrote ("step running"),
 * and the run's timeline, its AG-UI projection and the inspector all read a story that never ends.
 * Best-effort: the ROW is the truth, so a failed append is logged by the caller's absence of it.
 */
async function recordOutOfBandSettle(
  db: AgentsDatabase,
  run: AgentRunRow,
  reason: 'cancel_requested' | 'forced' | 'no_live_attempt' | 'reconciled',
  realtime?: Realtime
): Promise<void> {
  try {
    await appendEventAtomic(db, {
      tenantId: run.tenantId,
      runId: run.id,
      type: 'status',
      data: { status: run.status, reason, ...(run.error && { error: run.error }) },
      realtime,
    })
  } catch {
    // The settle already happened; an event the log lacks is cosmetic, a thrown cancel is not.
  }
}

/** Best-effort kill of the run's Workflow instance. Every failure is ignored on purpose. */
async function terminateInstance(runs: AgentRunEngine | null, run: AgentRunRow): Promise<void> {
  if (!runs || !run.instanceId) return
  try {
    await (await runs.get(run.instanceId)).terminate()
  } catch {
    // Already terminated, already finished, or gone with the local dev server: settle anyway.
  }
}

// ---- Suspend / resume -----------------------------------------------------------

/** Best-effort wake of a parked instance. Returns false when it could not be delivered. */
async function sendResumeEvent(
  runs: AgentRunEngine | null,
  run: AgentRunRow,
  payload: { interruptId: string | null }
): Promise<boolean> {
  if (!runs || !run.instanceId) return false
  try {
    const instance = await runs.get(run.instanceId)
    await instance.sendEvent({ type: AGENT_RESUME_EVENT, payload })
    return true
  } catch {
    return false
  }
}

/**
 * The instance id a restart should take: `<runId>` → `<runId>-r1` → `<runId>-r2`.
 *
 * Hyphen, not colon: a colon is not a documented-legal instance-id character, while a uuid
 * already proves hyphens are, and 36 + 3 is comfortably inside the 64-character limit.
 */
export function nextInstanceId(runId: string, current: string | null): string {
  const match = current?.startsWith(`${runId}-r`) ? /-r(\d+)$/.exec(current) : null
  const round = match?.[1] ? Number(match[1]) + 1 : 1
  return `${runId}-r${round}`
}

/**
 * Wake the parked run, and **create a new instance when the old one is gone**.
 *
 * `instance.not_found` is an ANSWER, not an error — the same reading `reconcileRun` already takes.
 * An instance disappears for ordinary reasons: a `wrangler dev` restart, or retention expiring
 * (30 days on Workers Paid, **3 days on Free**). Without this branch such a park could never be
 * resumed, which is the worst outcome this feature has: an answered question, a run that never
 * hears it, and the exclusive slot held forever.
 *
 * **The coupling to hold in your head:** the new instance's first step is `claim`, and `claimRun`
 * only takes `queued|running`. It succeeds solely because the caller already flipped the row with
 * {@link resumeRun} — *the answer is the transition*. Call this AFTER that, never
 * before.
 *
 * `agent_runs.instanceId` therefore becomes *the latest* instance rather than "the run id"; it
 * stays `unique()`, so a probe still maps back 1:1.
 */
export async function nudgeOrRestartInstance(
  db: AgentsDatabase,
  runs: AgentRunEngine | null,
  run: AgentRunRow,
  payload: { interruptId: string | null }
): Promise<AgentRunRow> {
  if (!runs) return run
  if (run.instanceId && (await sendResumeEvent(runs, run, payload))) return run

  // Either there was no instance to send to, or it is gone. Seed a fresh one from the ROW — never
  // from a message — and try a couple of ids in case an earlier attempt already made one.
  let lastError: unknown
  let candidate = nextInstanceId(run.id, run.instanceId)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const instance = await runs.create({
        id: candidate,
        params: { runId: run.id, tenantId: run.tenantId },
      })
      const [updated] = await db
        .update(agentRuns)
        .set({ instanceId: instance.id })
        .where(and(eq(agentRuns.id, run.id), eq(agentRuns.tenantId, run.tenantId)))
        .returning()
      return updated ?? run
    } catch (err) {
      lastError = err
      candidate = nextInstanceId(run.id, candidate)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('agent-run: could not restart instance')
}

/**
 * The read-path safety net for a park whose instance no longer exists. Lives here, beside
 * {@link reconcileRun}, because it settles a run — and is called from the same place, on read.
 *
 * A parked run whose asks have **all passed their deadline** settles `cancelled` with `error` NULL:
 * nobody answered, and the `waitForEvent` that would have expired it died with its instance.
 *
 * A park with **no pending asks at all is left alone**. That state is not "unreachable" — it is the
 * window between the resolve route's write and the `resumeRun` that follows it, and settling a run
 * somebody has just answered would be a far worse bug than a stale-looking row for a few
 * milliseconds.
 */
export async function expireParkedRun(
  db: AgentsDatabase,
  run: AgentRunRow,
  /** The app's role matrix (`roleMatrixOf(units)`): who hears the run's subject change. */
  roles: RoleMatrix<string>,
  realtime?: Realtime,
  now: Date = new Date(),
  /**
   * The run engine, which `onTimeout: 'reject'` needs to wake the run it answered, and the app's
   * agents, where that policy is declared. Without it the asks expire and the run cancels.
   */
  wake?: { runs: AgentRunEngine | null; agents: AgentDirectory }
): Promise<AgentRunRow> {
  if (run.status !== 'awaiting_input') return run
  const pending = await listInterrupts(db, run.tenantId, run.id, 'pending')
  if (pending.length === 0) return run
  // One ask without a deadline, or one still in date, is a run that is legitimately waiting.
  if (pending.some(row => !row.expiresAt || row.expiresAt.getTime() > now.getTime())) return run
  if (wake && wake.agents.get(run.agentKey)?.meta.hitl?.onTimeout === 'reject') {
    return rejectExpiredAsks(db, wake.runs, run, pending, realtime)
  }
  await expireInterrupts(db, run.tenantId, run.id, realtime)
  const settled = (await cancelRun(db, run.tenantId, run.id)) ?? run
  nudgeRun(realtime, run.tenantId, run.id)
  nudgeSubject(db, realtime, settled, roles)
  return settled
}

/**
 * Wake a parent parked on its children when none is still active and it has no ask of its own
 * pending — the same transition an answer makes (`resumeRun`, then the instance). Called by a
 * child's settle and by the sweeper; safe to call twice (the second finds nothing parked).
 */
export async function wakeParent(
  db: AgentsDatabase,
  runs: AgentRunEngine | null,
  tenantId: string,
  parentRunId: string,
  realtime?: Realtime
): Promise<boolean> {
  const parent = await getRun(db, tenantId, parentRunId)
  if (parent?.status !== 'awaiting_input') return false
  const children = await db
    .select({ status: agentRuns.status })
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.parentRunId, parentRunId)))
  // A park with no children is not ours to end — it is waiting on a person, or on the window
  // between an answer and its resume.
  if (children.length === 0 || children.some(child => isRunActive(child.status))) return false
  if ((await listInterrupts(db, tenantId, parentRunId, 'pending')).length > 0) return false
  const resumed = await resumeRun(db, tenantId, parentRunId)
  if (!resumed) return false
  nudgeRun(realtime, tenantId, parentRunId)
  await nudgeOrRestartInstance(db, runs, resumed, { interruptId: null })
  return true
}

/**
 * `onTimeout: 'reject'`: every expired ask is answered as a rejection — `cancelled`, by nobody,
 * with a note saying so — and the run is woken exactly as if a person had said no: an approval
 * gate whose `onReject` is `tell_model` tells the model, any other ask cancels the run.
 */
async function rejectExpiredAsks(
  db: AgentsDatabase,
  runs: AgentRunEngine | null,
  run: AgentRunRow,
  asks: AgentRunInterruptRow[],
  realtime?: Realtime
): Promise<AgentRunRow> {
  for (const ask of asks) {
    const rejected = await resolveInterrupt(db, {
      tenantId: run.tenantId,
      runId: run.id,
      interruptId: ask.id,
      status: 'cancelled',
      payload: { note: TIMEOUT_REJECTION_NOTE },
      resolvedByUserId: null,
      resolvedBy: null,
      realtime,
    })
    if (!rejected) continue
    await appendEventAtomic(db, {
      tenantId: run.tenantId,
      runId: run.id,
      type: 'interrupt.resolved',
      data: {
        interruptId: rejected.id,
        key: rejected.key,
        kind: rejected.kind,
        status: rejected.status,
        resolvedByUserId: null,
        reason: 'timeout',
      },
      realtime,
    })
  }
  const resumed = await resumeRun(db, run.tenantId, run.id)
  if (!resumed) return (await getRun(db, run.tenantId, run.id)) ?? run
  nudgeRun(realtime, run.tenantId, run.id)
  return nudgeOrRestartInstance(db, runs, resumed, { interruptId: asks[0]?.id ?? null })
}

/**
 * `true` when a cancel was requested for the run, or its organisation is suspended — the poll a
 * run makes between turns.
 */
export async function isCancelRequested(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<boolean> {
  const [row] = await db
    .select({
      cancelRequestedAt: agentRuns.cancelRequestedAt,
      status: agentRuns.status,
      tenantStatus: tenants.status,
    })
    .from(agentRuns)
    .innerJoin(tenants, eq(tenants.id, agentRuns.tenantId))
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.tenantId, tenantId)))
  // A run whose organisation was suspended mid-flight stops at its next check, as a cancel does.
  return (
    !row ||
    row.cancelRequestedAt !== null ||
    row.status === 'cancelled' ||
    row.tenantStatus !== 'active'
  )
}

/** `instance.not_found` and friends — a definite "nothing is running", not a lookup failure. */
export function isMissingInstanceError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /not_found|not found|does not exist|no such instance/i.test(message)
}

/**
 * How recently a run must have written a durable event for {@link reconcileRun} to take its word
 * for it and ask the runtime nothing at all.
 *
 * 30 s is chosen from both ends. It is far longer than the gap between rows in a healthy run — a
 * tool call, a step boundary and a model turn all land inside a few seconds — so a run that is
 * genuinely working never pays for a subrequest. And it is far shorter than any stall a person
 * would notice, so a crashed instance is still detected on the read after the window lapses.
 *
 * The one case that legitimately emits nothing for minutes — a single long `execute` step — falls
 * straight through to a real reconcile, which is correct: `'waiting'` and the default arm both
 * return the row untouched, so a slow step is never mistaken for a dead one.
 */
export const RECONCILE_LIVENESS_MS = 30_000

/**
 * Reconcile an ACTIVE row against the Workflow runtime on read. The row is truth for anything the
 * runtime still owns; when the runtime says the instance is gone or finished while the row says
 * active, the row is stale (a crash between steps, a terminated instance) and is settled here.
 * No binding, no instance id, or an unreachable runtime → the row is returned untouched.
 *
 * **`lastEventAt` is the liveness proof, and it is opt-in per call site.** This function costs a
 * Workflow `instance.status()` subrequest every time, and the run page re-reads a run on *every*
 * new `seq` the stream reports — so on a bursty run that is a subrequest several times a second
 * per viewer, to ask whether a run that wrote a durable event two seconds ago is still alive. It
 * manifestly is. A caller that already has the run's events to hand passes the newest one's
 * timestamp and the binding is not touched; a caller that has none passes nothing and behaves
 * exactly as it always did. The whole cost of the guard is that a genuinely dead instance is
 * detected up to {@link RECONCILE_LIVENESS_MS} later than it would have been.
 */
async function reconciled(
  db: AgentsDatabase,
  run: AgentRunRow,
  settled: AgentRunRow | null
): Promise<AgentRunRow> {
  if (!settled) return run
  await recordOutOfBandSettle(db, settled, 'reconciled')
  return settled
}

export async function reconcileRun(
  db: AgentsDatabase,
  runs: AgentRunEngine | null,
  run: AgentRunRow,
  options: { lastEventAt?: Date | null } = {}
): Promise<AgentRunRow> {
  if (run.status !== 'queued' && run.status !== 'running') return run
  const lastEventAt = options.lastEventAt
  if (lastEventAt && Date.now() - lastEventAt.getTime() < RECONCILE_LIVENESS_MS) return run
  if (!runs || !run.instanceId) return run
  let status: RunStatus
  try {
    status = await (await runs.get(run.instanceId)).status()
  } catch (err) {
    if (!isMissingInstanceError(err)) return run
    return reconciled(
      db,
      run,
      await failRun(db, run.tenantId, run.id, 'Workflow instance not found')
    )
  }
  switch (status.status) {
    // A `waiting` instance is parked on `step.waitForEvent` and is exactly where it should be. The
    // default arm already returns the row, but saying it explicitly is the difference between
    // correct-by-accident and correct-on-purpose: it is the ONE runtime status that looks idle and
    // is not, and settling it would strand the answer somebody is about to give.
    case 'waiting':
      return run
    // `terminated` is what a forced cancel leaves behind — settle it as cancelled, not failed.
    case 'terminated':
      return reconciled(db, run, await cancelRun(db, run.tenantId, run.id))
    case 'errored': {
      const reason = status.error?.message ?? 'Workflow instance errored'
      return reconciled(db, run, await failRun(db, run.tenantId, run.id, reason))
    }
    case 'complete':
      return reconciled(db, run, await finishRun(db, run.tenantId, run.id, run.output ?? null))
    default:
      return run
  }
}

/**
 * The sweeper's per-row repair (`sweepLostRuns`, hourly): the read path's settle, for a
 * run NOBODY is reading. Without it a run whose instance died is only settled when someone opens
 * it, and until then it holds its exclusive slot and counts toward the tenant's active cap.
 *
 * - `queued` with no instance (the `create()` after the row was lost): create it now — the id is
 *   the run id, so this is idempotent against a late original.
 * - `queued` / `running`: `reconcileRun`, which settles only what the RUNTIME says has ended.
 * - `awaiting_input`: `expireParkedRun`, which settles only a park whose every ask has expired.
 *
 * Never settles a run the runtime still holds: a slow step is `running`, a park is `waiting`.
 */
export async function sweepRun(
  db: AgentsDatabase,
  runs: AgentRunEngine | null,
  run: AgentRunRow,
  options: {
    agents: AgentDirectory
    /** The app's role matrix: who hears the run's subject change. */
    roles: RoleMatrix<string>
    lastEventAt?: Date | null
    realtime?: Realtime
  }
): Promise<{ run: AgentRunRow; action: 'none' | 'dispatched' | 'settled' }> {
  if (run.status === 'queued' && !run.instanceId && runs) {
    const row = await ensureInstance(db, runs, run, run.tenantId)
    return { run: row, action: row.instanceId ? 'dispatched' : 'none' }
  }
  const reconciled = await reconcileRun(db, runs, run, { lastEventAt: options.lastEventAt })
  const settled = await expireParkedRun(
    db,
    reconciled,
    options.roles,
    options.realtime,
    new Date(),
    {
      runs,
      agents: options.agents,
    }
  )
  if (settled.status === run.status) return { run: settled, action: 'none' }
  nudgeRun(options.realtime, run.tenantId, run.id)
  // A park the sweep expired has nudged its subject already (`expireParkedRun`).
  if (reconciled.status !== run.status) nudgeSubject(db, options.realtime, settled, options.roles)
  return { run: settled, action: 'settled' }
}

// ---- Events ---------------------------------------------------------------------------------------

/** The realtime nudge every run mutation ends with. The client re-queries; the payload is an id. */
export function nudgeRun(realtime: Realtime | undefined, tenantId: string, runId: string): void {
  nudge(realtime, realtimeEvent('entity.changed', tenantId, { entity: 'agent-run', id: runId }))
}

/**
 * The nudge for the ASKS of a run, distinct from the run's own. It exists so a screen
 * that only watches the inbox — the "3 waiting" badge — refreshes on an answer without subscribing
 * to every progress row the runtime writes, which is most of them.
 */
export function nudgeInterrupts(
  realtime: Realtime | undefined,
  tenantId: string,
  runId: string
): void {
  nudge(
    realtime,
    realtimeEvent('entity.changed', tenantId, { entity: 'agent-interrupt', id: runId })
  )
}

/** `max(seq)` for a run — the writer continues numbering from here across attempts. */
export async function lastEventSeq(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${agentRunEvents.seq})` })
    .from(agentRunEvents)
    .where(and(eq(agentRunEvents.tenantId, tenantId), eq(agentRunEvents.runId, runId)))
  return Number(row?.max ?? 0)
}

export async function appendEvent(
  db: AgentsDatabase,
  input: {
    tenantId: string
    runId: string
    seq: number
    type: AgentRunEventType
    data: unknown
    realtime?: Realtime
  }
): Promise<AgentRunEventRow> {
  const [row] = await db
    .insert(agentRunEvents)
    .values({
      tenantId: input.tenantId,
      runId: input.runId,
      seq: input.seq,
      type: input.type,
      data: input.data ?? {},
    })
    .returning()
  if (!row) throw new Error('agent_run_events: insert returned no row')
  nudgeRun(input.realtime, input.tenantId, input.runId)
  return row
}

/**
 * Append an event whose `seq` is computed **in SQL**, retrying once on the unique violation.
 *
 * `createEmitter` keeps an in-memory counter, which is correct while a Workflow step is the only
 * writer — and stops being correct the moment a steering route writes to the same run while a step
 * is emitting. `agent_run_events_run_seq_idx` rejects the loser, so either the note or a progress
 * row would be silently dropped. Here the number comes from `max(seq) + 1` inside the INSERT, and
 * a genuine race is one retry rather than a lost row.
 *
 * It is not the hot path: the emitter's counter is still what a step uses for its own stream.
 */
export async function appendEventAtomic(
  db: AgentsDatabase,
  input: {
    tenantId: string
    runId: string
    type: AgentRunEventType
    data: unknown
    realtime?: Realtime
  }
): Promise<AgentRunEventRow> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // `db.execute` hands back RAW column names (no drizzle mapping, either driver), so every
      // column is aliased to the field the row type declares rather than selected with `*`.
      const result = await db.execute(sql`
        insert into ${agentRunEvents} (run_id, tenant_id, seq, type, data)
        select ${input.runId}::uuid, ${input.tenantId}::uuid,
               coalesce(max(${agentRunEvents.seq}), 0) + 1,
               ${input.type}, ${JSON.stringify(input.data ?? {})}::jsonb
          from ${agentRunEvents}
         where ${agentRunEvents.runId} = ${input.runId}::uuid
           and ${agentRunEvents.tenantId} = ${input.tenantId}::uuid
        returning id, run_id as "runId", tenant_id as "tenantId", seq, type, data, at
      `)
      const row = rows<AgentRunEventRow>(result)[0]
      if (!row) throw new Error('agent_run_events: insert returned no row')
      nudgeRun(input.realtime, input.tenantId, input.runId)
      return { ...row, seq: Number(row.seq), at: new Date(row.at) }
    } catch (err) {
      if (attempt === 1 || !isUniqueViolation(err)) throw err
    }
  }
  throw new Error('agent_run_events: could not allocate a sequence number')
}

export async function listEvents(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<AgentRunEventRow[]> {
  return db
    .select()
    .from(agentRunEvents)
    .where(and(eq(agentRunEvents.tenantId, tenantId), eq(agentRunEvents.runId, runId)))
    .orderBy(asc(agentRunEvents.seq))
}

// ---- Resume: the checkpoint and the effect ledger -------------------------------------------

/**
 * The tool loop's resume point for this run, or null when there is none — including when the stored
 * value does not parse. **A bad checkpoint must never fail a run**: an older build's shape, or a
 * corrupted row, costs one replayed attempt, which is exactly what happened before checkpoints
 * existed. Never widen this to a throw.
 */
export async function loadCheckpoint(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<ToolLoopCheckpoint | null> {
  const [row] = await db
    .select({ checkpoint: agentRuns.checkpoint })
    .from(agentRuns)
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.tenantId, tenantId)))
  if (!row?.checkpoint) return null
  return parseToolLoopCheckpoint(row.checkpoint)
}

/** Store the resume point. Only ever writes to an ACTIVE row — a settled run stays settled. */
export async function saveCheckpoint(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  checkpoint: ToolLoopCheckpoint
): Promise<void> {
  await db
    .update(agentRuns)
    .set({ checkpoint })
    .where(
      and(
        eq(agentRuns.id, runId),
        eq(agentRuns.tenantId, tenantId),
        inArray(agentRuns.status, [...ACTIVE])
      )
    )
}

/**
 * Record what the run has durably done (`ctx.committed`): one value on the run's row, replaced by
 * each call, so a retried attempt that records it again keeps one. Only an ACTIVE row is written —
 * a settled run stays settled — and no settle clears it: a failed or cancelled run carries it.
 */
export async function recordCommitted(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  value: unknown
): Promise<void> {
  await db
    .update(agentRuns)
    .set({ committed: value ?? null })
    .where(
      and(
        eq(agentRuns.id, runId),
        eq(agentRuns.tenantId, tenantId),
        inArray(agentRuns.status, [...ACTIVE])
      )
    )
}

/**
 * Run `fn` at most once per `(run, key)` across every attempt of this run, replaying the recorded
 * result afterwards — the durable-effect key. `agent_run_effects_run_key_idx` IS the guarantee, so
 * two isolates racing the same key cannot both record: the loser re-reads the winner's value.
 *
 * The contract is at-least-once WITH a recorded result, not exactly-once — an isolate that dies
 * between `fn()` returning and the insert committing repeats the work. `result` is stored as jsonb,
 * so return ids and scalars, never rows with dates in them.
 */
export async function runOnce<T>(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  const recorded = await readEffect<T>(db, tenantId, runId, key)
  if (recorded) return recorded.result
  const result = await fn()
  const [inserted] = await db
    .insert(agentRunEffects)
    .values({ tenantId, runId, key, result: result ?? null })
    .onConflictDoNothing({ target: [agentRunEffects.runId, agentRunEffects.key] })
    .returning()
  if (inserted) return result
  // Lost the race: the other writer's value is the one every later attempt will read, so use it.
  return (await readEffect<T>(db, tenantId, runId, key))?.result ?? result
}

/**
 * "Am I the first to do this?" over the same `(run_id, key)` index {@link runOnce} uses — true
 * exactly once per run and key, across every attempt and every isolate.
 *
 * The difference from `runOnce` is what is replayed. `runOnce` replays a recorded **result**, which
 * is what an ingest or a ledger write needs. `claimEffect` replays a **decision**, which is what
 * once-only DELIVERY needs: "has this steering note already been handed to the model?", "has this
 * park already been notified?". Wrapping those in `runOnce` would work and would store a pointless
 * jsonb `true` while reading as though the work were replayable; it is not — it already happened.
 */
export async function claimEffect(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  key: string
): Promise<boolean> {
  const [row] = await db
    .insert(agentRunEffects)
    .values({ tenantId, runId, key, result: null })
    .onConflictDoNothing({ target: [agentRunEffects.runId, agentRunEffects.key] })
    .returning({ id: agentRunEffects.id })
  return Boolean(row)
}

/** Wrapped so `null`/`undefined` results are distinguishable from "not recorded". */
async function readEffect<T>(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  key: string
): Promise<{ result: T } | null> {
  const [row] = await db
    .select({ result: agentRunEffects.result })
    .from(agentRunEffects)
    .where(
      and(
        eq(agentRunEffects.tenantId, tenantId),
        eq(agentRunEffects.runId, runId),
        eq(agentRunEffects.key, key)
      )
    )
  return row ? { result: row.result as T } : null
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
