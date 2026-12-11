/**
 * A person's side of a run's asks: the inbox, and answering one. Both apply the run rules
 * themselves (`visibility.ts` + `hitl.ts`), so a route that calls them cannot widen who sees an
 * ask or who may answer it.
 *
 * Separate from `interrupts.ts` (the ask rows) and `hitl.ts` (timing and routing) because
 * answering settles the run's park (`resumeRun`, `nudgeOrRestartInstance`), and `runs.ts` already
 * imports both of those: putting this there would close an import cycle.
 */
import type {
  AgentRunInterrupt,
  InterruptInboxItem,
  InterruptInboxQuery,
} from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ConflictError, ForbiddenError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { rolesOf } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import { pageWindow } from '@rocketflare/kit-core/http/pagination'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { and, count, desc, eq, inArray, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm'
import type { AgentsDatabase } from '../internal/database'
import {
  type AgentRunEngine,
  appendEventAtomic,
  getRun,
  nudgeInterrupts,
  nudgeOrRestartInstance,
  nudgeRun,
  resumeRun,
} from '../runs/internal/runs'
import {
  type AgentDirectory,
  adminUnitsOf,
  approversFor,
  canAnswerRun,
  canSeeRun,
  isRunAdmin,
  type RunCaller,
  runAdminRoles,
  visibleRunsSql,
} from '../runs/internal/visibility'
import type { RunRealtime } from '../runs/run-reads'
import { agentRuns } from '../runs/tables/agent-runs'
import { assignedToSql, canAnswerAsk, runAssignedTo } from './internal/hitl'
import {
  getInterrupt,
  listInterrupts,
  resolveInterrupt,
  toAgentRunInterrupt,
  validateAnswer,
} from './internal/interrupts'
import { agentRunInterrupts } from './tables/agent-run-interrupts'

/** Who reads or answers, in which tenant, and the agent registry the approver rules read. */
interface AskScope {
  db: AgentsDatabase
  /** The auth context's tenant, never the request's. */
  tenantId: string
  /** Carries the ability each entry point asserts first (`read` / `update AgentRun`). */
  auth: RunCaller
  agents: AgentDirectory
}

/** What answering needs on top: the run engine (`platform.runs`), nudges, and `defer` for the activity row. */
interface AnswerDeps extends AskScope {
  runs: AgentRunEngine | null
  realtime: RunRealtime
  defer: Defer
}

/**
 * Answer one of a run's asks. **Eight steps, and each is a precondition for the next** — the
 * order is the design, not an accident of writing:
 *
 *  0. `update AgentRun` (403), then both ids' shape (404 `Not found: id` / `interruptId`)
 *  1. the run must exist and be visible → 404 (another tenant's, or another member's, never
 *     exists); an assignee of one of its asks may see it though it is not theirs
 *  2. the ask must exist on that run → 404 `Interrupt not found`
 *  3. the caller must be allowed to answer → 403: an assigned ask, an assignee or the run's admin;
 *     otherwise the agent's `approvers` rule (`canAnswerRun`)
 *  4. the answer must validate against the ask's own schema → 400 with the zod issues
 *     (`validateAnswer`)
 *  5. `resolveInterrupt` is ONE compare-and-set on `pending` → null is 409 `interrupt_not_pending`,
 *     which is what makes "two people answer at once" one 200, one 409 and ONE side effect
 *  6. the timeline gets an `interrupt.resolved` row (`appendEventAtomic`: a steering note may be
 *     racing a step's emitter for `seq`)
 *  7. **only when nothing is still pending**, `resumeRun` and then wake the instance. A turn with
 *     three gated calls parks ONCE and needs all three answers; resuming early re-enters the loop
 *     with unanswered asks
 *  8. activity + nudges, and the answered ask back
 *
 * Step 7 is also where **the answer IS the transition** lives: `resumeRun` flips
 * `awaiting_input → running` BEFORE `nudgeOrRestartInstance`, which is the only reason a restarted
 * instance's `claim` step — whose predicate is the narrow `queued|running` — finds anything at all.
 *
 * This never runs an agent: it is a row write and a nudge to a Workflow.
 */
export async function answerInterrupt(
  deps: AnswerDeps,
  answer: {
    /** The raw path params: checked as UUIDs AFTER the ability, so the 403 comes first. */
    runId: string | undefined
    interruptId: string | undefined
    status: 'resolved' | 'cancelled'
    payload?: unknown
  }
): Promise<AgentRunInterrupt> {
  const { db, tenantId, auth, agents } = deps
  assertCan(auth.ability, 'update', 'AgentRun')
  const runId = requireUuid(answer.runId, 'id')
  const interruptId = requireUuid(answer.interruptId, 'interruptId')
  const userId = auth.user.id

  const run = await getRun(db, tenantId, runId)
  const interrupt = run ? await getInterrupt(db, tenantId, runId, interruptId) : null
  // An assignee of THIS ask may see the run though it is not theirs; anyone else needs the run.
  const assigned = interrupt !== null && (await runAssignedTo(db, tenantId, runId, userId))
  if (!run || (!canSeeRun(auth, run) && !assigned)) throw new NotFoundError('Agent run not found')
  if (!interrupt) throw new NotFoundError('Interrupt not found')
  const may = await canAnswerAsk(
    db,
    { id: userId, isRunAdmin: isRunAdmin(auth, run) },
    interrupt,
    () => canAnswerRun(auth, agents, run)
  )
  if (!may) {
    throw new ForbiddenError(
      interrupt.assigneeUserIds.length || interrupt.assigneeGroupIds.length
        ? 'This question is assigned to somebody else'
        : 'Only an administrator may answer this agent'
    )
  }

  return settleAnswer(deps, { id: userId, actor: auth.actor }, run, interrupt, answer)
}

/**
 * Steps 4–8 of an answer, once a door has decided who may give it: validate against the ask's own
 * schema (400), ONE compare-and-set on `pending` (409 `interrupt_not_pending`), the timeline row,
 * resume and wake only when nothing is still pending, then the activity row and the nudges.
 */
async function settleAnswer(
  deps: Pick<AnswerDeps, 'db' | 'runs' | 'tenantId' | 'realtime' | 'defer'>,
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
 * (404 otherwise, as none), the ask must be on it (404), and steps 4–8 of {@link answerInterrupt}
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

/**
 * SQL: the ask is ADDRESSED to this reader — the same people `recipientsFor` notifies. Assigned:
 * the reader is an assignee. Otherwise the agent's `approvers`: `'admin'` (and a run nobody
 * requested) → the organisation's run admins by MEMBERSHIP role (`runAdminRoles`: owners and
 * admins in the kit's matrix), so a support visitor or a
 * platform admin is not counted as asked; `'requester'` → whoever started the run. An admin of a
 * unit through a domain grant is one of its runs' admins.
 */
function addressedToSql(scope: AskScope): SQL {
  const { db, auth, tenantId, agents } = scope
  const userId = auth.user.id
  const role = auth.tenantUser?.role
  const isTenantAdmin = role != null && runAdminRoles(rolesOf(auth)).includes(role)
  const units = isTenantAdmin ? [] : adminUnitsOf(auth)
  // Plain strings: the column's type is the registry's key union, and the filter narrows nothing.
  const adminKeys: string[] = agents.keys().filter(key => approversFor(agents, key) === 'admin')
  const agentKey = sql<string>`${agentRuns.agentKey}`
  const unassigned = sql`cardinality(${agentRunInterrupts.assigneeUserIds}) = 0 AND cardinality(${agentRunInterrupts.assigneeGroupIds}) = 0`
  const byAgentRule = and(
    eq(agentRuns.tenantId, tenantId),
    isTenantAdmin
      ? or(
          adminKeys.length ? inArray(agentKey, adminKeys) : undefined,
          isNull(agentRuns.requestedByUserId),
          eq(agentRuns.requestedByUserId, userId)
        )
      : or(
          and(
            eq(agentRuns.requestedByUserId, userId),
            adminKeys.length ? notInArray(agentKey, adminKeys) : undefined
          ),
          // An admin of a unit through a domain grant is one of its runs' admins
          // (`recipientsFor`): its `approvers: 'admin'` asks and its system runs' asks.
          units.length
            ? and(
                inArray(agentRuns.domain, units),
                or(
                  adminKeys.length ? inArray(agentKey, adminKeys) : undefined,
                  isNull(agentRuns.requestedByUserId)
                )
              )
            : undefined
        )
  )
  return or(
    assignedToSql(tenantId, userId),
    and(
      unassigned,
      inArray(
        agentRunInterrupts.runId,
        db.select({ id: agentRuns.id }).from(agentRuns).where(byAgentRule)
      )
    )
  ) as SQL
}

/**
 * The inbox: every ask in this tenant the reader can SEE, newest first. A member sees the asks of
 * runs they may see (the same predicate as the runs list, because "can I see this run" and "can I
 * see its questions" must never be two rules) and every ask assigned to them; admin+ every run's.
 * `mine` narrows it to the asks addressed to the reader ({@link addressedToSql}).
 *
 * `canAnswer` travels per item rather than filtering the list: a member under `approvers: 'admin'`
 * is supposed to see that their run is waiting on somebody, and the UI renders it read-only.
 */
export async function listInterruptInbox(
  scope: AskScope,
  query: InterruptInboxQuery
): Promise<{ items: InterruptInboxItem[]; total: number }> {
  const { db, tenantId, auth, agents } = scope
  assertCan(auth.ability, 'read', 'AgentRun')
  const userId = auth.user.id
  const { limit, offset } = pageWindow(query)
  const visible = visibleRunsSql(auth)
  const runsWhere = and(eq(agentRuns.tenantId, tenantId), visible)
  const where = and(
    eq(agentRunInterrupts.tenantId, tenantId),
    eq(agentRunInterrupts.status, query.status),
    // The asks of runs the caller may see, and — for a member — every ask assigned to them.
    or(
      inArray(
        agentRunInterrupts.runId,
        db.select({ id: agentRuns.id }).from(agentRuns).where(runsWhere)
      ),
      visible === undefined ? undefined : assignedToSql(tenantId, userId)
    ),
    query.mine ? addressedToSql(scope) : undefined
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({ interrupt: agentRunInterrupts, run: agentRuns })
      .from(agentRunInterrupts)
      .innerJoin(agentRuns, eq(agentRuns.id, agentRunInterrupts.runId))
      .where(where)
      .orderBy(desc(agentRunInterrupts.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(agentRunInterrupts).where(where),
  ])
  // Which of these assigned asks are the caller's: one query, not one per row.
  const assignedRows = rows.filter(
    ({ interrupt }) => interrupt.assigneeUserIds.length || interrupt.assigneeGroupIds.length
  )
  const assignedIds = new Set(
    assignedRows.length
      ? (
          await db
            .select({ id: agentRunInterrupts.id })
            .from(agentRunInterrupts)
            .where(
              and(
                eq(agentRunInterrupts.tenantId, tenantId),
                inArray(
                  agentRunInterrupts.id,
                  assignedRows.map(r => r.interrupt.id)
                ),
                assignedToSql(tenantId, userId)
              )
            )
        ).map(r => r.id)
      : []
  )
  const items: InterruptInboxItem[] = rows.map(({ interrupt, run }) => ({
    ...toAgentRunInterrupt(interrupt),
    run: {
      id: run.id,
      agentKey: run.agentKey,
      status: run.status,
      requestedByUserId: run.requestedByUserId,
      createdAt: run.createdAt,
    },
    canAnswer:
      interrupt.assigneeUserIds.length || interrupt.assigneeGroupIds.length
        ? isRunAdmin(auth, run) || assignedIds.has(interrupt.id)
        : canAnswerRun(auth, agents, run),
  }))
  return { items, total: total?.n ?? 0 }
}
