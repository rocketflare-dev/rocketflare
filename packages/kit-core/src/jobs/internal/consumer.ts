/**
 * `JOBS_QUEUE` consumer: a plain `(batch, deps)` function over the neutral `JobBatch`
 * (`platform/types.ts`), so tests call it with a hand-built batch and the Cloudflare entry
 * (`@rocketflare/kit-platform-cloudflare/queue`, `queueHandler`) adapts the platform's. Each
 * message's run is `runJob(envelope, attempts, deps)`, which answers a verdict and touches no
 * message: parse the envelope (invalid → ack, a poison message must never retry), dispatch on
 * `type` to its unit's handler, ack on success, retry with exponential backoff on failure (the
 * platform stops after the toml's `max_retries`). Each run gets its own DB client, closed in
 * `finally` — there is no `waitUntil` in a queue consumer, everything is awaited. The batch hands
 * each message to the platform's relay (`platform.dispatch`) when it has one, else calls `runJob`
 * itself, and applies the verdict.
 *
 * That run is `runJobMessage`, which takes the composed envelope schema and the handler
 * table as ARGUMENTS (a host slice) and reads no module-level app list; `hostFor` is this
 * app's host for it. The handler table is derived from the units the consumer is GIVEN
 * (`deps.units`, the app's `kit.units`) once per run — the kit's own units first, so the kit's
 * handlers live with their packages (`unit.ts`, `@rocketflare/kit-ai/unit`) — and nothing
 * here reads a unit list at import.
 */

import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type {
  JobEnvelope,
  JobEnvelopeSchema,
  JobOf,
  JobType,
} from '@rocketflare/kit-contracts/registry/jobs'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { eq } from 'drizzle-orm'
import { writeActivity } from '../../activity/internal/activity-writer'
import type { AppConfig } from '../../config/registry'
import { type DatabaseHandle, tenantDatabase } from '../../db/client'
import { users } from '../../identity/tables/users'
import { databaseSpanStore } from '../../observability/internal/span-store'
import type { Tracer } from '../../observability/internal/tracer'
import { tracerFor } from '../../observability/internal/tracing'
import type { Logger } from '../../observability/logger'
import { isUnitOff } from '../../org/internal/domain-switch'
import { tenantIsActive } from '../../org/internal/tenant-status'
import {
  type Actor,
  type ActorVia,
  actorColumns,
  actorUserId,
} from '../../permissions/internal/actor'
import { currentEnqueuer } from '../../permissions/internal/member-ability'
import { systemActor } from '../../permissions/internal/system-actor'
import type { JobBatch, JobMessage, JobVerdict, Platform } from '../../platform/types'
import { type CoreUnit, KIT_UNIT_IDS, ownerUnitId, type UnitJobHandler } from '../../units/units'
import {
  LOST_ACCESS_POLICY,
  type LostAccessPolicy,
  platformActingAs,
  UNGATED_JOB_TYPES,
} from './job-actor'

/** What every handler receives: the bindings, validated config, a job-scoped logger and a DB. */
export interface JobContext {
  env: RegisteredBindings
  config: AppConfig
  logger: Logger
  db: DatabaseHandle['db']
  /**
   * This message's tracer — the `ai_spans` store on `db` plus the OTLP export when configured,
   * flushed by the consumer after the handler, before `db` closes. Optional so a hand-built context
   * (a test, a plugin's own harness) need not supply one; AI handlers use `ctx.tracer ?? noopTracer`.
   */
  tracer?: Tracer
  /**
   * The batch's platform (`src/platform/types.ts`), built once per batch by the app's host. A
   * handler reaches every runtime capability through it — `platform.jobs` to enqueue follow-on
   * work, `platform.realtime` to nudge — never through `env`. `env` stays for a plugin's handlers,
   * which read their own bindings from it.
   */
  platform: Platform
  /**
   * Every unit, the kit's own first (`kit.units`, the consumer's `deps.units`): what a handler
   * that composes the units' contributions reads (`event.deliver`'s subscribers), never a list of
   * its own.
   */
  units: readonly CoreUnit[]
  /**
   * The app's contracts (`kit.contracts`, the consumer's `deps.contracts`): the closed sets a
   * handler that checks a key against the app's reads, never a composer of its own.
   */
  contracts: KitContracts
  /**
   * Who this job acts for, from its envelope's stamp (`jobs/internal/job-actor.ts`): the system
   * actor of the unit that enqueued it, or the person who did — re-derived NOW in the job's tenant.
   * An envelope with no stamp (enqueued before stamps existed, or by a producer outside the kit's
   * contexts) runs as the system actor of the unit that handles its type (kit-core's for a type no
   * unit claims). Always set by the consumer. Whatever it is, the jobs this handler enqueues
   * through `platform.jobs` carry its unit's system stamp.
   */
  actor: Actor
}

export type JobHandler<T extends JobType> = (
  job: Extract<JobEnvelope, { type: T }>,
  ctx: JobContext
) => Promise<void>

export interface JobsConsumerDeps {
  env: RegisteredBindings
  config: AppConfig
  logger: Logger
  /** The batch's platform, shared by every job of the batch. */
  platform: Platform
  /** Every unit, the kit's own first (`kit.units`): the handler table is derived from them. */
  units: readonly CoreUnit[]
  /** The app's contracts (`kit.contracts`): the envelope schema every message is parsed with. */
  contracts: KitContracts
  /**
   * Opens one message's database handle: the app's `kit.database` over the batch's bindings and
   * config (`@rocketflare/kit-platform-cloudflare/queue`), or a test's own handle. Each message's
   * is closed in the consumer's `finally`, after everything its handler awaited.
   */
  createDb: () => DatabaseHandle
  /** What a person-stamped job whose person lost access does; the kit's `LOST_ACCESS_POLICY`. */
  lostAccess?: LostAccessPolicy
}

/**
 * The job dispatch derived from the units: `type` → handler, and `type` → the unit that owns it.
 * Each unit's handlers are checked where the unit DECLARES them — a kit unit's against the kit job
 * types it covers, a plugin's against the job types that same plugin declared
 * (`ServerPlugin.jobHandlers` is `{ [T in JobTypeOf<S>]: JobHandler<T> }`) — and
 * `tests/config/units-dispatch.test.ts` proves every variant of the composed envelope has exactly
 * one handler across the list, so the merge is the one place neither half can prove the other.
 */
export interface JobDispatchTable {
  readonly handlers: Readonly<Record<string, UnitJobHandler>>
  /** The unit that declared `type`: the first plugin or domain to, else the kit unit. */
  unitOf(type: string): CoreUnit | undefined
}

/** Builds the dispatch from the units in list order; a later unit's handler wins a collision. */
export function jobDispatchOf(units: readonly CoreUnit[]): JobDispatchTable {
  const handlers: Record<string, UnitJobHandler> = {}
  const owners = new Map<string, CoreUnit>()
  for (const unit of units) {
    for (const [type, handler] of Object.entries(unit.jobHandlers ?? {})) {
      handlers[type] = handler
      const owner = owners.get(type)
      // Ownership is the FIRST governed unit to declare the type (a kit type stays the kit's),
      // which is what the kill switch has always keyed on.
      if (!owner || (owner.kind === 'kit' && unit.kind !== 'kit')) owners.set(type, unit)
    }
  }
  return { handlers, unitOf: type => owners.get(type) }
}

/**
 * A unit's job for an organisation where that unit is turned off does not run: dropped. A kit
 * unit's job never is (nothing turns the kit off).
 */
export async function unitMayRun(
  db: DatabaseHandle['db'],
  job: JobEnvelope,
  dispatch: JobDispatchTable
): Promise<boolean> {
  const unit = ownerUnitId(dispatch.unitOf(job.type))
  const tenantId = unit ? tenantIdOf(job) : null
  return !unit || !tenantId || !(await isUnitOff(db, tenantId, unit))
}

/** First retry after 30 s, doubling, capped at 15 min. The toml's `retry_delay` is the floor. */
export const BACKOFF_BASE_SECONDS = 30
export const BACKOFF_MAX_SECONDS = 15 * 60

export function backoffSeconds(attempts: number): number {
  const exponent = Math.max(0, Math.min(attempts, 20) - 1)
  return Math.min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * 2 ** exponent)
}

/**
 * The jobs that run whatever the named tenant's status: `tenant.purge` is the teardown of a tenant
 * that no longer exists. Every other job that names a tenant — the kit's and every plugin's — runs
 * only while that tenant is `active`.
 */
const RUN_FOR_ANY_TENANT: ReadonlySet<string> = new Set<JobType>(['tenant.purge'])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The payload's `tenantId` — every kit job's, and a plugin job's by the same convention. */
function tenantIdOf(job: JobEnvelope): string | null {
  const payload = job.payload as { tenantId?: unknown } | null | undefined
  const id = payload?.tenantId
  return typeof id === 'string' && UUID.test(id) ? id : null
}

/**
 * A suspended (or deleted) tenant's queued work does not run: the tenant's status, read once for
 * the message (`tenantStatusOf`, the message's own client remembers it for the actor's grant
 * after it), for a payload that names a tenant. A job naming none (a platform email) runs.
 */
async function tenantMayRun(db: DatabaseHandle['db'], job: JobEnvelope): Promise<boolean> {
  if (RUN_FOR_ANY_TENANT.has(job.type)) return true
  const tenantId = tenantIdOf(job)
  if (!tenantId) return true
  return tenantIsActive(db, tenantId)
}

/** Who a job runs as, or why it does not run (`jobs/internal/job-actor.ts`). */
export type JobActorResolution =
  | { readonly run: true; readonly actor: Actor }
  | { readonly run: false; readonly userId: string; readonly via: ActorVia }

/**
 * The actor of one job from its stamp. None: the system actor of `unit`, the unit that handles the
 * job (a job always runs as somebody). A system stamp: that unit's system actor. A person stamp on an `UNGATED_JOB_TYPES` job: its unit's system actor standing in for
 * them. Any other person stamp: the person as they are NOW in the JOB's tenant (never the
 * stamp's), through the same membership read an agent run's requester gets; when they have lost
 * access, `policy` refuses the job or runs it as its unit's.
 */
export async function resolveJobActor(
  db: DatabaseHandle['db'],
  host: Pick<JobsConsumerDeps, 'config' | 'units' | 'contracts'>,
  job: JobEnvelope,
  unit: string,
  policy: LostAccessPolicy = LOST_ACCESS_POLICY
): Promise<JobActorResolution> {
  const stamp = job.actor
  if (!stamp) return { run: true, actor: systemActor(unit) }
  if (stamp.kind === 'system') return { run: true, actor: systemActor(stamp.unit) }
  if (UNGATED_JOB_TYPES.has(job.type)) {
    return { run: true, actor: systemActor(unit, { onBehalfOf: stamp.userId }) }
  }
  const person = await currentEnqueuer(db, host.config, host, tenantIdOf(job), stamp)
  if (person) return { run: true, actor: person }
  if (policy === 'run-as-system') {
    return { run: true, actor: systemActor(unit, { onBehalfOf: stamp.userId }) }
  }
  return { run: false, userId: stamp.userId, via: stamp.via }
}

/**
 * The record of a refused job: a `job.refused` row in the job's tenant's activity log, written as
 * the job consumer (kit-core's system actor), naming the person, the job and why. A job naming no
 * tenant has no log to write to; the consumer's warning is its record.
 */
async function recordRefusal(
  db: DatabaseHandle['db'],
  job: JobEnvelope,
  refusal: { userId: string; via: ActorVia }
): Promise<void> {
  const tenantId = tenantIdOf(job)
  if (!tenantId) return
  // The person's row may be gone (an account deleted): the log keeps their id in the metadata.
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, refusal.userId))
    .limit(1)
  await writeActivity(
    db,
    {
      tenantId,
      userId: user?.id ?? null,
      type: 'job.refused',
      subjectType: 'Job',
      subjectId: job.id,
      metadata: {
        jobType: job.type,
        reason: 'enqueuer_lost_access',
        enqueuedBy: refusal.userId,
        via: refusal.via,
        enqueuedAt: job.enqueuedAt,
      },
    },
    systemActor(KIT_UNIT_IDS.core)
  )
}

/**
 * A batch: every message at once, each run by the platform's relay when it has one
 * (`platform.dispatch`: on Cloudflare a `fetch` to the Worker's own entry, which is placed near the
 * database) and in-process otherwise, then its verdict applied. A relay that fails (a network
 * error, a non-2xx answer) is a retry with the usual backoff, as a handler's throw is.
 */
export async function processJobsBatch(batch: JobBatch, deps: JobsConsumerDeps): Promise<void> {
  const relay = deps.platform.dispatch ?? null
  await Promise.all(
    batch.messages.map(async message => {
      let verdict: JobVerdict
      try {
        verdict = relay
          ? await relay.job(message.body, message.attempts)
          : await runJob(message.body, message.attempts, deps, message.id)
      } catch (err) {
        const delaySeconds = backoffSeconds(message.attempts)
        deps.logger.warn(
          { err, messageId: message.id, attempts: message.attempts, delaySeconds },
          relay ? 'jobs: relay failed, retrying' : 'jobs: run failed, retrying'
        )
        verdict = { retry: true, delaySeconds }
      }
      applyJobVerdict(message, verdict)
    })
  )
}

/** Acks or retries one message as its verdict says. */
export function applyJobVerdict(message: JobMessage, verdict: JobVerdict): void {
  if ('ack' in verdict) message.ack()
  else message.retry({ delaySeconds: verdict.delaySeconds })
}

/**
 * One queued message's whole run, as a verdict: parse (poison → ack), the tenant, unit and actor
 * checks (a dropped or refused job → ack, after its unit's `onJobDropped`), the handler (done →
 * ack, threw → retry with backoff), a database handle and a tracer of its own, flushed and closed
 * before it answers. It touches no queue message, so the same call runs in the consumer
 * (in-process) or behind the relay's route.
 */
export async function runJob(
  envelope: unknown,
  attempts: number,
  deps: JobsConsumerDeps,
  messageId?: string
): Promise<JobVerdict> {
  const host = hostFor(deps, jobDispatchOf(deps.units))
  return runJobMessage<JobContext>(envelope, attempts, host, messageId)
}

/** The part of a platform queue message the dispatch touches: the neutral `JobMessage`. */
export type QueueMessage = JobMessage

/**
 * One handler per job type the app knows, over a context the host chooses. Typed with the kit's
 * REGISTERED unions (`@rocketflare/kit-contracts/registry/jobs`), which inside this app are exactly
 * the composed ones — so a missing handler is a compile error where the host ASSEMBLES the table,
 * and the dispatch below never switches over types it cannot know.
 */
export type JobHandlers<Ctx> = {
  [T in JobType]: (job: JobOf<T>, ctx: Ctx) => Promise<void>
}

/** What one message's run needs from the host, opened after a successful parse. */
export interface JobSession<Ctx> {
  readonly ctx: Ctx
  /** `null` to run the job; otherwise the reason it is acknowledged without running. */
  dropReason(): Promise<string | null>
  /** Always called, last: flush the tracer, close the database. */
  finish(): Promise<void>
}

/**
 * The host slice the dispatch runs on. The COMPOSED envelope schema and the handler table arrive as
 * arguments: `dispatchJobMessage` reads none of the app's unit lists, so it is the part of this
 * file a sealed package can hold.
 */
export interface JobsDispatchHost<Ctx> {
  readonly jobEnvelopeSchema: JobEnvelopeSchema
  readonly handlers: JobHandlers<Ctx>
  readonly logger: Logger
  openSession(job: JobEnvelope, logger: Logger): JobSession<Ctx>
}

/**
 * One message: its verdict from {@link runJobMessage}, applied (`ack()` or `retry({ delaySeconds })`).
 */
export async function dispatchJobMessage<Ctx>(
  message: QueueMessage,
  host: JobsDispatchHost<Ctx>
): Promise<void> {
  applyJobVerdict(message, await runJobMessage(message.body, message.attempts, host, message.id))
}

const ACK: JobVerdict = Object.freeze({ ack: true })

/**
 * One message's verdict: parse the envelope (invalid → log + ack, a poison message must never
 * retry), let the host's session decide whether the job may run, dispatch on `type`, ack on
 * success, retry with backoff on failure, and always finish the session before answering. A
 * session that fails to finish is logged, never retried: the job already ran.
 */
export async function runJobMessage<Ctx>(
  body: unknown,
  attempts: number,
  host: JobsDispatchHost<Ctx>,
  messageId?: string
): Promise<JobVerdict> {
  const parsed = host.jobEnvelopeSchema.safeParse(body)
  if (!parsed.success) {
    // Poison: retrying cannot make it valid. Ack so it leaves the queue; the log is the record.
    host.logger.error(
      { messageId, attempts, issues: parsed.error.issues },
      'jobs: invalid envelope, acknowledging without processing'
    )
    return ACK
  }

  const job = parsed.data
  const logger = host.logger.child({ jobId: job.id, jobType: job.type, attempts })
  const session = host.openSession(job, logger)
  try {
    const reason = await session.dropReason()
    if (reason) {
      logger.info(reason)
      return ACK
    }
    // A type the contracts know but no registered unit handles: its unit was left out of the
    // app's list (a copy without chat has no `chat.compact` handler). Nothing the app still has
    // sends one, and retrying cannot make a handler appear, so it leaves the queue.
    const handler = host.handlers[job.type] as JobHandlers<Ctx>[typeof job.type] | undefined
    if (!handler) {
      logger.warn('jobs: no registered unit handles this job type, acknowledging without running')
      return ACK
    }
    // `job` is the union and `handlers[job.type]` the matching handler, but TypeScript pairs them
    // only by widening both to their union — which makes the CALL the intersection of every
    // handler's parameter. The table's mapped type is what keeps the pairing honest.
    await handler(job as never, session.ctx)
    logger.info('jobs: done')
    return ACK
  } catch (err) {
    const delaySeconds = backoffSeconds(attempts)
    logger.warn({ err, delaySeconds }, 'jobs: handler failed, retrying')
    return { retry: true, delaySeconds }
  } finally {
    try {
      await session.finish()
    } catch (err) {
      logger.error({ err }, 'jobs: closing the job’s session failed')
    }
  }
}

/**
 * This app's host: its composed schema (`deps.contracts`), its handler table, a database and a
 * tracer per message.
 */
function hostFor(deps: JobsConsumerDeps, dispatch: JobDispatchTable): JobsDispatchHost<JobContext> {
  return {
    jobEnvelopeSchema: deps.contracts.jobs.jobEnvelopeSchema,
    // Keyed by every type the units declare; the config test proves it covers the envelope.
    handlers: dispatch.handlers as unknown as JobHandlers<JobContext>,
    logger: deps.logger,
    openSession(job, logger) {
      const handle = deps.createDb()
      // A job that names its organisation runs in it: Postgres answers its handler with that
      // organisation's rows only. The checks below and a teardown stay on the owner's handle.
      const tenantId = RUN_FOR_ANY_TENANT.has(job.type) ? null : tenantIdOf(job)
      const db = tenantId ? tenantDatabase(handle.db, tenantId) : handle.db
      const tracer = tracerFor(deps.config, {
        logger,
        store: databaseSpanStore(handle.db),
        telemetry: deps.platform.telemetry,
        db: () => db,
        origin: { kind: 'job' },
      })
      // The unit whose job this is: what its follow-on jobs are stamped with, and whose system
      // actor stands in for a person the job no longer runs as.
      const unit = dispatch.unitOf(job.type)?.id ?? KIT_UNIT_IDS.core
      const ctx: JobContext = {
        env: deps.env,
        config: deps.config,
        logger,
        db,
        tracer,
        platform: platformActingAs(deps.platform, systemActor(unit)),
        units: deps.units,
        contracts: deps.contracts,
        // The unit's own until the stamp is resolved below; a job never runs with no actor.
        actor: systemActor(unit),
      }
      return {
        ctx,
        async dropReason() {
          if (!(await tenantMayRun(handle.db, job))) {
            // Dropped, not deferred: every chain restarts from its own state once the tenant is
            // active again (a re-embed from the stale count, a document from Retry, compaction on
            // the next turn).
            await dispatch.unitOf(job.type)?.onJobDropped?.(handle.db, job)
            return 'jobs: tenant not active, acknowledged without running'
          }
          if (!(await unitMayRun(handle.db, job, dispatch))) {
            // Dropped, not deferred, like a suspended tenant's: off means the unit's code does not
            // run, and the unit restarts its own work from its own state when it is turned back on.
            return 'jobs: the job’s unit is off for this organisation, acknowledged without running'
          }
          const resolved = await resolveJobActor(handle.db, deps, job, unit, deps.lostAccess)
          if (!resolved.run) {
            // Refused, not deferred: the person who asked for it no longer may. Its unit restarts
            // its own state as for a dropped job (a pending document is left `failed` for Retry).
            await dispatch.unitOf(job.type)?.onJobDropped?.(handle.db, job)
            await recordRefusal(handle.db, job, resolved)
            logger.warn(
              { enqueuedBy: resolved.userId, via: resolved.via },
              'jobs: the person who enqueued it no longer has access; refused'
            )
            return 'jobs: refused, its enqueuer lost access, acknowledged without running'
          }
          ctx.actor = resolved.actor
          logger.debug(
            { ...actorColumns(resolved.actor), userId: actorUserId(resolved.actor) },
            'jobs: acting as'
          )
          return null
        },
        async finish() {
          // Awaited, and BEFORE the close: a consumer has no `waitUntil`, and the store writes on
          // `db`.
          await tracer.flush()
          await handle.close()
        },
      }
    },
  }
}
