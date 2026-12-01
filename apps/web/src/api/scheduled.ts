/**
 * Cron dispatcher: tasks are registered per cron EXPRESSION and looked up by the tick's cron,
 * so adding a schedule is one entry in `[triggers] crons` (wrangler.toml — both files) and one
 * entry here. Every task is try/caught and logged individually; one failing task never blocks
 * the others. The Worker's `scheduled` entry (`platform/cloudflare/scheduled.ts`) builds the
 * invocation — config validated the same way `fetch` does it, the platform, the database opener —
 * and calls `dispatchScheduled`; the tick's handle closes after everything a task deferred.
 */
import { ACTIVE_RUN_STATUSES } from '@rocketflare/shared/ai/agents'
import { and, asc, eq, exists, inArray, isNull, lt, sql } from 'drizzle-orm'
import type { AppConfig } from '../config'
import { affected, type Database } from '../db/client'
import {
  agentRunEvents,
  agentRunInterrupts,
  agentRuns,
  agentRunTurns,
  aiSpans,
  auditEvents,
  pluginEvents,
  userSessions,
} from '../db/schema'
import type { Invocation } from '../platform/host'
import type { Platform } from '../platform/types'
import { serverUnits } from '../units/server'
import { pruneMagicLinkTokens } from './auth/magic-link'
import { claimReminder, notifyApprovers } from './services/agents/hitl'
// The app's agents, until each task receives them from the host instead of this module's import.
import { agentDirectory } from './services/agents/registry'
import { type AgentRunEngine, sweepRun } from './services/agents/runs'
import { tenantsWithUnitOff } from './services/domain-switch'
import { pruneInvitationSendCounters, pruneInvitations } from './services/invitations'
import { runPruneMcp } from './services/mcp/retention'
import { prunePendingUploads } from './services/uploads/service'
import type { AppBindings } from './types'
import { type Logger, loggerFor } from './utils/core/logger'
import { pruneTenantCreationCounters } from './utils/db/tenant-helpers'

export interface TaskContext {
  env: AppBindings
  config: AppConfig
  db: Database
  logger: Logger
  /**
   * The tick's platform (`src/platform/types.ts`), built once per tick by the app's host: a task
   * reaches every runtime capability through it, never through `env`.
   */
  platform: Platform
  /**
   * `ctx.waitUntil` — for fire-and-forget side effects that must outlive the task. Recorded: the
   * tick's database handle closes only after every promise handed here has settled.
   */
  waitUntil: (p: Promise<unknown>) => void
  /**
   * The organisations where this task's unit is turned off (Settings → Domains). A task made with
   * `perTenantTask` never sees them — the kit leaves them out of its iteration. An `allTenants`
   * task is handed them to skip where that is right: off means the unit's code does not run for
   * that organisation, and work it enqueues there is refused anyway (a job of an off unit is
   * dropped, an agent run refused). Absent for a core task.
   */
  tenantsOff?: ReadonlySet<string>
}

export interface ScheduledTask {
  name: string
  run(ctx: TaskContext): Promise<void>
  /**
   * Set by `perTenantTask` (`@/plugins/api`): the kit calls the task once per organisation and
   * never for one where its unit is off. What a unit's task should be.
   */
  readonly perTenant?: true
  /**
   * A unit's task that genuinely spans every organisation — a cleanup that must also clear where
   * the unit is off, one statement over every tenant — says so here and skips `tenantsOff` itself.
   * This is the one explicit opt-out of the kill switch for a cron task. A unit's task that is
   * neither fails the config test, and the scheduler refuses it ({@link UnitTaskUndeclaredError})
   * wherever its unit is off for some organisation.
   */
  readonly allTenants?: true
}

/**
 * A unit's cron task that is neither `perTenantTask(...)` nor `allTenants: true`, refused because
 * its unit is turned off for at least one organisation: run as it is, it would run that unit's
 * code there. Reported as the task's failure; the other tasks still run.
 */
export class UnitTaskUndeclaredError extends Error {
  constructor(
    readonly unitId: string,
    readonly task: string
  ) {
    super(
      `${unitId}: cron task '${task}' was not run — '${unitId}' is turned off for some ` +
        'organisation, and the task is neither perTenantTask(...) nor allTenants: true'
    )
    this.name = 'UnitTaskUndeclaredError'
  }
}

export interface TaskReport {
  cron: string
  task: string
  status: 'ok' | 'failed'
  durationMs: number
  error?: unknown
}

/**
 * Expired sessions, expired/consumed magic links, expired invitations older than 30 days, and the
 * daily invitation-mail and organisation-creation counters from before yesterday.
 */
export async function runPruneExpired(db: Database) {
  const sessions = (
    await db
      .delete(userSessions)
      .where(sql`${userSessions.expiresAt} < now()`)
      .returning({ id: userSessions.id })
  ).length
  const magicLinks = await pruneMagicLinkTokens(db)
  const invitations = await pruneInvitations(db)
  const invitationSendCounters = await pruneInvitationSendCounters(db)
  const tenantCreationCounters = await pruneTenantCreationCounters(db)
  return { sessions, magicLinks, invitations, invitationSendCounters, tenantCreationCounters }
}

/** Nightly prune of expired rows: counts are logged so the run is auditable. */
export const pruneExpired: ScheduledTask = {
  name: 'pruneExpired',
  async run({ db, logger }) {
    const counts = await runPruneExpired(db)
    logger.info(counts, 'pruneExpired: removed expired sessions, magic links and invitations')
  },
}

/**
 * Drop `ai_spans` older than `OBSERVABILITY_SPAN_RETENTION_DAYS`. The local trace store is
 * written on every traced request whether or not a backend is configured, so without this it grows
 * for ever.
 *
 * ONE statement for every tenant, not one DELETE per tenant: a cross-tenant cutoff does not read
 * the whole table — Postgres answers
 * `started_at < $1` from the `(tenant_id, started_at)` index with a bitmap scan when the cutoff is
 * selective, and a sequential scan only when most rows are going anyway. Per tenant would cost
 * `tenants / 10` round trips, each its own HTTP request under `neon`: minutes for a large
 * fleet.
 */
export async function runPruneAiSpans(db: Database, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  // No `.returning()`: a first prune after a busy fortnight can be a lot of rows, and the ids are
  // not needed — both drivers report the affected count, which `affected()` reads.
  const spans = affected(await db.delete(aiSpans).where(lt(aiSpans.startedAt, cutoff)))
  return { spans, cutoff: cutoff.toISOString() }
}

/**
 * Drop the tool-loop journal (`agent_run_turns`) of runs that settled more than
 * `AGENT_TRANSCRIPT_RETENTION_DAYS` ago — after that a strict replay of the run reports a miss,
 * which is the documented trade. ONE statement across every tenant, like the span prune: a row
 * goes when it is itself older than the cutoff (the `(tenant_id, updated_at)` index) AND its run
 * settled before it. An ACTIVE run's journal is never touched however old it is — `finished_at`
 * stays NULL until the run settles, and a parked run resumes from it.
 */
export async function runPruneAgentTurns(db: Database, retentionDays: number, now = new Date()) {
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
export async function runPruneAuditEvents(db: Database, retentionDays: number, now = new Date()) {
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
 * Find active runs nobody has touched for {@link SWEEP_STALE_MS} — across every tenant, which is why
 * it lives here — and hand each to `sweepRun`, which settles only what the runtime says has
 * ended. The newest event time goes with each row so a run that wrote an event recently is never
 * probed. One failing row is logged and skipped: the next sweep tries it again.
 */
export async function runSweepLostRuns(
  db: Database,
  runs: AgentRunEngine | null,
  logger: Logger,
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
  const counts = { checked: candidates.length, dispatched: 0, settled: 0, failed: 0 }
  for (const { run, lastEventAt } of candidates) {
    try {
      const at = lastEventAt ? new Date(lastEventAt) : null
      const { action } = await sweepRun(db, runs, run, { agents: agentDirectory, lastEventAt: at })
      if (action !== 'none') counts[action]++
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
 * every tenant, which is why it lives here; each reminder then goes through the tenant-scoped
 * `notifyApprovers`. An ask of an agent no longer registered is reminded under `requester`.
 */
export async function runSendReminders(db: Database, logger: Logger, now = new Date()) {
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
      const meta = agentDirectory.get(run.agentKey)?.meta
      await notifyApprovers(
        db,
        run,
        meta?.title ?? run.agentKey,
        meta?.approvers ?? 'requester',
        ask,
        undefined,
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

/** Hourly (:16): remind the people an agent is still waiting on. */
export const sendReminders: ScheduledTask = {
  name: 'sendReminders',
  async run({ db, logger }) {
    const result = await runSendReminders(db, logger)
    if (result.due > 0) logger.info(result, 'sendReminders: reminded pending asks')
  },
}

/** Hourly (:16): settle agent runs whose Workflow instance ended without settling them. */
export const sweepLostRuns: ScheduledTask = {
  name: 'sweepLostRuns',
  async run({ db, platform, logger }) {
    const result = await runSweepLostRuns(db, platform.runs, logger)
    if (result.checked > 0) logger.info(result, 'sweepLostRuns: checked stale active runs')
  },
}

/** Nightly retention for the tool-loop journal. */
export const pruneAgentTurns: ScheduledTask = {
  name: 'pruneAgentTurns',
  async run({ db, config, logger }) {
    const result = await runPruneAgentTurns(db, config.AGENT_TRANSCRIPT_RETENTION_DAYS)
    logger.info(result, 'pruneAgentTurns: removed expired tool-loop journals')
  },
}

/** Nightly retention for the agent audit record. */
export const pruneAuditEvents: ScheduledTask = {
  name: 'pruneAuditEvents',
  async run({ db, config, logger }) {
    const result = await runPruneAuditEvents(db, config.AGENT_AUDIT_RETENTION_DAYS)
    logger.info(result, 'pruneAuditEvents: removed expired audit events')
  },
}

/** Nightly retention for the local trace store. */
export const pruneAiSpans: ScheduledTask = {
  name: 'pruneAiSpans',
  async run({ db, config, logger }) {
    const result = await runPruneAiSpans(db, config.OBSERVABILITY_SPAN_RETENTION_DAYS)
    logger.info(result, 'pruneAiSpans: removed expired trace spans')
  },
}

/**
 * Drop `plugin_events` older than `EVENTS_RETENTION_DAYS` (D42). A payload may hold personal data —
 * a form's fields — so the window is short (7 days) and this runs nightly; one DELETE across every
 * tenant from the `(tenant_id, created_at)` index, for the reason `runPruneAiSpans` gives. A
 * delivery still retrying past the cutoff (it cannot be: the backoff ends within the hour) finds no
 * row and is acknowledged.
 */
export async function runPruneEvents(db: Database, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  const events = affected(await db.delete(pluginEvents).where(lt(pluginEvents.createdAt, cutoff)))
  return { events, cutoff: cutoff.toISOString() }
}

/** Nightly retention for recorded plugin events. */
export const pruneEvents: ScheduledTask = {
  name: 'pruneEvents',
  async run({ db, config, logger }) {
    const result = await runPruneEvents(db, config.EVENTS_RETENTION_DAYS)
    logger.info(result, 'pruneEvents: removed expired plugin events')
  },
}

/** Nightly retention for the MCP server: the call log, expired tokens, spent OAuth requests. */
/**
 * Direct uploads whose URL and confirm window are both over: an unconfirmed one loses its object
 * (it was never recorded, or its confirm failed), a confirmed one only its row.
 */
export const prunePendingUploadsTask: ScheduledTask = {
  name: 'prunePendingUploads',
  async run({ db, platform, logger }) {
    const result = await prunePendingUploads(db, platform)
    logger.info(result, 'prunePendingUploads: removed expired direct uploads')
  },
}

export const pruneMcp: ScheduledTask = {
  name: 'pruneMcp',
  async run({ db, config, logger }) {
    const result = await runPruneMcp(db, config.MCP_CALL_RETENTION_DAYS)
    logger.info(result, 'pruneMcp: removed expired MCP calls and tokens')
  },
}

/** Cron expression → tasks. Keep in sync with `[triggers] crons` in both wrangler tomls. */
const CORE_SCHEDULED_TASKS: Record<string, ScheduledTask[]> = {
  '0 4 * * *': [
    pruneExpired,
    pruneAiSpans,
    pruneEvents,
    pruneAgentTurns,
    pruneAuditEvents,
    pruneMcp,
    prunePendingUploadsTask,
  ],
  '16 * * * *': [sweepLostRuns, sendReminders],
}

/**
 * Core tasks plus every installed plugin's. A plugin naming a cron core already runs
 * APPENDS to it — each task is try/caught on its own, so a plugin's failure cannot stop core's
 * prune — and a plugin naming a new cron expression must also add it to `[triggers]` in BOTH
 * tomls; nothing here can do that, and the parity test is what catches a forgotten one.
 */
export const SCHEDULED_TASKS: Record<string, ScheduledTask[]> = Object.entries(
  CORE_SCHEDULED_TASKS
).reduce<Record<string, ScheduledTask[]>>(
  (registry, [cron, tasks]) => Object.assign(registry, { [cron]: [...tasks] }),
  {}
)
for (const plugin of serverUnits) {
  for (const [cron, tasks] of Object.entries(plugin.scheduledTasks ?? {})) {
    SCHEDULED_TASKS[cron] = [...(SCHEDULED_TASKS[cron] ?? []), ...tasks]
  }
}

/** The unit that registered `task` (by identity), so its run is told where that unit is off. */
function unitOfTask(task: ScheduledTask): string | undefined {
  return serverUnits.find(unit =>
    Object.values(unit.scheduledTasks ?? {}).some(tasks => tasks.includes(task))
  )?.id
}

/**
 * Runs every task registered for `cron` in one invocation and returns a per-task report. The
 * invocation's handle is opened here and closed through `closeWhenSettled`, so a task's deferred
 * work (`ctx.waitUntil`) still has it.
 */
export async function dispatchScheduled(
  inv: Invocation,
  cron: string,
  registry: Record<string, ScheduledTask[]> = SCHEDULED_TASKS
): Promise<TaskReport[]> {
  const { env, config, platform } = inv
  const logger = loggerFor(config, { handler: 'scheduled', cron })
  const tasks = registry[cron]
  if (!tasks || tasks.length === 0) {
    logger.warn({ cron }, 'scheduled: no tasks registered for this cron expression')
    return []
  }

  const handle = inv.openDatabase()
  const reports: TaskReport[] = []
  try {
    for (const task of tasks) {
      const started = Date.now()
      const taskLogger = logger.child({ task: task.name })
      try {
        const unit = unitOfTask(task)
        const tenantsOff = unit ? await tenantsWithUnitOff(handle.db, unit) : undefined
        // The kill switch on a plain task: the kit cannot split one run by organisation, so a
        // task that did not say how it treats them is refused while any has its unit off.
        if (unit && tenantsOff?.size && !task.perTenant && !task.allTenants) {
          throw new UnitTaskUndeclaredError(unit, task.name)
        }
        await task.run({
          env,
          config,
          db: handle.db,
          logger: taskLogger,
          platform,
          waitUntil: p => inv.waitUntil(p),
          ...(tenantsOff && { tenantsOff }),
        })
        reports.push({ cron, task: task.name, status: 'ok', durationMs: Date.now() - started })
      } catch (error) {
        taskLogger.error({ err: error }, 'scheduled task failed')
        reports.push({
          cron,
          task: task.name,
          status: 'failed',
          durationMs: Date.now() - started,
          error,
        })
      }
    }
  } finally {
    await inv.closeWhenSettled(handle.close)
  }
  logger.info({ tasks: reports.map(r => `${r.task}:${r.status}`) }, 'scheduled run complete')
  return reports
}
