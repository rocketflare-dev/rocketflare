/**
 * `RequestCtx` — everything a plugin's route handler needs, as one injected object.
 *
 * A plugin route is a core route in every respect: `createRouter()`, `validate()` with a contract
 * from the plugin's own shared entry, an authorisation check, a tenant predicate on every query,
 * typed errors. What differs is only where it is REGISTERED (`ServerPlugin.mounts`) and how it
 * reaches the host — through this context rather than through nine imports.
 *
 * **The adapter is the seam.** `requestCtx(c)` reads the core `RouteContext` and nothing else
 * reads it, which is why `cfg` can stay `cfg` inside core while every plugin says `config`.
 *
 * The error helpers return `never` and THROW rather than returning an error to throw, so that
 * `if (!row) ctx.notFound('Note not found')` leaves `row` non-null on the next line —
 * `throw ctx.notFound(...)` narrows too but reads worse, and `return ctx.notFound(...)` does not
 * narrow at all.
 *
 * **That narrowing needs `ctx` to be EXPLICITLY annotated**, which is the one trap in this file:
 *
 *     const ctx: RequestCtx = requestCtx(c)   // narrows
 *     const ctx = requestCtx(c)               // does NOT narrow
 *
 * TypeScript applies never-return narrowing only when every name in the call target is explicitly
 * typed, and an inferred `const` is not. The inferred spelling still throws at runtime, so nothing
 * misbehaves — the compiler simply goes on believing the row may be undefined, and the resulting
 * error surfaces in whatever file next touches it rather than here.
 */

import type { AgentRunInterrupt } from '@rocketflare/kit-contracts/ai/interrupts'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { isEmbeddableImageMimeType, isEmbeddableMimeType } from '@rocketflare/kit-contracts/files'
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
import type { TenantEmit } from '@rocketflare/kit-core/events/internal/types'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '@rocketflare/kit-core/http/errors'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import {
  can as canDo,
  guardPermission,
} from '@rocketflare/kit-core/http/middleware/internal/permissions'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { clientIp } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { pageWindow, paginated } from '@rocketflare/kit-core/http/pagination'
import { uuidParam, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext, AppEnv } from '@rocketflare/kit-core/http/types'
import { validate } from '@rocketflare/kit-core/http/validate'
import { apiKeyIdOf } from '@rocketflare/kit-core/identity/api-keys/internal/api-key-session'
import {
  type CookieJar as CoreCookieJar,
  clearFlowCookie as coreClearFlowCookie,
  cookieJar as coreCookieJar,
  readFlowCookie as coreReadFlowCookie,
  setFlowCookie as coreSetFlowCookie,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '@rocketflare/kit-core/identity/sessions/cookies'
import { enqueueJob, enqueueJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { SetResourceGroupsInput } from '@rocketflare/kit-core/permissions/internal/access'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { unitRoleOf } from '@rocketflare/kit-core/permissions/internal/domains'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { MiddlewareHandler } from 'hono'
import type { StartAgentRunInput, StartedAgentRun } from './agent-runs'
import { type UnitAi, unitAi } from './ai'
import { isGlobalAdmin, isOwnerLevel, type PluginAuth, seesAllRows } from './auth'
import { tenantEmitter } from './emit'
import { type DurableObjectNamespaceLike, durableObject, nudgeEntity } from './events'
import { filesStorage } from './storage'
import type { PluginContext } from './types'

export type { AppRouter } from '@rocketflare/kit-core/http/router'
export type { CookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'

/**
 * A unit's own cookies, as {@link cookieJar} hands them out: every `get`, `set` and `delete` names
 * a cookie under `__Host-<unitId>_`, or throws. `unitId` is the unit whose mount answered.
 */
export interface UnitCookieJar extends CoreCookieJar {
  readonly unitId: string
}

/** The kit's own cookies: never a unit's, whatever its id (a unit `oauth` owns no `__Host-oauth_state`). */
const KIT_COOKIE_NAMES: ReadonlySet<string> = new Set([
  SESSION_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
])

/** Throws unless `name` is `__Host-<unitId>_<something>` and not one of the kit's own cookies. */
function assertUnitCookieName(unitId: string, name: string): void {
  const prefix = `__Host-${unitId}_`
  if (KIT_COOKIE_NAMES.has(name) || !name.startsWith(prefix) || name.length === prefix.length) {
    throw new Error(
      `Cookie '${name}' is not the ${unitId} unit's own: name it '${prefix}…' (the kit's session and OAuth-state cookies are never a unit's)`
    )
  }
}

/**
 * The request's cookies and the response's `Set-Cookie`, scoped to the unit whose mount is
 * answering (a domain's, a plugin's, its public or outside mount): it reads, writes and clears only
 * cookies named `__Host-<unitId>_…`, so a unit never reads the session cookie's value nor writes
 * over a kit cookie. A core route (no unit stamped) gets none: it throws. On a local http app the
 * name is written under the port's dev name, as the session's.
 */
export function cookieJar(c: AppContext): UnitCookieJar {
  const unitId = c.get('unitId')
  if (unitId === undefined) {
    throw new Error("cookieJar: only a unit's own route has a cookie jar (no unit is stamped here)")
  }
  const jar = coreCookieJar(c)
  return {
    unitId,
    get: name => {
      assertUnitCookieName(unitId, name)
      return jar.get(name)
    },
    set: (name, value, options) => {
      assertUnitCookieName(unitId, name)
      jar.set(name, value, options)
    },
    delete: (name, options) => {
      assertUnitCookieName(unitId, name)
      jar.delete(name, options)
    },
  }
}

/**
 * A unit's own in-flight auth flow (an OAuth connect's state, PKCE verifier, return path), held in
 * a short-lived cookie the kit's own sign-in uses too: `setFlowCookie(cookieJar(c), name, value)`
 * writes a 10-minute HttpOnly, SameSite=Lax cookie, `readFlowCookie` reads it on the callback and
 * `clearFlowCookie` removes it. The name must be `__Host-<unit id>_…`, the unit's own: another
 * unit's prefix, a bare name and the kit's session and OAuth-state cookies throw.
 */
export function setFlowCookie(jar: UnitCookieJar, name: string, value: string): void {
  assertUnitCookieName(jar.unitId, name)
  coreSetFlowCookie(jar, name, value)
}

/** Read a unit's own flow cookie (`setFlowCookie` says which names). */
export function readFlowCookie(jar: UnitCookieJar, name: string): string | undefined {
  assertUnitCookieName(jar.unitId, name)
  return coreReadFlowCookie(jar, name)
}

/** Clear a unit's own flow cookie (`setFlowCookie` says which names). */
export function clearFlowCookie(jar: UnitCookieJar, name: string): void {
  assertUnitCookieName(jar.unitId, name)
  coreClearFlowCookie(jar, name)
}

export type {
  PluginMount,
  PluginPublicMount,
  PluginPublicMountOptions,
  PublicSiteCsp,
  PublicSiteFormPath,
  PublicSitesDeclaration,
} from './plugin-types'
/**
 * The three things a plugin builds a router out of. They are functions rather than context methods
 * because they run at MODULE scope, when the router is defined and no request exists yet.
 */
/** `{ limit, offset }` from a validated `?page=&pageSize=`, for a plugin's own query module. */
export { createRouter, pageWindow, validate }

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
 * What a route handler is handed.
 *
 * Everything on it is already bound to THIS request and THIS tenant, which is the property that
 * matters: there is no method here that can be pointed at another organisation by accident, and a
 * `tenantId` parameter arriving from a client is therefore always a bug rather than sometimes one.
 */
export interface RequestCtx extends PluginContext, PluginAuth {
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

  // ---- reading the request ---------------------------------------------------------------------

  /**
   * A `:id`-style parameter that must be a UUID. Anything else is a 404, never a database error —
   * which also stops the route being a probe for which id shapes exist.
   */
  uuid(name: string): string
  /** The value `validate('json' | 'query' | 'param', schema)` already parsed. */
  valid<T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie'): T

  // ---- answering ---------------------------------------------------------------------------

  /** `{ items, pagination }` — the one list shape every consumer parses. */
  page<T>(
    items: T[],
    total: number,
    query: PaginationQuery
  ): { items: T[]; pagination: PaginationMeta }
  /**
   * Let a same-origin page FRAME this one response (`X-Frame-Options: SAMEORIGIN` + CSP
   * `frame-ancestors 'self'` instead of `DENY` + `'none'`) — the opt-in `/api/files/:id` uses for
   * the document viewer's PDF embed. Pass the content type of the body you are about to return,
   * read from YOUR row, never from the request: only an `EMBEDDABLE_MIME_TYPES` type
   * (`@rocketflare/kit-contracts/files`, `application/pdf`) or an `EMBEDDABLE_IMAGE_MIME_TYPES`
   * raster image (PNG, JPEG, GIF, WebP; never SVG) is let through, and the answer says
   * whether it was. Call it before any early return (an `If-None-Match` 304 included), or a
   * revalidation from inside the frame loses the header and the embed goes blank.
   */
  embeddable(contentType: string): boolean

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

  // ---- escaping ------------------------------------------------------------------------------

  /**
   * A snapshot of this context that outlives the handler.
   *
   * There is exactly one situation this is for: a plugin hands a CALLBACK to a library, and the
   * library calls it somewhere no Hono context exists. The analytics plugin's cube security
   * function is the worked example — drizzle-cube invokes it per query, and reaching for
   * `c.get('auth')` in there is reaching for a request that has gone.
   *
   * Build it IN the handler and pass it down. `RequestCtx` itself is deliberately NOT widened to
   * work outside a handler: half its methods are about a request (`valid`, `uuid`, `defer`), and a
   * context that silently half-works is worse than one that is a different type.
   */
  detached(): DetachedCtx
  /** The realtime handle, for a plugin service that takes `realtime?` the way core services do. */
  readonly realtime: Realtime
}

/**
 * What survives the handler: data and a database, no request.
 *
 * It carries no `defer` (nothing left to attach the work to), no `valid`/`uuid` (no request to read)
 * and no `guard` (the ability is a request-scoped object). Everything it DOES carry is either a
 * value or a handle the caller is already responsible for.
 */
export interface DetachedCtx extends PluginContext {
  tenantId: string
  userId: string
  role: PluginAuth['role']
  isAdmin: boolean
  /** As on `RequestCtx`: the role inside the unit that built this snapshot. */
  unitRole: PluginAuth['unitRole']
  isUnitAdmin: boolean
  features: readonly string[]
  scope: AccessScope
  /** As on `RequestCtx` — a value, so it survives the request that resolved it. */
  groups: readonly GroupRef[]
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

/**
 * Build a plugin's request context from the core one.
 *
 * This is the ONLY function in the plugin surface that names `withAuthAndDb`, `c.get(...)` or
 * `cfg` — which is what makes "a plugin receives everything as injected context" a rule a source
 * scan can enforce rather than a habit.
 */
export function requestCtx(c: AppContext): RequestCtx {
  const route = withAuthAndDb(c)
  const { auth } = route
  let scope: AccessScope | undefined
  // The unit whose mount is answering (stamped in `api/index.ts`); absent on a core route.
  const unitId = c.get('unitId')
  const role = auth.tenantUser?.role ?? null
  const unitRole = unitRoleOf(role, auth.domainRoles, unitId)
  const isUnitAdmin = seesAllRows(auth, unitId)
  const platform = platformOf(c)
  const { units, contracts } = hostOf(c)
  // Stamped by every kit build site of the auth context; `actorOfAuth` covers a hand-built one.
  const actor = actorOfAuth(auth)

  /** What the unit's run door needs of this request. */
  const unitRunDeps = () => ({
    db: route.db,
    tenantId: route.tenantId,
    user: route.user,
    actor,
    runs: platform.runs,
    realtime: route.realtime,
    defer: route.defer,
  })

  const ctx: RequestCtx = {
    db: route.db,
    config: route.cfg,
    logger: route.logger,
    env: c.env,
    platform,
    units,
    contracts,
    actor,

    user: route.user,
    userId: route.user.id,
    apiKeyId: apiKeyIdOf(auth),
    tenantId: route.tenantId,
    role,
    isAdmin: seesAllRows(auth),
    unitRole,
    isUnitAdmin,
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
        return resolveRequestedVisibility(route.db, ctx.scope, input)
      },
      set: async (kind, resourceId, input) => {
        const { setResourceGroups } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return setResourceGroups(route.db, units, ctx.scope, kind, resourceId, input)
      },
      grantsFor: async (kind, resourceIds) => {
        const { grantsForResources } = await import(
          '@rocketflare/kit-core/permissions/internal/access'
        )
        return grantsForResources(route.db, units, route.tenantId, kind, [...resourceIds])
      },
    },

    realtime: route.realtime,
    ai: unitAi(
      {
        db: route.db,
        config: route.cfg,
        platform,
        units,
        tracer: route.tracer,
        actor,
        ...(unitId !== undefined && { unitId }),
      },
      route.tenantId
    ),

    guard: (action, subject) => {
      guardPermission(c, action, subject)
    },
    can: (action, subject) => canDo(c, action, subject),
    hasFeature: name => auth.features.includes(name),

    uuid: name => uuidParam(c, name),
    valid: <T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie') =>
      (c.req as unknown as { valid(t: string): T }).valid(target),

    page: (items, total, query) => paginated(items, total, query),
    embeddable: contentType => {
      const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
      if (!isEmbeddableMimeType(type) && !isEmbeddableImageMimeType(type)) return false
      c.set('embeddable', true)
      return true
    },

    defer: route.defer,
    enqueue: (input, options) => enqueueJob(platform.jobs, input, options),
    enqueueMany: async (inputs, options) => {
      await enqueueJobs(platform.jobs, inputs, options)
    },
    nudge: (entity, id) => nudgeEntity(route.realtime, route.tenantId, entity, id),
    storage: () => filesStorage(platform.storage),
    emit: tenantEmitter(
      { db: route.db, logger: route.logger, platform, units, actor },
      route.tenantId
    ),
    durableObject: (namespace, key) => durableObject(namespace, route.tenantId, key),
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
          db: route.db,
          cfg: route.cfg,
          runs: platform.runs,
          tenantId: route.tenantId,
          auth,
          realtime: route.realtime,
          defer: route.defer,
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
      const row = await getRun(route.db, route.tenantId, requireUuid(runId, 'runId'))
      if (!row) throw new NotFoundError('Agent run not found')
      const agents = agentDirectoryOf(units)
      assertUnitReachesAgent(units, own, agents.unitOf(row.agentKey))
      const settled = await settleOnRead(
        {
          db: route.db,
          runs: platform.runs,
          agents,
          realtime: route.realtime,
          settled: { jobs: platform.jobs, units, logger: route.logger },
          defer: route.defer,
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

    detached: () => ({
      db: route.db,
      config: route.cfg,
      logger: route.logger,
      env: c.env,
      platform,
      units,
      contracts,
      actor,
      tenantId: route.tenantId,
      userId: route.user.id,
      role,
      isAdmin: seesAllRows(auth),
      unitRole,
      isUnitAdmin,
      features: auth.features,
      scope: ctx.scope,
      groups: auth.groups,
    }),
  }
  return ctx
}

/** A unit route's own rate limit: `rateLimit({ name, limit, window, key? })`. */
export interface UnitRateLimitOptions {
  /**
   * The limit's name inside the unit: the bucket is `<unitId>:<name>`, so no other unit shares it.
   * Non-empty, no `:`; `rateLimit` throws at definition otherwise.
   */
  name: string
  /** Requests allowed per window, per key: a positive integer. */
  limit: number
  /** The window, in seconds: a positive integer. */
  window: number
  /**
   * Who is counted. Default: the signed-in person (`user:<id>`), else the client IP (`ip:<ip>`) on
   * a public mount. Return a value of your own (an organisation id, a form token) to count by it;
   * it is namespaced under the unit and the name all the same. A value over
   * 200 bytes is counted by its SHA-256.
   */
  key?: (c: AppContext) => string
}

/** Longest `key()` result kept as written (UTF-8 bytes); a longer one is counted by its hash. */
const UNIT_RATE_LIMIT_KEY_MAX_BYTES = 200

/**
 * Why `options` cannot define a limit, or null: `name` a non-empty string with no `:` (it is one
 * segment of the bucket), `limit` and `window` positive integers.
 */
function unitRateLimitProblem(options: UnitRateLimitOptions): string | null {
  const { name, limit, window } = options
  if (typeof name !== 'string' || name === '' || name.includes(':'))
    return `name must be a non-empty string without ':' (got ${JSON.stringify(name)})`
  if (!Number.isSafeInteger(limit) || limit < 1)
    return `limit must be a positive integer (got ${String(limit)})`
  if (!Number.isSafeInteger(window) || window < 1)
    return `window must be a positive integer number of seconds (got ${String(window)})`
  return null
}

/**
 * `who` as written while it fits the bucket name, else `sha256:<hex>` of it: a KV key is at most
 * 512 bytes, and a route's own `key()` may return anything (a form token, a long id).
 */
async function boundedKey(who: string): Promise<string> {
  const bytes = new TextEncoder().encode(who)
  if (bytes.length <= UNIT_RATE_LIMIT_KEY_MAX_BYTES) return who
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return `sha256:${Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')}`
}

/**
 * Rate-limit one of a unit's routes: `router.post('/x', rateLimit({ name: 'x', limit: 5, window:
 * 60 }), validate(…), handler)`. Over the limit it answers 429 `rate_limited` in the kit's error
 * envelope with `Retry-After`. The bucket is `rl:unit:<unitId>:<name>:<key>`, under the unit whose
 * mount answers, so it can collide neither with the kit's own limits (`rl:<name>:<ip>`) nor with
 * another unit's. Like the kit's limits it runs over the platform's limiter (`RATE_LIMIT_KV` on
 * Cloudflare: approximate, not for billing) and does nothing where there is none (local dev).
 */
export function rateLimit(options: UnitRateLimitOptions): MiddlewareHandler<AppEnv> {
  const problem = unitRateLimitProblem(options)
  if (problem) throw new TypeError(`rateLimit: ${problem}`)
  return async (c, next) => {
    const limiter = platformOf(c).rateLimiter
    if (!limiter) return next()
    const unitId = c.get('unitId') ?? CORE_UNIT_ID
    const userId = c.get('auth')?.user.id
    const who = await boundedKey(
      options.key?.(c) ??
        (userId ? `user:${userId}` : `ip:${clientIp({ get: name => c.req.header(name) })}`)
    )
    const decision = await limiter.check(`rl:unit:${unitId}:${options.name}:${who}`, {
      max: options.limit,
      windowSeconds: options.window,
    })
    if (!decision.allowed) {
      c.header('Retry-After', String(decision.retryAfterSeconds))
      throw new RateLimitedError(
        'Too many requests, please try again later',
        decision.retryAfterSeconds
      )
    }
    await next()
  }
}
