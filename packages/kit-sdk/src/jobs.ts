/**
 * Background work: `JobCtx` for a queue handler, `CronCtx` for a scheduled task.
 *
 * Both are the core contexts with methods bolted on, and both keep the two hard core rules:
 *
 * - **Await everything. There is no `waitUntil` in a queue consumer.** A handler that defers work
 *   and returns has told the platform the message succeeded while the work is still running — and
 *   the isolate may be gone before it finishes. That is why `JobCtx` has no `defer`, where
 *   `RequestCtx` does.
 * - **Throw to retry, return to ack.** Backoff is 30 s doubling to a 15-minute cap and the toml's
 *   `max_retries` ends it. A handler that swallows its own error has converted a retryable failure
 *   into silent data loss.
 *
 * Neither context carries a `tenantId`, deliberately. A job's tenant comes from its PAYLOAD and a
 * cron task runs across every organisation, so there is no ambient tenant to reach for absently —
 * which is exactly the mistake the missing field prevents. Every method that needs one takes it.
 */

import type { JobEnvelope, JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { enqueueJob, enqueueJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { ScheduledTask, TaskContext } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { iterateTenants } from '@rocketflare/kit-core/jobs/internal/tenant-tasks'
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { agentRunStarter, type StartAgentRunInput, type StartedAgentRun } from './agent-runs'
import { type JobAi, jobAi } from './ai'
import { backgroundContextIntegrations } from './context-integrations'
import { type Emit, eventEmitter } from './emit'
import type { DurableObjectNamespaceLike } from './events'
import type { BackgroundIntegrations } from './integrations'
import { stepRealtime } from './realtime-step'
import { filesStorage } from './storage'
import type { PluginContext } from './types'

export type {
  JobEnvelope,
  JobInput,
  JobOf,
  JobType,
} from '@rocketflare/kit-contracts/registry/jobs'
export type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
export type { ScheduledTask } from '@rocketflare/kit-core/jobs/internal/scheduled'
export type { StartAgentRun, StartAgentRunInput, StartedAgentRun } from './agent-runs'

/** What every background context can do, tenant supplied per call. */
export interface BackgroundMethods {
  /**
   * Enqueue follow-on work. A missing `JOBS_QUEUE` throws rather than running inline.
   *
   * It answers the stamped ENVELOPE, not just an id: the `id`, the `type` and the `enqueuedAt` are
   * what a caller echoes back so somebody can find the job again, and a narrower return would only
   * mean re-deriving values the producer already computed.
   */
  enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>
  enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>
  /**
   * Tell one organisation's open tabs that a family of rows moved. **Awaited**, unlike a route's
   * nudge: there is no `waitUntil` here to hang it on.
   */
  nudge(tenantId: string, entity: string, id?: string): Promise<void>
  /** A per-tenant Durable Object stub, with the tenant prefix built here rather than by the caller. */
  durableObject<Id, Stub>(
    namespace: DurableObjectNamespaceLike<Id, Stub>,
    tenantId: string,
    key?: string
  ): Stub
  /**
   * The feature keys one organisation has — what `auth.features` is on a request, resolved
   * here for a tenant named per call. A cron that fans out across every organisation reads this to
   * skip the ones whose flag is off; there is no user, so a user-bucketed rollout answers on the
   * tenant's override and the platform state alone.
   */
  features(tenantId: string): Promise<readonly string[]>
  /**
   * R2 (the `FILES` bucket), or a 503 `storage_not_configured` — loud, because a silently absent
   * bucket loses bytes. The same service `RequestCtx.storage()` returns. Write under
   * `tenants/<tenantId>/<plugin id>/…` so the `tenant.purge` job removes the objects with the tenant.
   */
  storage(): StorageService
  /**
   * The integrations of the organisation each call names (`ctx.integrations.client({ tenantId,
   * integration })`), as the context's own actor. Nobody asked, so only the organisation's
   * connection acts: a person's token is never borrowed (`./integrations`).
   */
  readonly integrations: BackgroundIntegrations
  /**
   * Start an agent run for one organisation and return its id — `POST /api/agents/runs` from a
   * job, through the same `enqueueRun`: an agent behind a flag (`meta.feature`) off for the
   * organisation (404 `feature_disabled`, read from its features), input validation (400), the exclusive slot, the active-run
   * cap (429 `agent_runs_limit`), the daily budget (429 `ai_budget_exceeded`), the Workflow start
   * (503 `agent_runs_not_configured` without the binding). Pass an `idempotencyKey` naming the
   * work (`receipt:<documentId>`) so a redelivered message answers the first run, `deduplicated`,
   * instead of starting a second. In an app without the agents unit (`feature-agents` removed) it
   * throws `AgentDirectoryMissingError`.
   */
  startAgentRun(input: StartAgentRunInput): Promise<StartedAgentRun>
  /**
   * Emit a declared plugin event for one organisation: validated against the declaration
   * (400), recorded in `plugin_events`, one delivery queued per subscriber; never runs a handler.
   * Pass an `idempotencyKey` naming the thing (`submission:<id>`) so a redelivered job emits once.
   */
  emit: Emit
}

/**
 * One queue message. `job.payload` is already narrowed to the variant this handler was registered
 * for — `ServerPlugin.jobHandlers` is checked against the job types the plugin's own shared half
 * declared, so a declared variant with no handler is a type error in the plugin rather than a
 * dispatch failure in the host.
 */
export interface JobCtx extends PluginContext, BackgroundMethods {
  /**
   * Which background context this is. A brand as much as a field: the few methods that only a
   * job or a cron task may call (`ingestPlatformDocument`) take `JobCtx | CronCtx`, and the
   * structurally identical `EmailCtx` / `PublicCtx` carry no `kind`, so passing one is a type error.
   */
  readonly kind: 'job'
  /**
   * One structured model call in the organisation it names, on this unit's own prompt, as the
   * job's actor: budgeted, ledgered, traced under the job (`JobAi.structured`).
   */
  readonly ai: JobAi
}

/** One cron run. `waitUntil` exists here because a scheduled invocation genuinely has one. */
export interface CronCtx extends PluginContext, BackgroundMethods {
  /** See `JobCtx.kind`. */
  readonly kind: 'cron'
  waitUntil(promise: Promise<unknown>): void
}

/**
 * Shared by `JobCtx`, `CronCtx`, `EmailCtx` and the public-mount context (`./public`). Every
 * capability is the context's own `platform`, the one its invocation built.
 */
export function backgroundMethods(ctx: PluginContext): BackgroundMethods {
  const { db, config, platform } = ctx
  return {
    enqueue: (input, options) => enqueueJob(platform.jobs, input, options),
    enqueueMany: async (inputs, options) => {
      await enqueueJobs(platform.jobs, inputs, options)
    },
    nudge: async (tenantId, entity, id) => {
      await stepRealtime(platform.realtime).nudgeEntity(tenantId, entity, id)
    },
    durableObject: (namespace, tenantId, key) =>
      namespace.get(namespace.idFromName(key ? `${tenantId}:${key}` : tenantId)),
    features: tenantId => tenantFeatures(db, config, ctx, tenantId),
    storage: () => filesStorage(platform.storage),
    startAgentRun: agentRunStarter(ctx),
    emit: eventEmitter(ctx),
    integrations: backgroundContextIntegrations({
      db: ctx.db,
      config: ctx.config,
      units: ctx.units,
      ...((ctx as { tracer?: Tracer }).tracer && { tracer: (ctx as { tracer?: Tracer }).tracer }),
      who: () => ({ actor: ctx.actor }),
      features: tenantId => tenantFeatures(db, config, ctx, tenantId),
    }),
  }
}

/** Adapt the core `JobContext`. The only place a plugin's job half names a core internal. */
export function jobCtx(ctx: JobContext): JobCtx {
  return {
    kind: 'job',
    db: ctx.db,
    config: ctx.config,
    logger: ctx.logger,
    env: ctx.env,
    platform: ctx.platform,
    units: ctx.units,
    contracts: ctx.contracts,
    actor: ctx.actor,
    ...backgroundMethods(ctx),
    ai: jobAi({
      db: ctx.db,
      config: ctx.config,
      platform: ctx.platform,
      units: ctx.units,
      ...(ctx.tracer && { tracer: ctx.tracer }),
      actor: ctx.actor,
    }),
  }
}

/** One organisation's turn of a `perTenantTask`. */
export interface TenantCronCtx extends CronCtx {
  /** Never a suspended organisation, nor one where this unit is turned off. */
  readonly tenantId: string
}

/**
 * A unit's cron task, run by the kit once per organisation — and never for a suspended one or one
 * where the unit is turned off. Register it under `scheduledTasks` like any task. One organisation
 * failing is logged and the rest still run. A task that must see every organisation is a plain `{ name, run }` with
 * `allTenants: true` — the one explicit opt-out — and skips `ctx.tenantsOff` itself. A unit's task
 * that is neither fails the config test and is refused by the scheduler while the unit is off for
 * any organisation.
 */
export function perTenantTask(
  name: string,
  run: (ctx: TenantCronCtx) => Promise<void>,
  options: PerTenantTaskOptions = {}
): ScheduledTask {
  return iterateTenants(name, ctx => run({ ...cronCtx(ctx), tenantId: ctx.tenantId }), options)
}

/** `perTenantTask`'s options. */
export interface PerTenantTaskOptions {
  /**
   * A feature flag the task belongs to: organisations where it is off are skipped like those where
   * the unit is off, and the whole task is skipped where the deployment does not ship the flag
   * (in `FEATURES_DISABLED`, or `environmentGated` and not in `FEATURES_ENABLED`). Logged once per
   * tick.
   */
  feature?: string
}

/** Adapt the core `TaskContext`. */
export function cronCtx(ctx: TaskContext): CronCtx {
  return {
    kind: 'cron',
    db: ctx.db,
    config: ctx.config,
    logger: ctx.logger,
    env: ctx.env,
    platform: ctx.platform,
    units: ctx.units,
    contracts: ctx.contracts,
    actor: ctx.actor,
    waitUntil: ctx.waitUntil,
    ...backgroundMethods(ctx),
  }
}
