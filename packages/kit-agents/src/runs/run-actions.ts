/**
 * Acting on runs as a person: which agents they may start, starting one or a batch, cancelling
 * and steering. Each function applies the access rules itself — the unit must be open to the
 * person (`assertMayStart`), a cancel or a note needs a run they can see (`canSeeRun`), and a
 * deduplicated start never reveals another member's run — so a route that calls it cannot skip
 * them. Each entry point also asserts its own CASL action from `auth.ability` before anything
 * else — `read` / `create` / `update AgentRun` — so the route passes the ability and guards nothing.
 *
 * Starting enqueues and never runs (`enqueueRun` → the Workflow). Activity rows are written
 * through the caller's `defer`, after the response; realtime nudges go through `realtime`.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  AgentKey,
  AgentRun,
  AgentRunEvent,
  BindableAgent,
  CreateAgentRunBatchResponse,
  CreateAgentRunResponse,
  RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import { isRunActive } from '@rocketflare/kit-contracts/registry/agents'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { type EventSourceUnit, isEventName } from '@rocketflare/kit-core/events/internal/registry'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import {
  DomainUnavailableError,
  mayOpenUnit,
} from '@rocketflare/kit-core/org/internal/domain-settings'
import { abilityRoles, roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import {
  assertCan,
  assertCanOn,
  requireUuid,
} from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { RoleMatrix } from '@rocketflare/kit-core/permissions/roles'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { AgentsConfig } from '../config'
import type { AgentsDatabase } from '../internal/database'
import type { UnitRunDeps } from '../interrupts/asks'
import type { AgentRunRow } from '../schema'
import { agentFeatureDisabled } from './internal/feature-gate'
import {
  type AgentRunEngine,
  appendEventAtomic,
  enqueueRun,
  enqueueRunBatch,
  getRun,
  requestCancel,
  toAgentRun,
  toAgentRunEvent,
} from './internal/runs'
import { bindableAgents } from './internal/triggers'
import {
  type AgentDirectory,
  canActOnRun,
  canSeeRun,
  type RunCaller,
  runToStart,
} from './internal/visibility'
import type { RunRealtime } from './run-reads'

/** The person acting: the run caller (viewer + ability) plus the units open to them and their name. */
export type RunActor = RunCaller & {
  user: { id: string; name: string | null }
  /** `AuthContext.domains`: the installed units this person may open here. */
  domains: readonly string[]
  /** `AuthContext.features`: the flags on here, which an agent's `feature` is read against. */
  features?: readonly string[]
}

/** Who acts, in which tenant, and the request's effect capabilities. */
interface RunActionDeps {
  db: AgentsDatabase
  /** The auth context's tenant, never the request's. */
  tenantId: string
  auth: RunActor
  realtime: RunRealtime
  /** Runs a side effect after the response (`waitUntil`); activity rows go through it. */
  defer: Defer
}

/** What a start needs on top: config, the run engine (`platform.runs`) and the agent registry. */
interface RunStartDeps extends RunActionDeps {
  cfg: AgentsConfig
  runs: AgentRunEngine | null
  agents: AgentDirectory
  /** The app's units (`unitsOf(c)`): whether the agent's unit is on, and its caps. */
  units: readonly CoreUnit[]
}

/** Who a start's doors read: the units open to the person and the flags on for them. */
type StartGate = {
  domains: readonly string[]
  /**
   * `AuthContext.features`: the flags on for this organisation and person. Absent reads as none,
   * so an agent behind a flag is refused to a caller that names no flags.
   */
  features?: readonly string[]
}

/** The agent's `feature` flag is on here, or it declares none. The array, never the ability. */
function agentFeatureOn(auth: StartGate, agents: AgentDirectory, agentKey: string): boolean {
  const feature = agents.get(agentKey)?.meta.feature
  return feature === undefined || (auth.features ?? []).includes(feature)
}

/** May this person start this agent here: its unit is open to them (core always is), its flag on. */
function mayStartAgent(auth: StartGate, agents: AgentDirectory, agentKey: string): boolean {
  return mayOpenUnit(auth, agents.unitOf(agentKey)) && agentFeatureOn(auth, agents, agentKey)
}

/**
 * 404 `domain_unavailable` when the agent's unit is closed to this person, or turned off; then 404
 * `feature_disabled` when the agent ships behind a flag that is off here (`AgentMeta.feature`).
 */
export function assertMayStart(auth: StartGate, agents: AgentDirectory, agentKey: string): void {
  const unitId = agents.unitOf(agentKey)
  if (!mayOpenUnit(auth, unitId)) throw new DomainUnavailableError(unitId)
  if (!agentFeatureOn(auth, agents, agentKey)) throw agentFeatureDisabled(agentKey)
}

/**
 * The agents of `list` this person may start (`GET /api/agents`): `read AgentRun` (403), then a
 * unit closed to them lists none of its agents, nor does an agent whose flag is off here
 * (`AgentMeta.feature`), nor one the matrix does not let them start (`create` on the run they
 * would start: a cell may name the agents a role starts).
 */
export function agentsOpenTo<T extends { key: string }>(
  auth: Pick<RunActor, 'domains' | 'features' | 'ability' | 'user'>,
  agents: AgentDirectory,
  list: readonly T[]
): T[] {
  assertCan(auth.ability, 'read', 'AgentRun')
  return list.filter(
    a =>
      mayStartAgent(auth, agents, a.key) &&
      auth.ability.can('create', runToStart(auth, agents, a.key))
  )
}

/**
 * The agents that opt in (`bindable`) to being started by one plugin event, narrowed to those this
 * person may start — the list behind an editor's "On submit, start" picker. An undeclared event is
 * 400 `event_unknown`, so a typo in a plugin's UI is loud rather than an empty picker. Listing an
 * agent here grants nothing: the start re-checks it. `read AgentRun` (403) comes first.
 */
export function bindableAgentsOpenTo(
  auth: Pick<RunActor, 'domains' | 'features' | 'ability' | 'user'>,
  agents: AgentDirectory,
  /** Every unit (`unitsOf(c)`): the declared events are theirs. */
  units: readonly EventSourceUnit[],
  event: string
): BindableAgent[] {
  assertCan(auth.ability, 'read', 'AgentRun')
  if (!isEventName(units, event)) {
    throw new BadRequestError(`Unknown event: ${event}`, ERROR_CODES.eventUnknown, { event })
  }
  return agentsOpenTo(auth, agents, bindableAgents(event, agents))
}

/**
 * Start one run (`POST /runs`): the unit check, then `enqueueRun` (validate → tenant active →
 * exclusive slot → caps → insert `queued` → Workflow). An exclusive agent with an active run
 * answers THAT run with `deduplicated: true` — unless another member holds it, which is a bare 409
 * `agent_run_active` (it is busy, and which run that is stays theirs), or `strict` asks for the 409
 * with the run's id. One `agent_run.requested` activity row for a new run.
 */
export async function startRun(
  deps: RunStartDeps,
  request: {
    agentKey: AgentKey
    input: unknown
    subject?: RunSubject | null
    strict: boolean
    /**
     * A unit route's keys (`RequestCtx.startAgentRun`), as a job's: one run ever per key, or one
     * active run per key. The kit's own route sends neither.
     */
    idempotencyKey?: string
    concurrencyKey?: string
    /**
     * The person typed `input` (`EnqueueRunInput.inputFromRequester`: its URLs become the run's
     * `requesterUrls`). Default `true`, the kit's route; `false` when a unit's code built it.
     */
    inputFromRequester?: boolean
  }
): Promise<CreateAgentRunResponse> {
  const { db, cfg, runs, tenantId, auth, realtime, defer, agents, units } = deps
  const { agentKey, input, subject, strict, idempotencyKey, concurrencyKey } = request
  assertCan(auth.ability, 'create', 'AgentRun')
  assertCanOn(auth.ability, 'create', runToStart(auth, agents, agentKey))
  assertMayStart(auth, agents, agentKey)
  const { run, deduplicated } = await enqueueRun(db, cfg, runs, {
    agents,
    units,
    tenantId,
    agentKey,
    input,
    userId: auth.user.id,
    inputFromRequester: request.inputFromRequester ?? true,
    realtime,
    subject,
    ...(idempotencyKey !== undefined && { idempotencyKey }),
    ...(concurrencyKey !== undefined && { concurrencyKey }),
  })
  if (deduplicated && !canSeeRun(auth, run)) {
    // Another member holds the exclusive slot: it is busy, and which run that is stays theirs.
    throw new ConflictError(
      `A ${agentKey} run is already queued or running for this organisation`,
      ERROR_CODES.agentRunActive
    )
  }
  if (deduplicated && strict) {
    throw new ConflictError(
      `A ${agentKey} run is already queued or running for this organisation`,
      ERROR_CODES.agentRunActive,
      { runId: run.id }
    )
  }
  if (!deduplicated) {
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'agent_run.requested',
          subjectType: 'AgentRun',
          subjectId: run.id,
          metadata: { agentKey },
        },
        auth.actor
      )
    )
  }
  return { ...toAgentRun(run), deduplicated }
}

/**
 * Start up to `AGENT_RUN_BATCH_MAX` runs of one non-exclusive agent (`POST /runs/batch`). Every
 * input has an item, by index, even when some failed — the rest are already running. A
 * whole-batch refusal (exclusive agent, cap, budget) throws and writes nothing. One activity row
 * for the batch, not one per run, and none when nothing started.
 */
export async function startRunBatch(
  deps: RunStartDeps,
  request: { agentKey: AgentKey; inputs: unknown[] }
): Promise<CreateAgentRunBatchResponse> {
  const { db, cfg, runs, tenantId, auth, realtime, defer, agents, units } = deps
  const { agentKey, inputs } = request
  assertCan(auth.ability, 'create', 'AgentRun')
  assertCanOn(auth.ability, 'create', runToStart(auth, agents, agentKey))
  assertMayStart(auth, agents, agentKey)
  const { batchId, items } = await enqueueRunBatch(db, cfg, runs, {
    agents,
    units,
    tenantId,
    agentKey,
    inputs,
    userId: auth.user.id,
    inputFromRequester: true,
    realtime,
  })
  const created = items.filter(item => item.error === null).length
  if (created > 0) {
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'agent_run.batch_requested',
          subjectType: 'AgentRun',
          subjectId: batchId,
          metadata: { agentKey, batchId, created, failed: items.length - created },
        },
        auth.actor
      )
    )
  }
  return {
    batchId,
    agentKey,
    created,
    failed: items.length - created,
    items: items.map(item => ({
      index: item.index,
      run: item.row ? toAgentRun(item.row) : null,
      error: item.error,
    })),
  }
}

/** The role matrix `ability` was compiled from; an ability built by hand has none. */
function callerMatrix(ability: object): RoleMatrix<string> {
  const matrix = abilityRoles(ability)
  if (!matrix) throw new Error('cancelRunAs: pass `units`; this ability names no role matrix')
  return matrix
}

/**
 * Cancel a run this person can see: `update AgentRun` (403), the id's shape (404 `Not found: id`),
 * then the run (404 unless visible, the same as none): `requestCancel` — queued →
 * cancelled, running → cancel requested, a second cancel forces it — then an
 * `agent_run.cancelled` / `agent_run.cancel_requested` activity row.
 */
export async function cancelRunAs(
  deps: RunActionDeps & {
    runs: AgentRunEngine | null
    /**
     * The app's units (`unitsOf(c)`): its role matrix, who hears the run's subject change. Absent,
     * the matrix the caller's ability was compiled from (the same one, on a request).
     */
    units?: readonly CoreUnit[]
  },
  rawRunId: string | undefined
): Promise<AgentRun> {
  const { db, tenantId, auth, units } = deps
  assertCan(auth.ability, 'update', 'AgentRun')
  const runId = requireUuid(rawRunId, 'id')
  const row = await getRun(db, tenantId, runId)
  if (!row || !canSeeRun(auth, row)) throw new NotFoundError('Agent run not found')
  if (!canActOnRun(auth, row)) throw new ForbiddenError('You may not cancel this run')
  return cancelAndRecord(
    deps,
    { id: auth.user.id, actor: auth.actor },
    row,
    units ? roleMatrixOf(units) : callerMatrix(auth.ability)
  )
}

/** `requestCancel`, then the `agent_run.cancelled` / `agent_run.cancel_requested` activity row. */
async function cancelAndRecord(
  deps: Pick<RunActionDeps, 'db' | 'tenantId' | 'realtime' | 'defer'> & {
    runs: AgentRunEngine | null
  },
  by: { id: string; actor: RunCaller['actor'] },
  row: AgentRunRow,
  roles: RoleMatrix<string>
): Promise<AgentRun> {
  const { db, runs, tenantId, realtime, defer } = deps
  const run =
    (await requestCancel(db, tenantId, row.id, realtime, runs, by.actor ?? null, roles)) ?? row
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: by.id,
        type: run.status === 'cancelled' ? 'agent_run.cancelled' : 'agent_run.cancel_requested',
        subjectType: 'AgentRun',
        subjectId: run.id,
        metadata: { agentKey: run.agentKey, status: run.status },
      },
      by.actor
    )
  )
  return toAgentRun(run)
}

/**
 * Cancel a run of the unit's OWN agent through the unit's own door (`RequestCtx.cancelAgentRun`).
 * **The unit's route guard is the permission**: no run visibility and no `update AgentRun` cell
 * are asked, so any person the unit's route lets through may cancel, whoever started the run. The
 * run must be this unit's and this tenant's (404 otherwise, as none); then as {@link cancelRunAs}:
 * queued → cancelled, running → cancel requested, a second cancel forces it, and the activity row.
 */
export async function cancelUnitRun(
  deps: UnitRunDeps & {
    /** The app's units (`unitsOf(c)`): its role matrix, who hears the run's subject change. */
    units: readonly CoreUnit[]
  },
  rawRunId: string | undefined
): Promise<AgentRun> {
  const runId = requireUuid(rawRunId, 'id')
  const row = await getRun(deps.db, deps.tenantId, runId)
  // Another unit's run and another tenant's read as none.
  if (!row || row.domain !== deps.unitId) throw new NotFoundError('Agent run not found')
  return cancelAndRecord(
    deps,
    { id: deps.user.id, actor: deps.actor },
    row,
    roleMatrixOf(deps.units)
  )
}

/**
 * Send a note to a run in flight that this person can see: `update AgentRun` (403), the id's
 * shape (404), then the run (404 unless visible). It is an
 * `agent_run_events` row rather than a table because a note is immutable, positional and per-run —
 * exactly what an append-only log is for — and the runtime's once-only delivery cursor is the
 * existing `agent_run_effects` ledger, so there is nothing else to store.
 *
 * `appendEventAtomic` rather than `appendEvent`: this is the ONE writer that races a Workflow
 * step's in-memory `seq` counter, and the loser of that race would be a silently dropped row.
 *
 * Allowed while `queued` (the note lands before turn one) and while `awaiting_input` (a note plus
 * an answer is a normal pair); a settled run is 409 — there is nobody left to read it.
 */
export async function steerRun(
  deps: Omit<RunActionDeps, 'defer'>,
  rawRunId: string | undefined,
  note: { text: string }
): Promise<AgentRunEvent> {
  const { db, tenantId, auth, realtime } = deps
  assertCan(auth.ability, 'update', 'AgentRun')
  const runId = requireUuid(rawRunId, 'id')
  const run = await getRun(db, tenantId, runId)
  if (!run || !canSeeRun(auth, run)) throw new NotFoundError('Agent run not found')
  if (!canActOnRun(auth, run)) throw new ForbiddenError('You may not steer this run')
  if (!isRunActive(run.status)) {
    throw new ConflictError('That run has finished, so it cannot be steered', undefined, {
      status: run.status,
    })
  }
  const row = await appendEventAtomic(db, {
    tenantId,
    runId,
    type: 'steering',
    data: {
      text: note.text,
      authorUserId: auth.user.id,
      ...(auth.user.name ? { authorName: auth.user.name } : {}),
    },
    realtime,
  })
  return toAgentRunEvent(row)
}
