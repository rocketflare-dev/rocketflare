/**
 * Reading runs as a person: the runs list, one run (bare, whole, as AG-UI, as a timeline) and the
 * read path every one of them shares. Each function takes the reader's scope — `db`, `tenantId`
 * from the auth context, and the viewer — and applies the one visibility rule (`visibility.ts`), so
 * a route that lists or reads runs cannot widen what a person sees.
 *
 * **The read path's order is the contract**: look the run up (tenant + visibility, `requireRun`),
 * read the log, settle (`settleOnRead`), THEN read the asks. Reading the asks before the settle
 * returns a `pending` ask beside a `cancelled` run, which is a screen nobody can act on.
 */

import { runSpend } from '@rocketflare/kit-ai/spend/usage'
import type { AgentRunAguiResponse } from '@rocketflare/kit-contracts/ai/agui'
import type {
  AgentRun,
  AgentRunListItem,
  AgentRunListQuery,
  AgentRunTimeline,
  AgentRunWithEvents,
} from '@rocketflare/kit-contracts/registry/agents'
import { isRunActive } from '@rocketflare/kit-contracts/registry/agents'
import { newestFirst } from '@rocketflare/kit-core/db/internal/order'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import { pageWindow } from '@rocketflare/kit-core/http/pagination'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { and, count, eq, gte, isNull, lt } from 'drizzle-orm'
import { runAssignedTo } from '../interrupts/internal/hitl'
import { listInterrupts, toAgentRunInterrupt } from '../interrupts/internal/interrupts'
import { listDecisions } from '../runtime/internal/decisions'
import { projectRunToAgui } from './agui-projection'
import { listArtifacts, toAgentArtifact } from './internal/artifacts'
import {
  type AgentRunEngine,
  expireParkedRun,
  getRun,
  listEvents,
  reconcileRun,
  toAgentRun,
  toAgentRunEvent,
} from './internal/runs'
import { type AgentRunRow, agentRuns } from './tables/agent-runs'

/** The realtime handle these services forward to the run runtime. */
export type RunRealtime = Realtime

import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { Defer } from '@rocketflare/kit-core/platform/types'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import type { AgentsConfig } from '../config'
import type { AgentDirectory } from '../definition'
import type { AgentsDatabase } from '../internal/database'
import { announceRunSettled, type SettledDeps } from './internal/settled'
import { nudgeSubject } from './internal/subject'
import { canSeeRun, type RunCaller, visibleRunsSql } from './internal/visibility'
import { runTimeline } from './timeline'

/**
 * Who is reading, in which tenant. `tenantId` is the auth context's, never the request's; `auth`
 * carries the ability every read asserts (`read AgentRun`) before its first query.
 */
interface RunReadScope {
  db: AgentsDatabase
  tenantId: string
  auth: RunCaller
}

/**
 * What settling a stale run needs: the run engine (`platform.runs`), the app's agents (an expired ask under
 * `hitl.onTimeout: 'reject'` is answered rather than cancelled), `realtime` for its nudges, and
 * what announcing the settle needs (`settled`, `defer`): a run settled here has no Workflow step to
 * announce it, so the read does, after its response.
 */
interface RunSettleDeps {
  db: AgentsDatabase
  runs: AgentRunEngine | null
  agents: AgentDirectory
  realtime?: RunRealtime
  settled: SettledDeps
  defer: Defer
}

/** A read that may settle the run it reads. */
type RunReadDeps = RunReadScope & RunSettleDeps

/**
 * Tenant-scoped lookup plus the ownership check: another member's run is the same 404 as none.
 * READ access also reaches an assignee of one of the run's asks — they were asked to decide, and
 * the run's timeline is what explains the question. Cancel and steer stay with `canSeeRun`.
 *
 * First `read AgentRun` (403), then the id's shape (404 `Not found: id` — the raw path param is
 * accepted, so a caller without the permission sees the 403 whatever the id), then the row.
 */
export async function requireRun(
  scope: RunReadScope,
  runId: string | undefined
): Promise<AgentRunRow> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'AgentRun')
  const id = requireUuid(runId, 'id')
  const row = await getRun(db, tenantId, id)
  if (!row) throw new NotFoundError('Agent run not found')
  if (!canSeeRun(auth, row) && !(await runAssignedTo(db, tenantId, row.id, auth.user.id))) {
    throw new NotFoundError('Agent run not found')
  }
  return row
}

/**
 * The second half of the read path: settle a stale active row against the runtime.
 * `expireParkedRun` sits beside `reconcileRun` because they answer the same question for the two
 * halves of "active" — `reconcileRun` settles a `queued`/`running` row whose instance is gone, and
 * `expireParkedRun` settles an `awaiting_input` row whose asks have all passed their deadline.
 * Without it a park whose instance died holds the exclusive slot forever.
 *
 * `lastEventAt` is passed by every caller that has the run's events in hand, and it is why this is
 * split out of {@link loadRun} at all. `reconcileRun` costs a Workflow `instance.status()`
 * subrequest per call, and the run page re-reads a run on EVERY new `seq` the live stream reports
 * — several a second on a bursty run, per viewer. A run that wrote a durable event two seconds ago
 * is alive by definition, so the newest event's timestamp answers the question for free and the
 * binding is never touched. A caller with no events passes nothing and reconciles as it always did.
 */
export async function settleOnRead(
  deps: RunSettleDeps,
  row: AgentRunRow,
  options?: { lastEventAt?: Date | null }
): Promise<AgentRunRow> {
  const { db, runs, agents, realtime } = deps
  // The app's matrix, from the units the settle is announced to: who hears the subject change.
  const roles = roleMatrixOf(deps.settled.units)
  const reconciled = await reconcileRun(db, runs, row, options)
  // Settled here, from the engine's answer: the people on the run's subject hear of it too.
  if (reconciled.status !== row.status) nudgeSubject(db, realtime, reconciled, roles)
  const settled = await expireParkedRun(db, reconciled, roles, realtime, new Date(), {
    runs,
    agents,
  })
  // Settled by this read: announced once (`run:<id>`) after the response, never its failure.
  if (isRunActive(row.status) && !isRunActive(settled.status)) {
    const params = { runId: settled.id, tenantId: settled.tenantId }
    deps.defer(() => announceRunSettled(db, deps.settled, params))
  }
  return settled
}

/**
 * The read path for one run in one call: tenant-scoped, ownership-checked, then reconciled — for a
 * caller with no events in hand to prove the run is alive (the live stream's open, `?events=0`).
 */
export async function loadRun(deps: RunReadDeps, runId: string | undefined): Promise<AgentRunRow> {
  return settleOnRead(deps, await requireRun(deps, runId))
}

/**
 * The runs list: the tenant's runs this viewer may see, newest first, filtered by the query. A
 * child is reached through its parent, so top-level runs only unless `parentRunId` asks for one
 * run's children. Each item names its requester, joined through a row already filtered to this
 * tenant, so it names only people who started a run here.
 */
export async function listRuns(
  scope: RunReadScope,
  query: AgentRunListQuery
): Promise<{ items: AgentRunListItem[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'AgentRun')
  const { limit, offset } = pageWindow(query)
  const where = and(
    eq(agentRuns.tenantId, tenantId),
    visibleRunsSql(auth),
    query.agentKey ? eq(agentRuns.agentKey, query.agentKey) : undefined,
    query.domain ? eq(agentRuns.domain, query.domain) : undefined,
    query.status ? eq(agentRuns.status, query.status) : undefined,
    query.batchId ? eq(agentRuns.batchId, query.batchId) : undefined,
    query.parentRunId
      ? eq(agentRuns.parentRunId, query.parentRunId)
      : isNull(agentRuns.parentRunId),
    query.since ? gte(agentRuns.createdAt, query.since) : undefined,
    query.until ? lt(agentRuns.createdAt, query.until) : undefined,
    query.agentVersion ? eq(agentRuns.agentVersion, query.agentVersion) : undefined,
    // A label filter, ANDed with `visibleRunsSql` above: it narrows what this viewer sees, never
    // widens it, so filtering on a record says nothing about runs about it they may not see.
    query.subjectType ? eq(agentRuns.subjectType, query.subjectType) : undefined,
    query.subjectId ? eq(agentRuns.subjectId, query.subjectId) : undefined
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({ run: agentRuns, requesterName: users.name })
      .from(agentRuns)
      .leftJoin(users, eq(users.id, agentRuns.requestedByUserId))
      .where(where)
      .orderBy(newestFirst(agentRuns.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(agentRuns).where(where),
  ])
  const items: AgentRunListItem[] = rows.map(({ run, requesterName }) => ({
    ...toAgentRun(run),
    requestedBy:
      run.requestedByUserId && requesterName !== null
        ? { id: run.requestedByUserId, name: requesterName }
        : null,
  }))
  return { items, total: total?.n ?? 0 }
}

/**
 * The bare row (`GET /runs/:id?events=0`): one indexed read instead of the whole log, for a client
 * tailing the events over the stream that only wants the row the nudge refreshes. It has no events
 * to prove liveness with, so it reconciles unconditionally.
 */
export async function getRunRow(deps: RunReadDeps, runId: string | undefined): Promise<AgentRun> {
  return toAgentRun(await loadRun(deps, runId))
}

/**
 * The whole run (`GET /runs/:id`): the row, its events, asks, artifacts, decisions, spend and
 * requester. The log is read BEFORE the settle, because its newest row's timestamp is what buys
 * the Workflow subrequest away; nothing is lost by that, since settling a run writes no event. The
 * asks are read AFTER it, because `expireParkedRun` is exactly the thing that rewrites them.
 */
export async function getRunDetail(
  deps: RunReadDeps,
  runId: string | undefined
): Promise<AgentRunWithEvents> {
  const { db, tenantId } = deps
  const row = await requireRun(deps, runId)
  const events = await listEvents(db, tenantId, row.id)
  const run = await settleOnRead(deps, row, { lastEventAt: events.at(-1)?.at ?? null })
  const [interrupts, artifacts, decisions, usage, requester] = await Promise.all([
    listInterrupts(db, tenantId, run.id),
    listArtifacts(db, tenantId, run.id),
    listDecisions(db, tenantId, run.id),
    runSpend(db, tenantId, run.id),
    // Named through the run, which is already this tenant's and visible to the caller.
    run.requestedByUserId
      ? db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, run.requestedByUserId))
          .then(found => found[0] ?? null)
      : Promise.resolve(null),
  ])
  return {
    ...toAgentRun(run),
    requestedBy: requester,
    events: events.map(toAgentRunEvent),
    interrupts: interrupts.map(toAgentRunInterrupt),
    artifacts: artifacts.map(toAgentArtifact),
    decisions,
    usage,
  }
}

/**
 * The same run projected into AG-UI (`GET /runs/:id/agui`), with `lastSeq` — the cursor a client
 * hands `?afterSeq=` to tail from here (AG-UI events carry no sequence of their own, so without it
 * every reconnect replays the whole run). Log first (it proves liveness), settle, then the asks.
 */
export async function getRunAgui(
  deps: RunReadDeps,
  runId: string | undefined
): Promise<AgentRunAguiResponse> {
  const { db, tenantId } = deps
  const row = await requireRun(deps, runId)
  const events = await listEvents(db, tenantId, row.id)
  const run = await settleOnRead(deps, row, { lastEventAt: events.at(-1)?.at ?? null })
  const [interrupts, artifacts] = await Promise.all([
    listInterrupts(db, tenantId, run.id),
    listArtifacts(db, tenantId, run.id),
  ])
  return {
    events: projectRunToAgui(toAgentRun(run), events.map(toAgentRunEvent), {
      interrupts: interrupts.map(toAgentRunInterrupt),
      artifacts: artifacts.map(toAgentArtifact),
    }),
    lastSeq: events.at(-1)?.seq ?? 0,
  }
}

/**
 * The inspector (`GET /runs/:id/timeline`, `runTimeline`). Read-only — it does not settle a lost
 * run, so it shows the row as it is.
 */
export async function getRunTimeline(
  scope: RunReadScope & { cfg: AgentsConfig; agents: AgentDirectory },
  runId: string | undefined
): Promise<AgentRunTimeline> {
  return runTimeline(scope.db, scope.cfg, scope.agents, await requireRun(scope, runId))
}
