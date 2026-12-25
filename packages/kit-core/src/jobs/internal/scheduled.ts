/**
 * Cron dispatcher: tasks are registered per cron EXPRESSION by the units — the kit's own
 * (`kind: 'kit'`, `units/units.ts`), then every installed plugin's and app domain's — and looked up
 * by the tick's cron, so adding a schedule is one entry in `[triggers] crons` (wrangler.toml — both
 * files) and one task in a unit's `scheduledTasks`. Every task is try/caught and logged
 * individually; one failing task never blocks the others. The Worker's `scheduled` entry
 * (`@rocketflare/kit-platform-cloudflare/scheduled`) builds the invocation — config validated the
 * same way `fetch` does it, the platform, the database opener — and calls `dispatchScheduled` with
 * the app's host; the tick's handle closes after everything a task deferred. Nothing here reads a
 * unit list at import: the table is derived from `host.units` on every tick.
 *
 * The kit-core tasks live here; the agents' and the MCP server's live in their own packages'
 * units (`@rocketflare/kit-agents/unit`, `@rocketflare/kit-mcp/unit`).
 */
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import type { AppConfig } from '../../config/registry'
import { affected, type Database, type KitDatabase } from '../../db/client'
import { CLEARED_CONTENT } from '../../email/internal/outbox'
import { emailOutbox } from '../../email/tables/email-outbox'
import { pluginEvents } from '../../events/internal/tables/plugin-events'
import { featureOffTenants } from '../../features/internal/features'
import { prunePendingUploads } from '../../files/uploads'
import { resealDepartureKeys } from '../../identity/erased-departures'
import { pruneMagicLinkTokens } from '../../identity/sign-in/magic-link'
import { pruneNativeSignInCodes } from '../../identity/sign-in/native-sign-in'
import { userSessions } from '../../identity/tables/user-sessions'
import { type Logger, loggerFor } from '../../observability/logger'
import { aiSpans } from '../../observability/tables/ai-spans'
import { tenantsWithUnitOff } from '../../org/internal/domain-switch'
import { pruneTenantCreationCounters } from '../../org/internal/tenant-creation'
import { pruneInvitationSendCounters, pruneInvitations } from '../../org/invitations'
import { tenants } from '../../org/tables/tenants'
import type { Actor } from '../../permissions/internal/actor'
import { systemActor } from '../../permissions/internal/system-actor'
import type { CoreHost, Invocation } from '../../platform/host'
import type { Platform } from '../../platform/types'
import { KIT_HOURLY_CRON } from '../../units/kit-hourly-cron'
import { type CoreUnit, KIT_UNIT_IDS, ownerUnitId } from '../../units/units'
import { platformActingAs } from './job-actor'

export interface TaskContext {
  env: RegisteredBindings
  config: AppConfig
  db: Database
  logger: Logger
  /**
   * The tick's platform (`src/platform/types.ts`), built once per tick by the app's host: a task
   * reaches every runtime capability through it, never through `env`.
   */
  platform: Platform
  /**
   * The app's units (`kit.units`), as the tick's host holds them: what a task hands the kit
   * services that read the list (a prompt, the features, an emitted event's subscribers).
   */
  units: readonly CoreUnit[]
  /**
   * The app's contracts (`kit.contracts`), as the tick's host holds them: the closed sets a task
   * checks a key against.
   */
  contracts: KitContracts
  /**
   * `ctx.waitUntil` — for fire-and-forget side effects that must outlive the task. Recorded: the
   * tick's database handle closes only after every promise handed here has settled.
   */
  waitUntil: (p: Promise<unknown>) => void
  /**
   * The organisations where this task's unit is turned off (Settings → Domains). A task made with
   * `perTenantTask` never sees them — the kit leaves them out of its iteration. An `allTenants`
   * task is handed them and must honour them itself: whatever it does FOR an organisation (enqueue
   * its work, start a run, write its rows) it skips for one in this set, and only work that is
   * nobody's behaviour (a retention prune of expired rows) may still cover it. Work it enqueues
   * there is refused anyway (a job of an off unit is dropped, an agent run refused). It also holds
   * the organisations where the task's `feature` is off, and every suspended organisation, for
   * every task: a suspended organisation runs nothing. Absent only when no organisation is in it
   * for a kit unit's task with no `feature`.
   */
  tenantsOff?: ReadonlySet<string>
  /**
   * The system actor of the unit that registered the task: who a cron task acts as. The jobs it
   * enqueues through `platform.jobs` carry the same stamp. The dispatcher always sets it, as the
   * inbound-email dispatcher does for an email's context.
   */
  actor: Actor
}

/** What every cron task has: a name for the logs and the report, and the run. */
interface ScheduledTaskBase {
  name: string
  run(ctx: TaskContext): Promise<void>
  /**
   * A feature flag the task belongs to. Where it resolves off for an organisation (no user, as for
   * any background work) the organisation joins `tenantsOff`, so a per-tenant task skips it and an
   * all-tenants one is told; where the deployment does not ship it at all (in `FEATURES_DISABLED`,
   * `environmentGated` and not in `FEATURES_ENABLED`, or not a registered key) the whole task is
   * skipped. Logged once per
   * tick, never per organisation. Absent: the task runs as before.
   */
  readonly feature?: string
}

/**
 * A task the kit calls once per organisation, never for one where its unit is off. Made by
 * `perTenantTask(name, fn)` (`@rocketflare/kit-sdk/jobs`): what a unit's task should be.
 */
export interface PerTenantScheduledTask extends ScheduledTaskBase {
  readonly perTenant: true
  readonly allTenants?: never
}

/**
 * A task that genuinely spans every organisation in one run — a cleanup that must also clear where
 * the unit is off, one statement over every tenant, platform-wide work that belongs to no
 * organisation. The one explicit opt-out of the kill switch for a cron task: it is told
 * `tenantsOff` and skips them itself (see {@link TaskContext.tenantsOff}). Every kit task is one.
 */
export interface AllTenantsScheduledTask extends ScheduledTaskBase {
  readonly allTenants: true
  readonly perTenant?: never
}

/**
 * A cron task. The choice between per-organisation and all-organisations is REQUIRED: a task that
 * makes neither does not compile, so no unit can ship one the scheduler would have to refuse.
 */
export type ScheduledTask = PerTenantScheduledTask | AllTenantsScheduledTask

/**
 * A unit's cron task that is neither `perTenantTask(...)` nor `allTenants: true` — which only an
 * untyped (JavaScript) or cast task can be, since the type requires the choice — refused because
 * its unit is turned off for at least one organisation: run as it is, it would run that unit's
 * code there, and the kit cannot split one run by organisation. Reported as the task's failure;
 * the other tasks still run.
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

/** Whether a task made the per-tenant / all-tenants choice (an untyped one may not have). */
export function declaresTenancy(task: ScheduledTask): boolean {
  const { perTenant, allTenants } = task as { perTenant?: unknown; allTenants?: unknown }
  return Boolean(perTenant) || Boolean(allTenants)
}

export interface TaskReport {
  cron: string
  task: string
  status: 'ok' | 'failed'
  durationMs: number
  error?: unknown
}

/**
 * Expired sessions, expired/consumed magic links, expired native sign-in codes, expired invitations older than 30 days, and the
 * daily invitation-mail and organisation-creation counters from before yesterday.
 */
export async function runPruneExpired(db: KitDatabase) {
  const sessions = (
    await db
      .delete(userSessions)
      .where(sql`${userSessions.expiresAt} < now()`)
      .returning({ id: userSessions.id })
  ).length
  const magicLinks = await pruneMagicLinkTokens(db)
  const nativeSignInCodes = await pruneNativeSignInCodes(db)
  const invitations = await pruneInvitations(db)
  const invitationSendCounters = await pruneInvitationSendCounters(db)
  const tenantCreationCounters = await pruneTenantCreationCounters(db)
  return {
    sessions,
    magicLinks,
    nativeSignInCodes,
    invitations,
    invitationSendCounters,
    tenantCreationCounters,
  }
}

/** Nightly prune of expired rows: counts are logged so the run is auditable. */
export const pruneExpired: ScheduledTask = {
  name: 'pruneExpired',
  allTenants: true,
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
export async function runPruneAiSpans(db: KitDatabase, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  // No `.returning()`: a first prune after a busy fortnight can be a lot of rows, and the ids are
  // not needed — both drivers report the affected count, which `affected()` reads.
  const spans = affected(await db.delete(aiSpans).where(lt(aiSpans.startedAt, cutoff)))
  return { spans, cutoff: cutoff.toISOString() }
}

/** Nightly retention for the local trace store. */
export const pruneAiSpans: ScheduledTask = {
  name: 'pruneAiSpans',
  allTenants: true,
  async run({ db, config, logger }) {
    const result = await runPruneAiSpans(db, config.OBSERVABILITY_SPAN_RETENTION_DAYS)
    logger.info(result, 'pruneAiSpans: removed expired trace spans')
  },
}

/**
 * Drop `plugin_events` older than `EVENTS_RETENTION_DAYS`. A payload may hold personal data —
 * a form's fields — so the window is short (7 days) and this runs nightly; one DELETE across every
 * tenant from the `(tenant_id, created_at)` index, for the reason `runPruneAiSpans` gives. A
 * delivery still retrying past the cutoff (it cannot be: the backoff ends within the hour) finds no
 * row and is acknowledged.
 */
export async function runPruneEvents(db: KitDatabase, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  const events = affected(await db.delete(pluginEvents).where(lt(pluginEvents.createdAt, cutoff)))
  return { events, cutoff: cutoff.toISOString() }
}

/** Nightly retention for recorded plugin events. */
export const pruneEvents: ScheduledTask = {
  name: 'pruneEvents',
  allTenants: true,
  async run({ db, config, logger }) {
    const result = await runPruneEvents(db, config.EVENTS_RETENTION_DAYS)
    logger.info(result, 'pruneEvents: removed expired plugin events')
  },
}

/** Days an unsent `email_outbox` row keeps its content before the prune marks it `expired`. */
export const EMAIL_OUTBOX_CONTENT_DAYS = 7
/** Days a settled `email_outbox` row is kept for support before the prune deletes it. */
export const EMAIL_OUTBOX_RETENTION_DAYS = 30

/**
 * The email outbox's retention. A row the queue never settled (its retries ran out, or a message
 * was lost) keeps the recipient and the message only `EMAIL_OUTBOX_CONTENT_DAYS`: then it is
 * marked `expired` and cleared. Every row goes after `EMAIL_OUTBOX_RETENTION_DAYS`. One statement
 * each across every tenant, from the `(tenant_id, created_at)` index, as `runPruneEvents`.
 */
export async function runPruneEmailOutbox(db: KitDatabase, now = new Date()) {
  const day = 24 * 60 * 60 * 1000
  const contentCutoff = new Date(now.getTime() - EMAIL_OUTBOX_CONTENT_DAYS * day)
  const retentionCutoff = new Date(now.getTime() - EMAIL_OUTBOX_RETENTION_DAYS * day)
  const expired = affected(
    await db
      .update(emailOutbox)
      .set({ ...CLEARED_CONTENT, status: 'expired' })
      .where(and(eq(emailOutbox.status, 'pending'), lt(emailOutbox.createdAt, contentCutoff)))
  )
  const deleted = affected(
    await db.delete(emailOutbox).where(lt(emailOutbox.createdAt, retentionCutoff))
  )
  return { expired, deleted }
}

/** Nightly retention for the email outbox. */
export const pruneEmailOutboxTask: ScheduledTask = {
  name: 'pruneEmailOutbox',
  allTenants: true,
  async run({ db, logger }) {
    const result = await runPruneEmailOutbox(db)
    logger.info(result, 'pruneEmailOutbox: cleared unsent mail and removed old rows')
  },
}

/**
 * Direct uploads whose URL and confirm window are both over: an unconfirmed one loses its object
 * (it was never recorded, or its confirm failed), a confirmed one only its row.
 */
export const prunePendingUploadsTask: ScheduledTask = {
  name: 'prunePendingUploads',
  allTenants: true,
  async run({ db, platform, logger }) {
    const result = await prunePendingUploads(db, platform)
    logger.info(result, 'prunePendingUploads: removed expired direct uploads')
  },
}

/** After `OAUTH_ENCRYPTION_KEY` was replaced: seal what deleted accounts' departures need under the new one. */
export const resealDepartureKeysTask: ScheduledTask = {
  name: 'resealDepartureKeys',
  allTenants: true,
  async run({ db, config, logger }) {
    const report = await resealDepartureKeys(db, config)
    if (report.resealed > 0) logger.info(report, 'resealDepartureKeys: re-sealed departure keys')
    if (report.failed > 0) {
      logger.warn(
        report,
        'resealDepartureKeys: keys that neither encryption key opens; put the old key back in OAUTH_ENCRYPTION_KEY_PREVIOUS, or nobody new registers or joins by themselves there'
      )
    }
  },
}

export { KIT_HOURLY_CRON }

/** The expression the kit's hourly tasks run on in this assembly: the one a kit unit moved it to. */
export function kitHourlyCronOf(units: readonly CoreUnit[]): string {
  return units.find(u => u.kind === 'kit' && u.kitHourlyCron)?.kitHourlyCron ?? KIT_HOURLY_CRON
}

/** One unit's tasks on one expression, as the dispatcher runs them. */
export interface ScheduledEntry {
  readonly unit: string
  readonly kind: CoreUnit['kind']
  readonly cron: string
  readonly tasks: readonly ScheduledTask[]
}

/**
 * Every unit's tasks by the expression they run on, in list order. A kit unit's
 * `KIT_HOURLY_CRON` tasks run on {@link kitHourlyCronOf}; every other key is the unit's own. The
 * dispatcher and the kit check that each expression is triggered (`checks/config/units.test.ts`)
 * both read this, so the check sees what the dispatcher runs. An assembled list
 * (`checkedUnits`) has its kit units' keys moved already, so this changes nothing there; it still
 * moves them for a list built by hand (a test's).
 */
export function scheduledEntries(units: readonly CoreUnit[]): ScheduledEntry[] {
  const hourly = kitHourlyCronOf(units)
  return units.flatMap(unit =>
    Object.entries(unit.scheduledTasks ?? {}).map(([cron, tasks]) => ({
      unit: unit.id,
      kind: unit.kind,
      cron: unit.kind === 'kit' && cron === KIT_HOURLY_CRON ? hourly : cron,
      tasks,
    }))
  )
}

/**
 * Cron expression → tasks, from the units in list order: the kit's first, then every installed
 * plugin's and app domain's, each unit's tasks APPENDED to the expression's list — each task is
 * try/caught on its own, so a plugin's failure cannot stop the kit's prune. A unit naming a new
 * cron expression must also add it to `[triggers]` in BOTH tomls; nothing here can do that, and
 * the units kit check is what catches a forgotten one. Derived per tick, never at import.
 */
export function scheduledTasksOf(
  units: readonly CoreUnit[]
): Record<string, readonly ScheduledTask[]> {
  const registry: Record<string, ScheduledTask[]> = {}
  for (const { cron, tasks } of scheduledEntries(units)) {
    registry[cron] = [...(registry[cron] ?? []), ...tasks]
  }
  return registry
}

/**
 * The plugin or domain that registered `task` (by identity), so its run is told where that unit is
 * off; `undefined` for a kit unit's task, which nothing turns off.
 */
function unitOfTask(task: ScheduledTask, units: readonly CoreUnit[]): string | undefined {
  return ownerUnitId(
    units.find(unit => Object.values(unit.scheduledTasks ?? {}).some(tasks => tasks.includes(task)))
  )
}

/** The unit that registered `task`, kit units included: whose system actor runs it. */
function unitIdOfTask(task: ScheduledTask, units: readonly CoreUnit[]): string {
  const unit = units.find(u =>
    Object.values(u.scheduledTasks ?? {}).some(tasks => tasks.includes(task))
  )
  return unit?.id ?? KIT_UNIT_IDS.core
}

/** Every suspended organisation: none of its work runs on a tick. */
async function suspendedTenants(db: KitDatabase): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.status, 'suspended'))
  return new Set(rows.map(r => r.id))
}

/** The task's feature across every organisation: shipped at all, and where it is off. */
async function featureGate(
  db: KitDatabase,
  config: CoreConfig,
  host: CoreHost,
  feature: string
): Promise<{ shipped: boolean; off: ReadonlySet<string> }> {
  const rows = await db.select({ id: tenants.id }).from(tenants)
  return featureOffTenants(
    db,
    config,
    host,
    feature,
    rows.map(r => r.id)
  )
}

/**
 * Runs every task the host's units register for `cron` in one invocation and returns a per-task
 * report. The invocation's handle is opened here and closed through `closeWhenSettled`, so a task's
 * deferred work (`ctx.waitUntil`) still has it. `registry` replaces the derived table for a test
 * that dispatches tasks of its own; ownership (and so the kill switch) is still read from
 * `host.units`.
 */
export async function dispatchScheduled(
  host: CoreHost,
  inv: Invocation,
  cron: string,
  registry: Readonly<Record<string, readonly ScheduledTask[]>> = scheduledTasksOf(host.units)
): Promise<TaskReport[]> {
  const { env, config, platform } = inv
  const logger = loggerFor(config, { handler: 'scheduled', cron }, platform.telemetry)
  const tasks = registry[cron]
  if (!tasks || tasks.length === 0) {
    logger.warn({ cron }, 'scheduled: no tasks registered for this cron expression')
    return []
  }

  const handle = inv.openDatabase()
  const reports: TaskReport[] = []
  try {
    // A suspended organisation runs nothing: every task of the tick is told, read once.
    const suspended = await suspendedTenants(handle.db)
    for (const task of tasks) {
      const started = Date.now()
      const taskLogger = logger.child({ task: task.name })
      try {
        const unit = unitOfTask(task, host.units)
        let tenantsOff: ReadonlySet<string> | undefined = unit
          ? await tenantsWithUnitOff(handle.db, unit)
          : undefined
        if (task.feature) {
          const gate = await featureGate(handle.db, config, host, task.feature)
          if (!gate.shipped) {
            taskLogger.info(
              { feature: task.feature },
              'scheduled task skipped: its feature is not shipped in this deployment'
            )
            reports.push({ cron, task: task.name, status: 'ok', durationMs: Date.now() - started })
            continue
          }
          if (gate.off.size > 0) {
            taskLogger.info(
              { feature: task.feature, organisations: gate.off.size },
              'scheduled task: its feature is off for some organisations, skipped there'
            )
            tenantsOff = new Set([...(tenantsOff ?? []), ...gate.off])
          }
        }
        // A per-tenant task skips the organisations in `tenantsOff` itself (`iterateTenants`), and
        // an all-tenants one is told them. Only a task that made neither choice — untyped, since
        // the type requires one — cannot be split by organisation, so it is refused while any
        // organisation has its unit off.
        if (unit && tenantsOff?.size && !declaresTenancy(task)) {
          throw new UnitTaskUndeclaredError(unit, task.name)
        }
        if (suspended.size > 0) tenantsOff = new Set([...(tenantsOff ?? []), ...suspended])
        const actor = systemActor(unitIdOfTask(task, host.units))
        await task.run({
          env,
          config,
          db: handle.db,
          logger: taskLogger,
          platform: platformActingAs(platform, actor),
          actor,
          units: host.units,
          contracts: host.contracts,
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

/**
 * A cron tick as the runtime's entry hands it over: to the platform's relay when it has one
 * (`platform.dispatch`, which runs {@link dispatchScheduled} in another invocation, placed near the
 * database), else in this one. A relay that fails rejects: the tick fails, and nothing reruns it
 * before its next firing.
 */
export async function relayScheduled(
  host: CoreHost,
  inv: Invocation,
  cron: string,
  scheduledTime: number
): Promise<void> {
  const relay = inv.platform.dispatch ?? null
  if (!relay) {
    await dispatchScheduled(host, inv, cron)
    return
  }
  const logger = loggerFor(inv.config, { handler: 'scheduled', cron }, inv.platform.telemetry)
  const verdict = await relay.cron(cron, scheduledTime)
  logger.info({ ...verdict }, 'scheduled: run through the relay')
}
