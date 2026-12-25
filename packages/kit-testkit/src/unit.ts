/**
 * `@testkit/unit` — builders for the plugin context family.
 *
 * Every execution context a plugin is handed (`RequestCtx`, `JobCtx`, `CronCtx`, `WorkflowCtx`,
 * `ToolCtx`) is built here from plain options, so a test can exercise a handler's BRANCHING without
 * standing up a request: the feature gate, the ownership check, the 404 versus the 403, the shape of
 * what comes back.
 *
 * **Every builder requires a `db` the integration harness handed out, and that is the load-bearing
 * rule of this file.** See `./real-db.ts` for why: injection is exactly what makes it easy to write
 * a test that looks like an isolation proof and proves nothing, because a stub returning `[]`
 * satisfies "tenant B sees no rows" whatever the query actually said. So a fake context may test
 * branching, guards and response shape; **anything that touches data is on real Postgres by
 * construction.**
 *
 * The accepted cost, stated rather than discovered later: **there is no fast, database-free test of
 * a data-touching handler.** A slower suite is the price of an isolation case that cannot be faked
 * into passing, and a plugin's isolation case is the one thing the kit treats as non-negotiable —
 * it drives the real mount through `request(...)` from `@testkit/integration` as a second tenant.
 *
 * These are the kit's own adapters (`requestCtx`, `jobCtx`, `cronCtx`, `workflowCtx`, `toolCtx`)
 * wherever one can be reached without a Hono context, so a builder cannot drift from the thing it
 * builds. `makeRequestCtx` is the exception and says so on itself.
 */

import type { AgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'
import { requesterUrlsFromTexts } from '@rocketflare/kit-ai/tool-loop/internal/requester-urls'
import { type ToolPerson, withToolPerson } from '@rocketflare/kit-ai/tool-loop/internal/tool-person'
import { isEmbeddableImageMimeType, isEmbeddableMimeType } from '@rocketflare/kit-contracts/files'
import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import type { Database } from '@rocketflare/kit-core/db/client'
import { notificationAnnouncer } from '@rocketflare/kit-core/events/internal/notification-events'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '@rocketflare/kit-core/http/errors'
import {
  isOwnerLevel,
  type RoleView,
  seesAllRows,
} from '@rocketflare/kit-core/http/middleware/internal/permissions'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { noopTracer, type Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { createLogger, type Logger } from '@rocketflare/kit-core/observability/logger'
import {
  type Actor,
  type AppAbility,
  buildAbility,
  type DomainRoles,
  personActor,
  unitRoleOf,
} from '@rocketflare/kit-core/permissions/internal'
import { authRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import type { Step } from '@rocketflare/kit-core/platform/types'
import type { User } from '@rocketflare/kit-core/schema'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import type { AccessScope } from '@rocketflare/kit-sdk/access'
import { type AgentRunSettler, agentRunStarter } from '@rocketflare/kit-sdk/agent-runs'
import type { ToolCtx } from '@rocketflare/kit-sdk/ai'
import { toolCtx, unitAi } from '@rocketflare/kit-sdk/ai'
import type { EmailCtx } from '@rocketflare/kit-sdk/email'
import { emailCtx } from '@rocketflare/kit-sdk/email'
import { tenantEmitter } from '@rocketflare/kit-sdk/emit'
import { durableObject, nudgeEntity } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type {
  CronCtx,
  JobCtx,
  StartAgentRun,
  StartAgentRunInput,
  StartedAgentRun,
} from '@rocketflare/kit-sdk/jobs'
import { cronCtx, jobCtx } from '@rocketflare/kit-sdk/jobs'
import type { PluginLogger } from '@rocketflare/kit-sdk/types'
import type { WorkflowCtx } from '@rocketflare/kit-sdk/workflow'
import { workflowCtxOn } from '@rocketflare/kit-sdk/workflow'
import { testHost } from './fixtures/entry-points'
import { assertRealDatabase } from './real-db'

/** A neutral `InboundEmail` in memory and a neutral `Mailer` that records every message it sends. */
export {
  type InboundEmailInit,
  MemoryInboundEmail,
  RecordingMailer,
} from '@rocketflare/kit-core/testing/internal/email'
/** A neutral `RateLimiter` and `Locks` in memory; for code handed `platform.rateLimiter` / `locks`. */
export { MemoryLocks, MemoryRateLimiter } from '@rocketflare/kit-core/testing/internal/limits'
/** A neutral `ModelRuntime` and `DocumentConverter` that record; for code handed `platform.ai` / `converter`. */
export {
  RecordingConverter,
  RecordingModelRuntime,
} from '@rocketflare/kit-core/testing/internal/models'
/** Neutral `PublicSiteSwitches` in memory; for code handed `platform.publicSiteSwitches`. */
export { MemoryPublicSiteSwitches } from '@rocketflare/kit-core/testing/internal/public-site-switches'
/** A neutral `RealtimeHub` that records; for code written against the platform, not a binding. */
export {
  type RecordedSend,
  RecordingRealtimeHub,
} from '@rocketflare/kit-core/testing/internal/realtime-hub'
/** A neutral `RunEngine` that records every start, wake, terminate and status read. */
export { RecordingRunEngine } from '@rocketflare/kit-core/testing/internal/runs'
/** A neutral `StorageService` in memory; for code handed `platform.storage` / `bucket()`. */
export { MemoryStorage } from '@rocketflare/kit-core/testing/internal/storage'
/** A neutral `JobsQueue` that records; for code written against `platform.jobs`, not a binding. */
export { type RecordedJob, RecordingJobsQueue } from './fixtures/platform'

/**
 * The app's contracts, as every context these builders make carries them (`ctx.contracts`): the
 * closed job, agent, feature and realtime sets with every installed unit's members merged in. A
 * plugin's test reads its contributions here (`testContracts().jobs.JOB_TYPES`) instead of
 * importing the app's composers. Read it inside a test or a hook: the app loads before them.
 */
export function testContracts(): KitContracts {
  return testHost.contracts
}

/** Everything every builder needs: a real handle, and optionally the env and config around it. */
interface BaseOptions {
  /** From `setupTestDatabase()` — see the file header. A handle built by hand is refused. */
  db: Database
  /** Defaults to a fresh `createTestEnv()`. Keep a reference to read `stubs(env)` afterwards. */
  env?: TestEnv
  config?: AppConfig
  logger?: PluginLogger
  /**
   * Who the context acts for (`ctx.actor`), when the default is not the one the test wants.
   * Defaults: on a request, the signed-in person (a browser session, or the API key's holder);
   * in a job, cron task, inbound email or Workflow step, the system actor of `unit` (kit-core's
   * when not given); in a tool context, the run's requester when it names a `userId`, else the
   * system actor of `unit`, as a run nobody requested acts.
   */
  actor?: Actor
  /**
   * The invocation's tracer — what `ctx.ai.structured` opens its spans on. Default none (the
   * no-op): pass a recording one to assert on the spans a handler's model call leaves.
   */
  tracer?: Tracer
}

/** What the background and tool builders accept: the unit whose work the context is. */
interface UnitOption {
  /**
   * The unit doing the work — a plugin's id, a domain's — whose system actor the context carries
   * when it names no person. Default: kit-core, as before this option existed.
   */
  unit?: string
}

/** A context's actor when the test names none: the unit's system actor (kit-core's by default). */
function backgroundActor(options: BaseOptions & UnitOption): Actor {
  return options.actor ?? systemActor(options.unit ?? KIT_UNIT_IDS.core)
}

/**
 * The ability the app would compile for this person: the REAL `buildAbility` over the app's units
 * (so its matrix, every unit grant and the role's properties), with the actor in its context — a
 * conditional rule ("their own runs") names the person, and matches nothing for a system actor.
 */
function abilityFor(input: {
  role: RegisteredRole | null
  isGlobalAdmin: boolean
  features: readonly string[]
  domainRoles?: DomainRoles
  actor: Actor
}): AppAbility {
  const { actor, ...rest } = input
  return buildAbility({ ...rest, actor: actor.kind === 'person' ? actor : null }, testHost.units)
}

/** The role facts the kit's own helpers read (`seesAllRows`, `isOwnerLevel`), as a request has them. */
function roleView(input: {
  role: RegisteredRole | null
  isGlobalAdmin: boolean
  domainRoles: DomainRoles
  ability: AppAbility
}): RoleView {
  return {
    isGlobalAdmin: input.isGlobalAdmin,
    tenantUser: input.role ? { role: input.role } : null,
    domainRoles: input.domainRoles,
    ability: input.ability,
  }
}

/** Silent by default: a builder is used in tests that assert on values, not on log lines. */
function silentLogger(): Logger {
  return createLogger({ level: 'silent' })
}

function baseParts(options: BaseOptions, builder: string) {
  assertRealDatabase(options.db, builder)
  const env = options.env ?? createTestEnv()
  const config = options.config ?? testHost.config(env)
  const logger = options.logger ?? silentLogger()
  return { db: options.db, env, config, logger }
}

// ---- RequestCtx --------------------------------------------------------------------------------

export interface RequestCtxOptions extends BaseOptions {
  /** The active organisation — the only tenant id a query may filter by. */
  tenantId: string
  userId?: string
  /** The API key the request came in on — `null` (the default) is a browser session. */
  apiKeyId?: string | null
  /** A real row when the test has one; otherwise a plausible one is built from `userId`. */
  user?: User
  /**
   * The membership role — ANY role the app registers (`RegisteredRole`: the kit's four and every
   * role its `APP_ROLES` adds). Default `'owner'`; `null` is no membership. Every answer is the
   * app's matrix for it: `can`/`guard`, `isAdmin` and `isUnitAdmin` (the role's `seesAllRows`).
   */
  role?: RegisteredRole | null
  isGlobalAdmin?: boolean
  /**
   * The unit whose route this is, and the person's roles raised by domain grants — what
   * `ctx.unitRole` / `ctx.isUnitAdmin` and the unit's own `ctx.can` answer. Omitted: every unit
   * runs on `role`, as an organisation with no grants does.
   */
  unitId?: string
  domainRoles?: DomainRoles
  /** Flags ON for this organisation — what `ctx.hasFeature` reads, never the ability. */
  features?: readonly string[]
  /** Group memberships, for a visibility predicate. */
  groupIds?: string[]
  /**
   * The same memberships WITH their type names — what `ctx.groups` answers, and what anything
   * narrowing or labelling by group TYPE needs. Give these instead of `groupIds` and the ids are
   * taken from them, so the two halves cannot disagree in a test the way they could in a session.
   */
  groups?: readonly GroupRef[]
  /** What `ctx.valid('json' | 'query' | …)` answers — the values `validate()` would have parsed. */
  valid?: Partial<Record<'json' | 'query' | 'param' | 'form' | 'header' | 'cookie', unknown>>
  /** What `ctx.uuid(name)` answers. A name that is absent or not a UUID is a 404, as in a route. */
  params?: Record<string, string>
  /**
   * Replace the run starter. By default `ctx.startAgentRun` starts a REAL run as this person
   * (`triggeredBy` the user, in `tenantId`): input validation, the caps and the budgets apply, and
   * the instance lands on `stubs(env).workflow.created`. The route's own person gates (the
   * matrix's cell, the unit door, the `dependsOn` edge) need the request: `request(...)` proves
   * those.
   */
  startAgentRun?: StartAgentRun
  /**
   * Answer `ctx.settleAgentRun(runId)`. Without it the call throws: settling needs the request's
   * unit and run engine, so `request(...)` proves the real one.
   */
  settleAgentRun?: AgentRunSettler['settleAgentRun']
}

/**
 * What a fake request context carries beyond the real one: the deferred work it collected.
 *
 * A route's `defer` goes through `waitUntil`, which a builder has no invocation to hang on — so it
 * collects instead, and `settle()` is the test's stand-in for the platform draining it. Asserting
 * that something WAS deferred (rather than awaited on the response path) is usually the point.
 */
export type FakeRequestCtx = RequestCtx &
  RecordsAgentRuns & {
    readonly deferred: ReadonlyArray<() => Promise<unknown>>
    /** Whether `ctx.embeddable(...)` let the response be framed — there is no response to read. */
    readonly framed: boolean
    /** Run everything deferred so far, swallowing failures exactly as `defer` does. */
    settle(): Promise<void>
  }

/**
 * A plausible `users` row, for a test that has a tenant but no person it cares about.
 *
 * Cast rather than built column by column on purpose: this is a fixture for code that reads `id`
 * and occasionally `email`, and spelling out every column would make an unrelated schema change a
 * failing test in the test kit.
 */
function fakeUser(userId: string, isGlobalAdmin: boolean): User {
  const now = new Date()
  return {
    id: userId,
    email: `fake-${userId}@example.test`,
    name: 'Fake User',
    avatarUrl: null,
    isGlobalAdmin,
    emailVerifiedAt: now,
    lastLoginAt: null,
    blockedAt: null,
    blockedSource: null,
    createdAt: now,
    updatedAt: now,
  } as User
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A `RequestCtx` with no request behind it.
 *
 * This one is assembled rather than adapted, because `requestCtx(c)` reads a Hono context and there
 * is not one — and a half-built `AppContext` would be a fake of the kit's internals, which is worse
 * than a fake of its published surface. The consequence is stated plainly: **this is the one builder
 * that can drift from what it models**, so behaviour that depends on the real middleware chain
 * (CSRF, the body limit, `validate()`'s own 400, the feature-gate middleware on the MOUNT) is only
 * ever proven by `request(...)` from `@testkit/integration`.
 *
 * What it does model faithfully: `guard`/`can` run the REAL `buildAbility`, including the plugin
 * grants merged into it, so a permission answer here is the answer the app gives.
 */
export function makeRequestCtx(options: RequestCtxOptions): FakeRequestCtx {
  const { db, env, config, logger } = baseParts(options, 'makeRequestCtx')
  const userId = options.userId ?? options.user?.id ?? crypto.randomUUID()
  const isGlobalAdmin = options.isGlobalAdmin ?? options.user?.isGlobalAdmin ?? false
  const user = options.user ?? fakeUser(userId, isGlobalAdmin)
  const role: RegisteredRole | null = options.role === undefined ? 'owner' : options.role
  const features = options.features ?? []
  const domainRoles = options.domainRoles ?? {}
  // The app's units, as the request's `unitsOf(c)` holds them (the test host's `kit.units`).
  const units = testHost.units
  const contracts = testHost.contracts
  const groups = options.groups ?? []
  const groupIds = options.groupIds ?? groups.map(g => g.id)
  const actor =
    options.actor ??
    personActor(options.apiKeyId ? 'apiKey' : 'session', {
      userId,
      tenantId: options.tenantId,
      role,
      groupIds,
    })
  const ability = abilityFor({ role, isGlobalAdmin, features, domainRoles, actor })
  // The request adapter's own answers (`requestCtx`): row visibility is the role's `seesAllRows`
  // in the app's matrix (in the unit, for `isUnitAdmin`), never a list of role names.
  const view = roleView({ role, isGlobalAdmin, domainRoles, ability })
  const isAdmin = seesAllRows(view)
  const isOwner = isOwnerLevel(view)
  const unitRole = unitRoleOf(role, domainRoles, options.unitId)
  const isUnitAdmin = seesAllRows(view, options.unitId)

  let framed = false
  const deferred: Array<() => Promise<unknown>> = []
  const defer = (fn: () => Promise<unknown>) => {
    deferred.push(fn)
  }
  // The platform the app would build from these bindings (`kit.platform`): a test reading
  // `stubs(env).hub` sees the nudges a handler sent, `stubs(env).files` what it stored.
  const platform = testHost.platform(env, config)
  const realtime = {
    defer,
    hub: platform.realtime,
    announceNotifications: notificationAnnouncer(() => ({ db, platform, units, logger })),
  }

  const scope: AccessScope = {
    tenantId: options.tenantId,
    userId,
    groupIds,
    bypass: isAdmin,
  }
  const startedRuns: RecordedAgentRun[] = []
  const startAgentRun =
    options.startAgentRun ??
    agentRunStarter({ db, config, logger, env, platform, units, contracts, actor })

  /** What the unit run door needs: the unit, or the core route's 403 `agent_outside_unit`. */
  const unitRunDeps = () => {
    if (options.unitId === undefined) {
      throw new ForbiddenError(
        "Only a unit's own route may answer or cancel its agents' runs",
        'agent_outside_unit'
      )
    }
    return {
      db,
      tenantId: options.tenantId,
      unitId: options.unitId,
      user,
      ...(actor.kind === 'person' && { actor }),
      runs: platform.runs,
      realtime,
      defer,
    }
  }

  const ctx: FakeRequestCtx = {
    db,
    config,
    logger,
    env,
    platform,
    units,
    contracts,
    actor,
    user,
    userId,
    apiKeyId: options.apiKeyId ?? null,
    tenantId: options.tenantId,
    role,
    isAdmin,
    unitRole,
    isUnitAdmin,
    isOwner,
    isGlobalAdmin,
    features,
    scope,
    groups,
    realtime,
    // The REAL call: the app's units, chain, budgets and ledger, on the test database.
    ai: unitAi(
      {
        db,
        config,
        platform,
        units,
        actor,
        ...(options.tracer && { tracer: options.tracer }),
        ...(options.unitId !== undefined && { unitId: options.unitId }),
      },
      options.tenantId
    ),

    // Lazily imported for the same reason the real adapter does it: `@rocketflare/kit-sdk/access` composes the
    // visibility registry by reading the plugin barrel. These are the REAL helpers over the real
    // handle, so a test of a plugin's visibility rules is testing the kit's, not a restatement.
    visibility: {
      resolve: async input => {
        const { resolveRequestedVisibility } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return resolveRequestedVisibility(db, scope, input)
      },
      set: async (kind, resourceId, input) => {
        const { setResourceGroups } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return setResourceGroups(db, units, scope, kind, resourceId, input)
      },
      grantsFor: async (kind, resourceIds) => {
        const { grantsForResources } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return grantsForResources(db, units, options.tenantId, kind, [...resourceIds])
      },
    },

    guard: (action: Actions, subject: Subjects) => {
      if (!ability.can(action, subject)) {
        throw new ForbiddenError(`You do not have permission to ${action} ${subject}`)
      }
    },
    can: (action: Actions, subject: Subjects) => ability.can(action, subject),
    hasFeature: name => features.includes(name),

    uuid: name => {
      const value = options.params?.[name]
      if (!value || !UUID_RE.test(value)) throw new NotFoundError(`Not found: ${name}`)
      return value
    },
    valid: <T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie') => {
      if (!options.valid || !(target in options.valid)) {
        throw new Error(
          `makeRequestCtx: ctx.valid('${target}') was called but no '${target}' value was given — ` +
            `pass it as { valid: { ${target}: … } }.`
        )
      }
      return options.valid[target] as T
    },

    page: <T>(items: T[], total: number, query: PaginationQuery) => paginated(items, total, query),
    // The same decision as the real adapter, recorded on `framed` instead of a header.
    embeddable: contentType => {
      const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
      if (!isEmbeddableMimeType(type) && !isEmbeddableImageMimeType(type)) return false
      framed = true
      return true
    },
    get framed() {
      return framed
    },

    defer,
    enqueue: async (input, opts) => {
      const { enqueueJob } = await import('@rocketflare/kit-core/jobs/internal/producer')
      return enqueueJob(platform.jobs, input, opts)
    },
    enqueueMany: async (inputs, opts) => {
      const { enqueueJobs } = await import('@rocketflare/kit-core/jobs/internal/producer')
      await enqueueJobs(platform.jobs, inputs, opts)
    },
    nudge: (entity, id) => nudgeEntity(realtime, options.tenantId, entity, id),
    storage: () => {
      if (!platform.storage) {
        throw new ServiceUnavailableError(
          'File storage is not configured',
          'storage_not_configured'
        )
      }
      return platform.storage
    },
    durableObject: (namespace, key) => durableObject(namespace, options.tenantId, key),
    startedRuns,
    startAgentRun: async input => {
      const full: StartAgentRunInput = { ...input, tenantId: options.tenantId, triggeredBy: userId }
      try {
        const result = await startAgentRun(full)
        startedRuns.push({ input: full, result })
        return result
      } catch (error) {
        startedRuns.push({ input: full, error })
        throw error
      }
    },
    // The REAL unit run door, on `unitId` (the unit whose route this is; none is a core route's
    // 403): another unit's run and another organisation's are its 404s, as on a request.
    answerAgentRun: async (runId, answer) => {
      const { answerUnitInterrupt } = await import(
        '@rocketflare/kit-agents/runs/internal/unit-door'
      )
      return answerUnitInterrupt(unitRunDeps(), { runId, ...answer })
    },
    cancelAgentRun: async runId => {
      const { cancelUnitRun } = await import('@rocketflare/kit-agents/runs/internal/unit-door')
      return cancelUnitRun({ ...unitRunDeps(), units }, runId)
    },
    settleAgentRun:
      options.settleAgentRun ??
      (async () => {
        throw new Error(
          'makeRequestCtx: pass `settleAgentRun` to answer it; request(...) proves the real one'
        )
      }),
    // The REAL emitter over the real handle: a test of a route that emits proves the row and the
    // queued deliveries (`stubs(env).queue.messages`), not a recording.
    emit: tenantEmitter({ db, logger, platform, units, actor }, options.tenantId),

    notFound: (message = 'Not found', code?: string) => {
      throw new NotFoundError(message, code)
    },
    badRequest: (message = 'Bad request', code?: string, details?: unknown) => {
      throw new BadRequestError(message, code, details)
    },
    forbidden: (message = 'Forbidden', code?: string) => {
      throw new ForbiddenError(message, code)
    },
    unauthorized: (message = 'Unauthorized') => {
      throw new UnauthorizedError(message)
    },
    conflict: (message = 'Conflict', code?: string, details?: unknown) => {
      throw new ConflictError(message, code, details)
    },
    unavailable: (message = 'Service unavailable', code?: string) => {
      throw new ServiceUnavailableError(message, code)
    },

    detached: () => ({
      db,
      config,
      logger,
      env,
      platform,
      units,
      contracts,
      actor,
      tenantId: options.tenantId,
      userId,
      role,
      isAdmin,
      unitRole,
      isUnitAdmin,
      features,
      scope,
      groups,
    }),

    deferred,
    settle: async () => {
      const batch = deferred.splice(0, deferred.length)
      await Promise.all(batch.map(fn => fn().catch(() => {})))
    },
  }
  return ctx
}

// ---- JobCtx and CronCtx ------------------------------------------------------------------------

/** One `ctx.startAgentRun` call, as a background builder recorded it. */
export interface RecordedAgentRun {
  input: StartAgentRunInput
  /** What the call answered; absent when it threw. */
  result?: StartedAgentRun
  /** What it threw (a 400, a 429, a 503); absent when it answered. */
  error?: unknown
}

/** What every background builder accepts beyond the base. */
export interface BackgroundCtxOptions extends BaseOptions, UnitOption {
  /**
   * Replace the run starter. By default `startAgentRun` is the REAL one — it validates, inserts the
   * `agent_runs` row on the test database and creates the instance on the env's
   * `RecordingWorkflow` (`stubs(env).workflow.created`) — so a job test proves the run it asked
   * for really starts. Pass a function to answer without one: the agent is not installed in this
   * suite, or the test is about what the handler does with a refusal.
   */
  startAgentRun?: StartAgentRun
}

/**
 * What a fake background context carries beyond the real one: every `startAgentRun` call, in
 * order, with what it answered or threw — so "the job started exactly one run, with this input and
 * this idempotency key" is one assertion.
 */
export interface RecordsAgentRuns {
  readonly startedRuns: readonly RecordedAgentRun[]
}

export type FakeJobCtx = JobCtx & RecordsAgentRuns
export type FakeCronCtx = CronCtx & RecordsAgentRuns
export type FakeEmailCtx = EmailCtx & RecordsAgentRuns

/** Wrap a built context's `startAgentRun` so every call is recorded. */
function recordingAgentRuns<C extends JobCtx | CronCtx | EmailCtx>(
  ctx: C,
  replacement: StartAgentRun | undefined
): C & RecordsAgentRuns {
  const startedRuns: RecordedAgentRun[] = []
  const start = replacement ?? ctx.startAgentRun
  return Object.assign(ctx, {
    startedRuns,
    startAgentRun: async (input: StartAgentRunInput) => {
      try {
        const result = await start(input)
        startedRuns.push({ input, result })
        return result
      } catch (error) {
        startedRuns.push({ input, error })
        throw error
      }
    },
  })
}

/**
 * One queue message's context, through the kit's own `jobCtx` adapter.
 *
 * Neither background context carries a `tenantId`, deliberately: a job's tenant comes from its
 * PAYLOAD. If a handler under test reaches for one on the context, that is the bug the missing
 * field exists to catch, and no option here will supply it.
 */
export function makeJobCtx(options: BackgroundCtxOptions): FakeJobCtx {
  const { db, env, config, logger } = baseParts(options, 'makeJobCtx')
  return recordingAgentRuns(
    jobCtx({
      db,
      env,
      config,
      logger: logger as Logger,
      platform: testHost.platform(env, config),
      // The app's units, as a job's invocation holds them (the test host's `kit.units`).
      units: testHost.units,
      contracts: testHost.contracts,
      actor: backgroundActor(options),
      ...(options.tracer && { tracer: options.tracer }),
    }),
    options.startAgentRun
  )
}

export interface CronCtxOptions extends BackgroundCtxOptions {
  /** Defaults to collecting; a cron invocation genuinely has a `waitUntil`, unlike a queue one. */
  waitUntil?: (promise: Promise<unknown>) => void
}

export function makeCronCtx(options: CronCtxOptions): FakeCronCtx {
  const { db, env, config, logger } = baseParts(options, 'makeCronCtx')
  const pending: Promise<unknown>[] = []
  return recordingAgentRuns(
    cronCtx({
      db,
      env,
      config,
      logger: logger as Logger,
      platform: testHost.platform(env, config),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: backgroundActor(options),
      waitUntil: options.waitUntil ?? (p => pending.push(p)),
    }),
    options.startAgentRun
  )
}

/** One inbound message's context (`emailHandlers`), through the kit's own `emailCtx` adapter. */
export function makeEmailCtx(options: CronCtxOptions): FakeEmailCtx {
  const { db, env, config, logger } = baseParts(options, 'makeEmailCtx')
  const pending: Promise<unknown>[] = []
  return recordingAgentRuns(
    emailCtx({
      db,
      env,
      config,
      logger: logger as Logger,
      platform: testHost.platform(env, config),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: backgroundActor(options),
      waitUntil: options.waitUntil ?? (p => pending.push(p)),
    }),
    options.startAgentRun
  )
}

// ---- WorkflowCtx -------------------------------------------------------------------------------

/** The fake step recorder, so a test can assert the NAMES a run asked for and their order. */
export type FakeWorkflowCtx = WorkflowCtx & {
  readonly recorded: ReturnType<typeof createFakeWorkflowStep>
}

export interface WorkflowCtxOptions extends BaseOptions, UnitOption {
  /** Payloads for `waitForEvent`, in order. With none, a wait throws the timeout error. */
  events?: unknown[]
  /** The test's stand-in for a person clicking Approve — it must flip the ROW before the wait resolves. */
  onWait?: Parameters<typeof createFakeWorkflowStep>[0] extends infer O
    ? O extends { onWait?: infer F }
      ? F
      : never
    : never
}

/**
 * A `WorkflowCtx` over a recording step.
 *
 * **`db` is required here but is not the handle the steps use**, and that is worth reading rather
 * than working out from a surprise. The kit's rule is one client per STEP, opened when the step body
 * starts and closed when it ends whatever happens — so `workflowCtx` opens its own through
 * `openDatabase`, which `createTestEnv()` already points at the test database (either driver). What `db` proves is
 * that the integration harness is RUNNING: a workflow step hits real Postgres the instant it
 * executes, and without this assertion a test that never started the harness fails inside the step
 * body with a connection error instead of here, naming the fix.
 *
 * `recorded.names` is the one property no other fake can check: a step name is that step's identity
 * to the platform, and a repeated one replays the first call's recorded result rather than running
 * again — which reads exactly like "the agent ignored my approval". `workflowCtx` throws
 * `DuplicateStepNameError` on a repeat within one execution; asserting the names are DISTINCT is how
 * a test proves the round number made it into them.
 */
export function makeWorkflowCtx(options: WorkflowCtxOptions): FakeWorkflowCtx {
  const { env, config, logger } = baseParts(options, 'makeWorkflowCtx')
  const recorded = createFakeWorkflowStep({
    ...(options.events && { events: options.events }),
    ...(options.onWait && { onWait: options.onWait }),
  })
  // The fake covers `do` and `waitForEvent`, which is the whole neutral `Step` (it never throws to
  // steer a run, so `isControlFlow` is absent, as on Cloudflare). The kit's own adapter over a
  // real `WorkflowStep` (`cloudflareStep`) is kit-platform-cloudflare's.
  const step = recorded.step as unknown as Step
  const ctx = workflowCtxOn(step, {
    env,
    config,
    logger: logger as Logger,
    platform: testHost.platform(env, config),
    units: testHost.units,
    contracts: testHost.contracts,
    actor: backgroundActor(options),
    // The app's own opener (`kit.database`): its whole schema, the driver it picks.
    openDatabase: () => testHost.database(env, config),
  })
  return Object.assign(ctx, { recorded })
}

// ---- ToolCtx -----------------------------------------------------------------------------------

export interface ToolCtxOptions extends BaseOptions, UnitOption {
  tenantId: string
  /** Who the run is FOR. A tool reads what its requester may read, never a tenant it chose itself. */
  userId?: string | null
  groupIds?: string[]
  /** Admin-level requesters are not narrowed by visibility. Defaults to `true`, as a system run. */
  bypass?: boolean
  /**
   * The requester's role — any role the app registers. Given, `can` answers from the app's matrix
   * for that role (the requester as the actor), as a run's requester's grant does.
   */
  role?: RegisteredRole | null
  /**
   * The requester's CASL grant, for a tool gated on one; wins over `role`. Omitted with no `role`:
   * every check is `false`.
   */
  can?: AgentToolContext['can']
  /** The CALLER's budget for one document window — an agent run's is far larger than a chat turn's. */
  maxDocumentChars?: number
  /**
   * The URLs the requester wrote (`ToolCtx.requesterUrls`), as strings; each is normalised the
   * way the kit normalises them. Omitted = none.
   */
  requesterUrls?: readonly string[]
  /**
   * Give `ctx.asPerson()` somebody: the person `userId` and `role` describe, as chat and the MCP
   * server do. `'read-only'` is an AI client that may only read. Omitted, it refuses, as in an agent
   * run. What the service defers starts at once; to prove a tool over the real surfaces, call it
   * through `callMcpTool` or a chat turn.
   */
  asPerson?: boolean | 'read-only'
}

export interface AgentToolContextOptions extends ToolCtxOptions {
  /**
   * Any field of the context over the one built from the options above: `features`, `requester`,
   * `unitsOff`, `unitId`, `units`, a `platform` of the test's own. Applied last, as given.
   */
  overrides?: Partial<AgentToolContext>
}

/**
 * The context a unit's `tools(ctx)` builder (and the kit's `buildAgentTools`) is handed, before
 * the `toolCtx` adapter: the database, the config, the env's fakes, the platform over them, the
 * app's units and a scope built from `tenantId` / `userId` / `groupIds` / `bypass`. A test that
 * calls a builder with a hand-written literal names every field and drifts when one is added.
 */
export function makeAgentToolContext(options: AgentToolContextOptions): AgentToolContext {
  return agentToolContextOf(options, 'makeAgentToolContext')
}

/**
 * A tool context's actor when the test names none: the requester (a person, as a run's requester
 * is) when the run is for somebody, else the unit's system actor, as a run nobody requested acts.
 */
function toolActor(options: ToolCtxOptions): Actor {
  if (options.actor) return options.actor
  if (!options.userId) return backgroundActor(options)
  return personActor('runRequester', {
    userId: options.userId,
    tenantId: options.tenantId,
    role: options.role ?? null,
    groupIds: options.groupIds ?? [],
  })
}

/** An ability's answer as the tool context's `can`. */
function abilityCan(ability: AppAbility): NonNullable<AgentToolContext['can']> {
  return (action, subject) => ability.can(action as never, subject as never)
}

function agentToolContextOf(options: AgentToolContextOptions, builder: string): AgentToolContext {
  const { db, env, config } = baseParts(options, builder)
  const actor = toolActor(options)
  const can =
    options.can ??
    (options.role !== undefined
      ? abilityCan(abilityFor({ role: options.role, isGlobalAdmin: false, features: [], actor }))
      : undefined)
  const ctx: AgentToolContext = {
    db,
    cfg: config,
    env,
    platform: testHost.platform(env, config),
    units: testHost.units,
    contracts: testHost.contracts,
    scope: {
      tenantId: options.tenantId,
      userId: options.userId ?? null,
      groupIds: options.groupIds ?? [],
      bypass: options.bypass ?? true,
    },
    ...(can && { can }),
    ...(options.maxDocumentChars !== undefined && { maxDocumentChars: options.maxDocumentChars }),
    ...(options.requesterUrls && {
      requesterUrls: requesterUrlsFromTexts(options.requesterUrls),
    }),
    actor,
    ...(options.unit !== undefined && { unitId: options.unit }),
    ...options.overrides,
  }
  return options.asPerson ? withToolPerson(ctx, toolPerson(options, builder, ctx)) : ctx
}

/** The person of `asPerson`, and what a chat turn attaches for them. */
function toolPerson(options: ToolCtxOptions, builder: string, ctx: AgentToolContext): ToolPerson {
  const { userId, role, tenantId } = options
  if (!userId || !role) throw new Error(`${builder}: asPerson needs a userId and a role`)
  const actor = personActor('session', {
    userId,
    tenantId,
    role,
    groupIds: options.groupIds ?? [],
  })
  const features = [...(ctx.features ?? [])]
  const auth: AuthContext = {
    user: fakeUser(userId, false),
    tenantId,
    tenantUser: { role },
    tenant: { id: tenantId, name: 'Test Org', slug: 'test-org' },
    session: { id: crypto.randomUUID() },
    accessRequestStatus: null,
    ability: abilityFor({ role, isGlobalAdmin: false, features, actor }),
    actor,
    isGlobalAdmin: false,
    features,
    groups: (options.groupIds ?? []).map(id => ({ id, name: id, typeName: 'Group' })),
    domainRoles: {},
    domains: ctx.units.map(unit => unit.id),
    grantedDomains: [],
  }
  ctx.requester ??= authRequester(auth, ctx.units)
  const { logger } = baseParts(options, builder)
  return {
    auth,
    platform: testHost.platform(ctx.env as TestEnv, ctx.cfg),
    logger,
    tracer: noopTracer,
    defer: fn => {
      void (async () => fn())().catch(err => logger.warn({ err }, 'Deferred side effect failed'))
    },
    readOnly: options.asPerson === 'read-only',
  }
}

/**
 * What `ServerPlugin.tools(ctx)` is handed, through the kit's own `toolCtx` adapter.
 *
 * The tenant arrives as part of a `scope`, not as a bare id, and that is the whole safety property:
 * a tool bound to a scope answers what the person who STARTED the run may read. A `tenantId` on a
 * tool's own input schema would be the model choosing its own tenant.
 */
export function makeToolCtx(options: ToolCtxOptions): ToolCtx {
  return toolCtx(agentToolContextOf(options, 'makeToolCtx'))
}

// ---------------------------------------------------------------- a plugin's own contributions

/**
 * Does `key` belong to plugin `pluginId` by the namespace rule (§16): the id itself, or the id
 * followed by `:`, `.` or `/` (`global-search:people`, `inbox.received`, `/api/inbox`'s
 * `inbox/…`)? A table prefix is a convention the id does not derive (`example-feature` owns
 * `example_*`), so tables are not judged here.
 */
export function isOwnContribution(pluginId: string, key: string): boolean {
  return key === pluginId || [':', '.', '/'].some(sep => key.startsWith(`${pluginId}${sep}`))
}

/** A contribution's key: a string is its own key, else its `id`, `key`, `name` or `type`. */
function contributionKey(item: unknown): string {
  if (typeof item === 'string') return item
  if (item && typeof item === 'object') {
    const o = item as Record<string, unknown>
    for (const k of ['id', 'key', 'name', 'type'])
      if (typeof o[k] === 'string') return o[k] as string
  }
  throw new Error(`cannot tell whose contribution this is — pass keyOf: ${JSON.stringify(item)}`)
}

/**
 * The items of a SHARED list (a registry several plugins write to) that are this plugin's own.
 * A cross-plugin test asserts only about these — "the providers include mine", never "are exactly
 * these" — so it passes in any host, whatever other plugins it has installed.
 */
export function ownContributions<T>(
  pluginId: string,
  items: Iterable<T>,
  keyOf: (item: T) => string = contributionKey
): T[] {
  return [...items].filter(item => isOwnContribution(pluginId, keyOf(item)))
}

/**
 * Throws unless this plugin's own contributions to `items` are EXACTLY `expected` (any order) —
 * a missing one and a stray one of its own both fail, naming the key. Everyone else's entries are
 * ignored, so the test holds in a host with any set of plugins installed.
 */
export function expectOwnContributions<T>(
  pluginId: string,
  items: Iterable<T>,
  expected: readonly string[],
  keyOf: (item: T) => string = contributionKey
): void {
  const own = ownContributions(pluginId, items, keyOf).map(keyOf)
  const missing = expected.filter(k => !own.includes(k))
  const extra = own.filter(k => !expected.includes(k))
  if (missing.length === 0 && extra.length === 0) return
  throw new Error(
    [
      `${pluginId}'s own contributions differ:`,
      ...missing.map(k => `  missing ${k}`),
      ...extra.map(k => `  unexpected ${k}`),
    ].join('\n')
  )
}

/**
 * The tools an agent run is offered, built as the runtime builds them: every unit's tools for the
 * run's requester, plus the kit's knowledge tools where they apply. Hand it a
 * `makeAgentToolContext(...)` (or the context a run was given) to assert what a run of yours is
 * offered.
 */
export { buildAgentTools } from '@rocketflare/kit-ai/knowledge/tools'
