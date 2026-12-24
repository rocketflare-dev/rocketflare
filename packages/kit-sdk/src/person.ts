/**
 * `PersonCtx`: what a service needs of the person it works for, wherever they asked from.
 *
 * A route's `RequestCtx` is one (`./http`), and so is what a tool gets from `ctx.asPerson()`
 * (`./ai`), so one service function answers a screen, a chat turn and an AI client with the same
 * rights and the same refusals. Both are built here, by one function, from the same auth context.
 *
 * It holds nothing of a request: no parameters, no cookies, no response. A service that needs those
 * asks for a `RequestCtx`, and a tool then cannot call it (it does not type-check).
 */
import { ReadOnlyConnectionError } from '@rocketflare/kit-ai/tool-loop/internal/tool-person'
import type { AgentRunInterrupt } from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { GroupRef, ResourceVisibility } from '@rocketflare/kit-contracts/org/groups'
import type { PaginationMeta, PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import {
  type AgentRun,
  type AgentRunStatus,
  type RunSubject,
  runSubjectSchema,
} from '@rocketflare/kit-contracts/registry/agents'
import type { JobEnvelope, JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import type { Database } from '@rocketflare/kit-core/db/client'
import { readOnlyDatabase } from '@rocketflare/kit-core/db/internal/read-only'
import type { TenantEmit } from '@rocketflare/kit-core/events/internal/types'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '@rocketflare/kit-core/http/errors'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { apiKeyIdOf } from '@rocketflare/kit-core/identity/api-keys/internal/api-key-session'
import { enqueueJob, enqueueJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { SetResourceGroupsInput } from '@rocketflare/kit-core/permissions/internal/access'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { unitRoleOf } from '@rocketflare/kit-core/permissions/internal/domains'
import { type Defer, EMPTY_PLATFORM, type Platform } from '@rocketflare/kit-core/platform/types'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { StartAgentRunInput, StartedAgentRun } from './agent-runs'
import { type UnitAi, unitAi } from './ai'
import { isGlobalAdmin, isOwnerLevel, type PluginAuth, seesAllRows } from './auth'
import { tenantEmitter } from './emit'
import { type DurableObjectNamespaceLike, durableObject, nudgeEntity } from './events'
import { filesStorage } from './storage'
import type { PluginContext } from './types'

/**
 * Reading and writing who may see one of a plugin's own rows.
 *
 * A plugin DECLARES a restrictable resource through `ServerPlugin.visibilityResources`, and the
 * host reads that declaration for the predicate and for the 409 `group_in_use` count. These three
 * are the other half — what the core routes do around that declaration, and what a plugin
 * had to reimplement without them. They dispatch through the registry, so they work for the
 * plugin's own `key` exactly as they do for `document`.
 *
 * **They are methods rather than importable functions because the module that implements them
 * composes the registry, and composing it means reading the plugin barrel.** A plugin importing
 * that module closes the cycle `plugins/api → access → plugins/server → <plugin>/index →
 * plugins/api`, which with a SECOND plugin installed throws `createRouter is not a function` at
 * import (`@rocketflare/kit-core/permissions/internal/access-sql` carries the measurement).
 * `accessScopeOf` escaped by moving to a leaf; these cannot, because composition is their entire
 * purpose. So they are injected, which is the core rule for exactly this case.
 *
 * Two behaviours they carry that are easy to lose in a reimplementation, and both are security
 * properties rather than conveniences:
 *
 * - **Every group id is checked against the tenant before it is stored**, so a grant can never
 *   name another organisation's group.
 * - **A member may share only with groups they are in** — 403 `group_not_yours`. Otherwise
 *   "restrict to Finance" is a way to hide a row from yourself, and to discover which groups
 *   exist. An admin-level caller (`scope.bypass`) may use any group in the tenant.
 */
export interface RequestVisibility {
  /**
   * Validate what a CLIENT asked for, against the caller's own groups. Absent input keeps the
   * default, which is tenant-wide; `'tenant'` always clears the grants, because leaving stale
   * rows behind silently re-restricts the row the next time somebody flips it back.
   */
  resolve(
    input: { visibility?: ResourceVisibility; groupIds?: readonly string[] } | undefined
  ): Promise<SetResourceGroupsInput>
  /**
   * Write the row's `visibility` and replace its grants, in ONE transaction, through the registry
   * entry this `kind` names. Answers the group ids that were actually stored.
   */
  set(kind: string, resourceId: string, input: SetResourceGroupsInput): Promise<string[]>
  /**
   * Which groups each of these rows is shared with, in ONE query — so a badge strip on a list
   * costs one extra round trip rather than one per row.
   */
  grantsFor(kind: string, resourceIds: readonly string[]): Promise<Map<string, GroupRef[]>>
}

/**
 * The signed-in person, their organisation, and what a service does for them. Annotate a service's
 * parameter with it and call it from a route (`requestCtx(c)`) and a tool (`ctx.asPerson()`).
 *
 * Everything on it is bound to one person and one tenant: no method takes a tenant id. Over an AI
 * client connected to read only, every effect refuses with 403 `read_only_connection`.
 */
export interface PersonCtx extends PluginContext, PluginAuth {
  /** Tenant-wide visibility scope — hand it to a predicate, never to a query as a tenant id. */
  readonly scope: AccessScope
  /**
   * The reader's groups in this organisation, each with the name of the TYPE it belongs to.
   *
   * `scope` carries group IDS, which is all a visibility predicate needs; anything that narrows or
   * labels by group TYPE ("this reader's Departments") needs the names, and they are already on the
   * session — resolved in the same LATERAL query as the membership. Reading them here costs nothing,
   * where re-resolving them is a query per request for rows the caller has already been handed.
   */
  readonly groups: readonly GroupRef[]
  /** Read and write who may see one of this plugin's own rows — see `RequestVisibility`. */
  readonly visibility: RequestVisibility

  // ---- authorisation --------------------------------------------------------------------------

  /** 403 unless this role may `action` the `subject`. The KIND of thing, never the row. */
  guard(action: Actions, subject: Subjects): void
  /** The same question without throwing — for branching, e.g. "may they also see the archived ones". */
  can(action: Actions, subject: Subjects): boolean
  /** `true` when this deployment ships the feature AND this organisation has it. */
  hasFeature(name: string): boolean

  /** `{ items, pagination }` — the one list shape every consumer parses. */
  page<T>(
    items: T[],
    total: number,
    query: PaginationQuery
  ): { items: T[]; pagination: PaginationMeta }
  // ---- side effects ---------------------------------------------------------------------------

  /**
   * Run something that may outlive the response (an email, an audit write, a nudge). It goes
   * through `waitUntil`, is never awaited on the response path, and LOGS rather than throws — so a
   * failed side effect cannot fail a request that already succeeded.
   */
  defer(fn: () => Promise<unknown>): void
  /**
   * Hand work to `JOBS_QUEUE`. **A route never runs long work.** A missing binding throws rather
   * than running inline, because silently doing the work in the request is how a 30-second route
   * gets shipped.
   */
  enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>
  /** `enqueue` for several jobs in one send. */
  enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>
  /**
   * Tell this organisation's open tabs that a family of rows moved. `entity` IS the query-key
   * family root, so declaring it once covers the socket wiring.
   */
  nudge(entity: string, id?: string): void
  /** R2, or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes. */
  storage(): StorageService
  /**
   * Emit a declared plugin event in THIS organisation: validated (400), recorded, one
   * delivery queued per subscriber — awaited, because the row is the durable half and a 400 must
   * reach the caller. The handlers run in jobs, never in the request.
   */
  emit: TenantEmit
  /** A per-tenant Durable Object stub. The plugin never spells the name; the prefix is structural. */
  durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, key?: string): Stub
  /**
   * Start an agent run AS the signed-in person, in this organisation: the run's requester is
   * them, and the kit's own `POST /api/agents/runs` gates apply — `create AgentRun` and the
   * matrix's cell for that agent (403), the agent's unit open to them (404 `domain_unavailable`),
   * input validation (400), the active-run cap (429 `agent_runs_limit`), the budgets (429
   * `ai_budget_exceeded`), no run engine (503); an exclusive agent's run held by another member is
   * 409 `agent_run_active`. On top, this unit may start only its own agents, the core ones and
   * those of a unit it `dependsOn` (403 `agent_outside_unit`); a core route (no unit) starts
   * nothing, the same 403. The input is the unit's, not typed
   * by the person, so its URLs grant the run's tools nothing. A `concurrencyKey` narrows the slot
   * to one active run per key: an exclusive agent becomes exclusive per key (no key, its one slot
   * for the whole organisation), a non-exclusive one gains a slot per key. An `idempotencyKey` is the
   * person's: the same key from another member is another run, and tells them nothing about this
   * one. Enqueues; never runs the agent.
   */
  startAgentRun(
    input: Omit<StartAgentRunInput, 'tenantId' | 'triggeredBy'>
  ): Promise<StartedAgentRun>
  /**
   * Answer an ask on a run of THIS unit's own agent, as the signed-in person. **The unit's route
   * guard is the permission** (`ctx.guard('update', '<YourSubject>')` before the call): the kit's
   * run visibility, the agent's `approvers` and an ask's assignees are not asked, so a member the
   * route lets through answers a run somebody else started. The run must be one of this unit's
   * agents' (`agent_runs.domain`) in this organisation: another unit's run, another
   * organisation's and none are the same 404 `Agent run not found`; an ask not on the run is 404.
   * Then as `POST /api/agents/runs/:id/interrupts/:interruptId`: the answer validated against the
   * ask's schema (400), one answer wins (409 `interrupt_not_pending`), the run resumes once
   * nothing is pending, and an `agent_run.interrupt_resolved` activity row. A core route (no unit)
   * gets 403 `agent_outside_unit`.
   */
  answerAgentRun(
    runId: string,
    answer: { interruptId: string; status: 'resolved' | 'cancelled'; payload?: unknown }
  ): Promise<AgentRunInterrupt>
  /**
   * Cancel a run of THIS unit's own agent, as the signed-in person, under the unit's own route
   * guard, as `answerAgentRun`: another unit's or organisation's run is 404. Queued → cancelled,
   * running → cancel requested (a second cancel forces it), settled → as it is; an
   * `agent_run.cancelled` / `agent_run.cancel_requested` activity row.
   */
  cancelAgentRun(runId: string): Promise<AgentRun>
  /**
   * Settle one of this organisation's runs against the run engine now (`settleAgentRun` in
   * `./agent-runs`, which says what settles): 404 for a run of another organisation or none, 403
   * `agent_outside_unit` for an agent of a unit this one neither is nor `dependsOn`, and on a core
   * route (no unit), before the run is read. No permission of the person's is asked: the unit
   * decides, by the record it reads.
   */
  settleAgentRun(runId: string): Promise<AgentRunStatus>
  /**
   * One structured model call in this organisation, on this unit's own prompt, as the signed-in
   * person: budgeted to the unit and the organisation, ledgered, traced under the request
   * (`UnitAi.structured`). A public mount has no `ai`.
   */
  readonly ai: UnitAi

  // ---- failing -----------------------------------------------------------------------------

  /** Throw a 404 in the error envelope. */
  notFound(message?: string, code?: string): never
  /** Throw a 400 in the error envelope, `details` carried as is. */
  badRequest(message?: string, code?: string, details?: unknown): never
  /** Throw a 403 in the error envelope. */
  forbidden(message?: string, code?: string): never
  /** Throw a 401 in the error envelope. */
  unauthorized(message?: string): never
  /** Throw a 409 in the error envelope, `details` carried as is. */
  conflict(message?: string, code?: string, details?: unknown): never
  /** Throw a 503 in the error envelope. */
  unavailable(message?: string, code?: string): never

  /** The realtime handle, for a plugin service that takes `realtime?` the way core services do. */
  readonly realtime: Realtime
}

/**
 * 403 `agent_outside_unit` unless the unit answering (`unitId`, from {@link ownUnit}) may start or
 * settle a run of an agent of `agentUnit`: its own, a core agent, or one of a unit it `dependsOn` —
 * the edge a domain reaches another through.
 */
function assertUnitReachesAgent(
  units: readonly CoreUnit[],
  unitId: string,
  agentUnit: string
): void {
  if (agentUnit === CORE_UNIT_ID || agentUnit === unitId) return
  if (units.find(u => u.id === unitId)?.dependsOn?.includes(agentUnit)) return
  throw new ForbiddenError(
    `The ${unitId} unit does not depend on ${agentUnit}, so it cannot start its agents`,
    ERROR_CODES.agentOutsideUnit
  )
}

/**
 * The unit answering: a core route has none, so it starts, answers, cancels and settles no run
 * (403). The kit's own routes act on runs through kit-agents' `run-actions`, never this context;
 * without the refusal a core route would pass `door: 'unit'` past `startedBy: 'unit'`, and settle
 * any run of the organisation.
 */
function ownUnit(unitId: string | undefined): string {
  if (unitId === undefined) {
    throw new ForbiddenError(
      "Only a unit's own route may start, answer, cancel or settle agent runs",
      ERROR_CODES.agentOutsideUnit
    )
  }
  return unitId
}

/** What {@link personCtx} is built from: an auth context, and the unit of work it is used in. */
export interface PersonCtxDeps {
  db: Database
  config: PluginContext['config']
  logger: PluginContext['logger']
  env: PluginContext['env']
  platform: PluginContext['platform']
  units: PluginContext['units']
  contracts: PluginContext['contracts']
  tracer: Tracer
  defer: Defer
  auth: AuthContext
  /** The auth context's own, already proved to be there. */
  tenantId: string
  /** The unit acting; absent on a core route. */
  unitId?: string
}

/** The one place a person's context is assembled. */
export function personCtx(deps: PersonCtxDeps): PersonCtx {
  const { auth, platform, units, contracts, unitId } = deps
  let scope: AccessScope | undefined
  const role = auth.tenantUser?.role ?? null
  const realtime: Realtime = { defer: deps.defer, hub: platform.realtime }
  // Stamped by every kit build site of the auth context; `actorOfAuth` covers a hand-built one.
  const actor = actorOfAuth(auth)

  /** What the unit's run door needs of this request. */
  const unitRunDeps = () => ({
    db: deps.db,
    tenantId: deps.tenantId,
    user: auth.user,
    actor,
    runs: platform.runs,
    realtime,
    defer: deps.defer,
  })

  const ctx: PersonCtx = {
    db: deps.db,
    config: deps.config,
    logger: deps.logger,
    env: deps.env,
    platform,
    units,
    contracts,
    actor,

    user: auth.user,
    userId: auth.user.id,
    apiKeyId: apiKeyIdOf(auth),
    tenantId: deps.tenantId,
    role,
    isAdmin: seesAllRows(auth),
    unitRole: unitRoleOf(role, auth.domainRoles, unitId),
    isUnitAdmin: seesAllRows(auth, unitId),
    isOwner: isOwnerLevel(auth),
    isGlobalAdmin: isGlobalAdmin(auth),
    features: auth.features,

    // Lazy: most routes never ask, and building it walks the session's groups.
    get scope() {
      scope ??= accessScopeOf(auth)
      return scope
    },
    groups: auth.groups,

    /**
     * Every method here reaches `@rocketflare/kit-core/permissions/internal/access` through a
     * FUNCTION-SCOPE `await import(...)`, and that is the whole reason these can be published at
     * all.
     *
     * That module composes `visibilityResources()` by reading the plugin barrel, so naming it in an
     * import statement at the top of this file closes the cycle `plugins/api → http → access →
     * plugins/server → <plugin>/index → plugins/api`. With a SECOND plugin installed the plugin's
     * routes then evaluate while this module is still executing, and `createRouter` is `undefined`
     * (fixed once already in `037d082`; one plugin never shows it, because the barrel re-enters a
     * module already in progress and is never re-executed). Deferring the import to call time
     * breaks the cycle without changing a core module's shape, and costs nothing: all three are
     * async anyway, and the module is loaded long before any request reaches a route.
     *
     * The laziness is confined to this adapter deliberately. Making
     * `@rocketflare/kit-core/permissions/internal/access` read the barrel lazily would be
     * structurally cleaner and is the fix if this ever recurs — but it changes a core service for
     * one consumer, and `visibilityResources()` is already a function for a related reason.
     */
    visibility: {
      resolve: async input => {
        const { resolveRequestedVisibility } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return resolveRequestedVisibility(deps.db, ctx.scope, input)
      },
      set: async (kind, resourceId, input) => {
        const { setResourceGroups } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return setResourceGroups(deps.db, units, ctx.scope, kind, resourceId, input)
      },
      grantsFor: async (kind, resourceIds) => {
        const { grantsForResources } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return grantsForResources(deps.db, units, deps.tenantId, kind, [...resourceIds])
      },
    },

    realtime,
    ai: unitAi(
      {
        db: deps.db,
        config: deps.config,
        platform,
        units,
        tracer: deps.tracer,
        actor,
        ...(unitId !== undefined && { unitId }),
      },
      deps.tenantId
    ),

    guard: (action, subject) => {
      assertCan(auth.ability, action, subject)
    },
    can: (action, subject) => auth.ability.can(action, subject),
    hasFeature: name => auth.features.includes(name),

    page: (items, total, query) => paginated(items, total, query),
    defer: deps.defer,
    enqueue: (input, options) => enqueueJob(platform.jobs, input, options),
    enqueueMany: async (inputs, options) => {
      await enqueueJobs(platform.jobs, inputs, options)
    },
    nudge: (entity, id) => nudgeEntity(realtime, deps.tenantId, entity, id),
    storage: () => filesStorage(platform.storage),
    emit: tenantEmitter(
      { db: deps.db, logger: deps.logger, platform, units, actor },
      deps.tenantId
    ),
    durableObject: (namespace, key) => durableObject(namespace, deps.tenantId, key),
    startAgentRun: async input => {
      const own = ownUnit(unitId)
      // Function-scope, as `./agent-runs`: the agent runtime is reached only when a run starts.
      const [{ agentDirectoryOf }, { startRun }, { refuseConfinedRole }] = await Promise.all([
        import('@rocketflare/kit-agents/unit'),
        import('@rocketflare/kit-agents/runs/run-actions'),
        import('@rocketflare/kit-core/http/middleware/auth'),
      ])
      // A confined role has no run act for it, whatever the agent: refused before the lookup.
      refuseConfinedRole(units, auth.tenantUser?.role ?? null, auth.isGlobalAdmin)
      const agents = agentDirectoryOf(units)
      if (!agents.get(input.agentKey)) {
        throw new BadRequestError(
          `Unknown agent: ${String(input.agentKey)}`,
          ERROR_CODES.validationFailed,
          { agentKey: input.agentKey }
        )
      }
      assertUnitReachesAgent(units, own, agents.unitOf(input.agentKey))
      let subject: RunSubject | null = null
      if (input.subject) {
        const parsed = runSubjectSchema.safeParse(input.subject)
        if (!parsed.success) throw new ValidationError(parsed.error.issues, 'Invalid run subject')
        subject = parsed.data
      }
      const run = await startRun(
        {
          db: deps.db,
          cfg: deps.config,
          runs: platform.runs,
          tenantId: deps.tenantId,
          auth,
          realtime,
          defer: deps.defer,
          agents,
          units,
        },
        {
          agentKey: input.agentKey,
          input: input.input,
          subject,
          strict: false,
          inputFromRequester: false,
          door: 'unit',
          // The person's own: another member's key never answers (or reveals) this one's run.
          ...(input.idempotencyKey !== undefined && {
            idempotencyKey: `user:${auth.user.id}:${input.idempotencyKey}`,
          }),
          ...(input.concurrencyKey !== undefined && { concurrencyKey: input.concurrencyKey }),
        }
      )
      return { runId: run.id, status: run.status, deduplicated: run.deduplicated === true }
    },
    answerAgentRun: async (runId, answer) => {
      const { answerUnitInterrupt } = await import(
        '@rocketflare/kit-agents/runs/internal/unit-door'
      )
      return answerUnitInterrupt(
        { ...unitRunDeps(), unitId: ownUnit(unitId) },
        { runId, ...answer }
      )
    },
    cancelAgentRun: async runId => {
      const { cancelUnitRun } = await import('@rocketflare/kit-agents/runs/internal/unit-door')
      return cancelUnitRun({ ...unitRunDeps(), unitId: ownUnit(unitId), units }, runId)
    },
    settleAgentRun: async runId => {
      const own = ownUnit(unitId)
      // Function-scope, as `startAgentRun`: the agent runtime is reached only when a run settles.
      const [{ agentDirectoryOf }, { getRun }, { settleOnRead }] = await Promise.all([
        import('@rocketflare/kit-agents/unit'),
        import('@rocketflare/kit-agents/runs/internal/runs'),
        import('@rocketflare/kit-agents/runs/run-reads'),
      ])
      // Tenant-scoped: another organisation's run is the same 404 as none.
      const row = await getRun(deps.db, deps.tenantId, requireUuid(runId, 'runId'))
      if (!row) throw new NotFoundError('Agent run not found')
      const agents = agentDirectoryOf(units)
      assertUnitReachesAgent(units, own, agents.unitOf(row.agentKey))
      const settled = await settleOnRead(
        {
          db: deps.db,
          runs: platform.runs,
          agents,
          realtime,
          settled: { jobs: platform.jobs, units, logger: deps.logger },
          defer: deps.defer,
        },
        row
      )
      return settled.status
    },

    notFound: (message = 'Not found', code = ERROR_CODES.notFound) => {
      throw new NotFoundError(message, code)
    },
    badRequest: (message = 'Bad request', code, details) => {
      throw new BadRequestError(message, code, details)
    },
    forbidden: (message = 'Forbidden', code = ERROR_CODES.forbidden) => {
      throw new ForbiddenError(message, code)
    },
    unauthorized: (message = 'Unauthorized') => {
      throw new UnauthorizedError(message)
    },
    conflict: (message = 'Conflict', code = ERROR_CODES.conflict, details) => {
      throw new ConflictError(message, code, details)
    },
    unavailable: (message = 'Service unavailable', code) => {
      throw new ServiceUnavailableError(message, code)
    },
  }
  return ctx
}

const refuse = (): never => {
  throw new ReadOnlyConnectionError()
}
const refuseAsync = async (): Promise<never> => refuse()

/** A store that reads. */
function readOnlyStorage(store: StorageService | null): StorageService | null {
  return (
    store && {
      get: key => store.get(key),
      head: key => store.head(key),
      list: prefix => store.list(prefix),
      listPage: (prefix, options) => store.listPage(prefix, options),
      put: refuseAsync,
      delete: refuseAsync,
      deleteMany: refuseAsync,
    }
  )
}

/** What reading needs of a platform; the queue and the run engine refuse, the rest is absent. */
function readOnlyPlatform(platform: Platform): Platform {
  return {
    ...EMPTY_PLATFORM,
    ai: platform.ai,
    converter: platform.converter,
    rateLimiter: platform.rateLimiter,
    versionId: platform.versionId,
    storage: readOnlyStorage(platform.storage),
    bucket: (binding, s3Name) => readOnlyStorage(platform.bucket(binding, s3Name)),
    jobs: platform.jobs && {
      contracts: platform.jobs.contracts,
      send: refuseAsync,
      sendBatch: refuseAsync,
    },
    runs: platform.runs && { create: refuseAsync, get: refuseAsync },
  }
}

/** Reading any binding refuses: the kit cannot tell what one would be used for. */
const noBindings = (): PluginContext['env'] =>
  new Proxy({} as PluginContext['env'], {
    get: (_, key) => (typeof key === 'string' ? refuse() : undefined),
  })

/**
 * {@link personCtx} that changes nothing: the database is Postgres's own read-only transaction, the
 * platform reads (its queue refuses), and every effect is 403 `read_only_connection`. A model call still works: it is
 * the kit that writes its cost down, on its own handle.
 */
export function readOnlyPersonCtx(deps: PersonCtxDeps): PersonCtx {
  const reading = personCtx({
    ...deps,
    db: readOnlyDatabase(deps.db),
    platform: readOnlyPlatform(deps.platform),
    env: noBindings(),
  })
  return Object.assign(reading, {
    ai: personCtx(deps).ai,
    visibility: { ...reading.visibility, set: refuseAsync },
    nudge: refuse,
    emit: refuseAsync,
    durableObject: refuse,
    startAgentRun: refuseAsync,
    answerAgentRun: refuseAsync,
    cancelAgentRun: refuseAsync,
    settleAgentRun: refuseAsync,
  })
}
