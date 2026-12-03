/**
 * The agents' cron work, run by kit-agents' unit (`kit-unit.ts`) from the app's `kit.units`: the
 * nightly retention of the tool-loop journal and the audit record, and the hourly sweep of lost
 * runs and the ask reminders. Each spans every tenant in one statement or one batch.
 */
import { ACTIVE_RUN_STATUSES } from '@rocketflare/kit-contracts/registry/agents'
import { affected } from '@rocketflare/kit-core/db/client'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { RoleMatrix } from '@rocketflare/kit-core/permissions/roles'
import { and, asc, eq, exists, inArray, isNull, lt, sql } from 'drizzle-orm'
import type { AgentDirectory } from '../definition'
import { auditEvents } from '../governance/tables/audit-events'
import type { AgentsDatabase } from '../internal/database'
import { claimReminder, notifyApprovers } from '../interrupts/hitl'
import { agentRunInterrupts } from '../interrupts/tables/agent-run-interrupts'
import { agentRunTurns } from '../runtime/tables/agent-run-turns'
import { type AgentRunEngine, sweepRun } from './internal/runs'
import { announceRunSettled, type SettledDeps } from './internal/settled'
import { agentRunEvents } from './tables/agent-run-events'
import { agentRuns } from './tables/agent-runs'

/**
 * Drop the tool-loop journal (`agent_run_turns`) of runs that settled more than
 * `AGENT_TRANSCRIPT_RETENTION_DAYS` ago — after that a strict replay of the run reports a miss,
 * which is the documented trade. ONE statement across every tenant, like the span prune: a row
 * goes when it is itself older than the cutoff (the `(tenant_id, updated_at)` index) AND its run
 * settled before it. An ACTIVE run's journal is never touched however old it is — `finished_at`
 * stays NULL until the run settles, and a parked run resumes from it.
 */
export async function runPruneAgentTurns(
  db: AgentsDatabase,
  retentionDays: number,
  now = new Date()
) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  const turns = affected(
    await db.delete(agentRunTurns).where(
      and(
        lt(agentRunTurns.updatedAt, cutoff),
        exists(
          db
            .select({ one: sql`1` })
            .from(agentRuns)
            .where(and(eq(agentRuns.id, agentRunTurns.runId), lt(agentRuns.finishedAt, cutoff)))
        )
      )
    )
  )
  return { turns, cutoff: cutoff.toISOString() }
}

/**
 * Drop audit events older than `AGENT_AUDIT_RETENTION_DAYS` (190). ONE statement across every
 * tenant, like the span prune: the cutoff is answered from the `(tenant_id, at)` index, and one
 * DELETE per tenant would cost a round trip each under `neon`. Nightly — the window is months, so
 * an hourly prune would only wake an idle compute for nothing.
 */
export async function runPruneAuditEvents(
  db: AgentsDatabase,
  retentionDays: number,
  now = new Date()
) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  const events = affected(await db.delete(auditEvents).where(lt(auditEvents.at, cutoff)))
  return { events, cutoff: cutoff.toISOString() }
}

/**
 * An active run whose row has not changed for this long is checked against the runtime.
 * An idleness test, not the cadence: the hourly sweep checks every run idle this long by then.
 */
export const SWEEP_STALE_MS = 10 * 60 * 1000
/** Runs checked per (hourly) sweep: each costs a Workflow `status()` subrequest. Oldest first. */
export const SWEEP_BATCH = 100

/**
 * Find active runs nobody has touched for {@link SWEEP_STALE_MS} — across every tenant, which is
 * why it runs from the cron — and hand each to `sweepRun`, which settles only what the runtime says has
 * ended. The newest event time goes with each row so a run that wrote an event recently is never
 * probed. One failing row is logged and skipped: the next sweep tries it again.
 */
export async function runSweepLostRuns(
  db: AgentsDatabase,
  runs: AgentRunEngine | null,
  agents: AgentDirectory,
  logger: Logger,
  settled: SettledDeps,
  now = new Date()
) {
  const stale = new Date(now.getTime() - SWEEP_STALE_MS)
  const candidates = await db
    .select({
      run: agentRuns,
      // Text, parsed below: a raw subquery's timestamp comes back as a string from both drivers.
      lastEventAt: sql<
        string | null
      >`(SELECT max(${agentRunEvents.at})::text FROM ${agentRunEvents} WHERE ${agentRunEvents.runId} = ${agentRuns.id})`,
    })
    .from(agentRuns)
    .where(and(inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]), lt(agentRuns.updatedAt, stale)))
    .orderBy(asc(agentRuns.updatedAt))
    .limit(SWEEP_BATCH)
  // The app's matrix, from the units the settle is announced to: who hears the subject change.
  const roles = roleMatrixOf(settled.units)
  const counts = { checked: candidates.length, dispatched: 0, settled: 0, failed: 0 }
  for (const { run, lastEventAt } of candidates) {
    try {
      const at = lastEventAt ? new Date(lastEventAt) : null
      const { action } = await sweepRun(db, runs, run, { agents, roles, lastEventAt: at })
      if (action !== 'none') counts[action]++
      // Settled here, with no Workflow step to announce it: once (`run:<id>`), never throws.
      if (action === 'settled') {
        await announceRunSettled(db, settled, { runId: run.id, tenantId: run.tenantId })
      }
    } catch (err) {
      counts.failed++
      logger.warn({ err, runId: run.id }, 'sweepLostRuns: could not check run')
    }
  }
  return counts
}

/** Reminders sent per sweep. */
export const REMIND_BATCH = 100

/**
 * Remind whoever can answer an ask that is still pending past its `remind_at`
 * (`meta.hitl.remindAfter`) — ONCE: `claimReminder` is a compare-and-set on `reminded_at`. Across
 * every tenant, which is why it runs from the cron; each reminder then goes through the tenant-scoped
 * `notifyApprovers`. An ask of an agent no longer registered is reminded under `requester`.
 */
export async function runSendReminders(
  db: AgentsDatabase,
  agents: AgentDirectory,
  matrix: RoleMatrix<string>,
  logger: Logger,
  now = new Date()
) {
  const due = await db
    .select({ ask: agentRunInterrupts, run: agentRuns })
    .from(agentRunInterrupts)
    .innerJoin(agentRuns, eq(agentRuns.id, agentRunInterrupts.runId))
    .where(
      and(
        eq(agentRunInterrupts.status, 'pending'),
        isNull(agentRunInterrupts.remindedAt),
        lt(agentRunInterrupts.remindAt, now)
      )
    )
    .orderBy(asc(agentRunInterrupts.remindAt))
    .limit(REMIND_BATCH)
  let sent = 0
  for (const { ask, run } of due) {
    try {
      if (!(await claimReminder(db, ask))) continue
      const meta = agents.get(run.agentKey)?.meta
      await notifyApprovers(
        db,
        run,
        meta?.title ?? run.agentKey,
        meta?.approvers ?? 'requester',
        ask,
        undefined,
        matrix,
        {
          reminder: true,
        }
      )
      sent++
    } catch (err) {
      logger.warn({ err, interruptId: ask.id }, 'sendReminders: could not remind')
    }
  }
  return { due: due.length, sent }
}
