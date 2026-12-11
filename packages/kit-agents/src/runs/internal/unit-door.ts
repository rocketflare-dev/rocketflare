/**
 * A unit's own door to the runs of its own agents (`RequestCtx.answerAgentRun` /
 * `cancelAgentRun`), and the tails of an answer and a cancel that the kit's own routes
 * (`answerInterrupt` in `../../interrupts/asks`, `cancelRunAs` in `../run-actions`) share with it.
 * Kit-internal: kit-sdk's `RequestCtx` and the test kit's `makeRequestCtx` are the only callers
 * outside kit-agents, and a unit reaches the door only through them.
 */

import type { AgentRunInterrupt } from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { AgentRun } from '@rocketflare/kit-contracts/registry/agents'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import { requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { RoleMatrix } from '@rocketflare/kit-core/permissions/roles'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { AgentsDatabase } from '../../internal/database'
import {
  getInterrupt,
  listInterrupts,
  resolveInterrupt,
  toAgentRunInterrupt,
  validateAnswer,
} from '../../interrupts/internal/interrupts'
import type { AgentRunRow } from '../../schema'
import type { RunRealtime } from '../run-reads'
import {
  type AgentRunEngine,
  appendEventAtomic,
  getRun,
  nudgeInterrupts,
  nudgeOrRestartInstance,
  nudgeRun,
  requestCancel,
  resumeRun,
  toAgentRun,
} from './runs'
import type { RunCaller } from './visibility'

/**
 * Steps 4–8 of an answer, once a door has decided who may give it: validate against the ask's own
 * schema (400), ONE compare-and-set on `pending` (409 `interrupt_not_pending`), the timeline row,
 * resume and wake only when nothing is still pending, then the activity row and the nudges.
 */
export async function settleAnswer(
  deps: Pick<UnitRunDeps, 'db' | 'runs' | 'tenantId' | 'realtime' | 'defer'>,
  by: { id: string; actor: RunCaller['actor'] },
  run: { id: string; agentKey: string },
  interrupt: { id: string; spec: Parameters<typeof validateAnswer>[0] },
  answer: { status: 'resolved' | 'cancelled'; payload?: unknown }
): Promise<AgentRunInterrupt> {
  const { db, runs, tenantId, realtime, defer } = deps
  const runId = run.id
  const interruptId = interrupt.id
  const userId = by.id
  const payload = validateAnswer(interrupt.spec, answer.status, answer.payload)

  const resolved = await resolveInterrupt(db, {
    tenantId,
    runId,
    interruptId,
    status: answer.status,
    payload,
    resolvedByUserId: userId,
    resolvedBy: by.actor ?? null,
    realtime,
  })
  if (!resolved) {
    throw new ConflictError(
      'That question has already been answered',
      ERROR_CODES.interruptNotPending,
      { interruptId }
    )
  }

  await appendEventAtomic(db, {
    tenantId,
    runId,
    type: 'interrupt.resolved',
    data: {
      interruptId: resolved.id,
      key: resolved.key,
      kind: resolved.kind,
      status: resolved.status,
      resolvedByUserId: userId,
    },
    realtime,
  })

  const stillPending = await listInterrupts(db, tenantId, runId, 'pending')
  if (stillPending.length === 0) {
    const resumedRow = await resumeRun(db, tenantId, runId)
    // Null means the row was not parked — the answer beat the park, or the run was cancelled
    // underneath it. Either way there is no instance of ours to wake: the execute step that is
    // still running will read this answer as a row, which is the whole point.
    if (resumedRow) await nudgeOrRestartInstance(db, runs, resumedRow, { interruptId })
  }

  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId,
        type: 'agent_run.interrupt_resolved',
        subjectType: 'AgentRun',
        subjectId: runId,
        metadata: { agentKey: run.agentKey, kind: resolved.kind, status: resolved.status },
      },
      by.actor
    )
  )
  nudgeRun(realtime, tenantId, runId)
  nudgeInterrupts(realtime, tenantId, runId)
  return toAgentRunInterrupt(resolved)
}

/** A unit's own door: the unit answering, and the person its route already let through. */
export interface UnitRunDeps {
  db: AgentsDatabase
  /** The auth context's tenant, never the request's. */
  tenantId: string
  /** The unit whose route is answering (`RequestCtx`'s stamped unit). */
  unitId: string
  user: { id: string }
  /** Who acts (`AuthContext.actor`): what the rows the action writes are recorded as. */
  actor?: RunCaller['actor']
  runs: AgentRunEngine | null
  realtime: RunRealtime
  defer: Defer
}

/**
 * A run of THIS unit's own agents (`agent_runs.domain`, stamped at enqueue), in this tenant: the
 * id's shape and then the run, each a 404 when it fails — another tenant's run, another unit's run
 * and no run read the same.
 */
async function unitRun(
  deps: Pick<UnitRunDeps, 'db' | 'tenantId' | 'unitId'>,
  rawRunId: string | undefined
) {
  const runId = requireUuid(rawRunId, 'id')
  const run = await getRun(deps.db, deps.tenantId, runId)
  if (!run || run.domain !== deps.unitId) throw new NotFoundError('Agent run not found')
  return run
}

/**
 * Answer an ask on a run of the unit's OWN agent through the unit's own door
 * (`RequestCtx.answerAgentRun`). **The unit's route guard is the permission**: no run visibility,
 * no `approvers` policy and no assignees are asked, so any person the unit's route lets through
 * may answer, whoever started the run. What stays: the run must be this unit's and this tenant's
 * (404 otherwise, as none), the ask must be on it (404), and steps 4–8 of `answerInterrupt`
 * — the schema (400), the compare-and-set (409), the timeline row, the resume, the activity row.
 */
export async function answerUnitInterrupt(
  deps: UnitRunDeps,
  answer: {
    runId: string | undefined
    interruptId: string | undefined
    status: 'resolved' | 'cancelled'
    payload?: unknown
  }
): Promise<AgentRunInterrupt> {
  const run = await unitRun(deps, answer.runId)
  const interruptId = requireUuid(answer.interruptId, 'interruptId')
  const interrupt = await getInterrupt(deps.db, deps.tenantId, run.id, interruptId)
  if (!interrupt) throw new NotFoundError('Interrupt not found')
  return settleAnswer(deps, { id: deps.user.id, actor: deps.actor }, run, interrupt, answer)
}

/** `requestCancel`, then the `agent_run.cancelled` / `agent_run.cancel_requested` activity row. */
export async function cancelAndRecord(
  deps: Pick<UnitRunDeps, 'db' | 'runs' | 'tenantId' | 'realtime' | 'defer'>,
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
 * run must be this unit's and this tenant's (404 otherwise, as none); then as `cancelRunAs`:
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
