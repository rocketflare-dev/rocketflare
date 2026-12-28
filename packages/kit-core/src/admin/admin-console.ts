/**
 * The admin console's entry points — everything `routes/admin.ts` answers, the only cross-tenant
 * surface. **Every one asserts the global-admin flag itself, first** (`assertGlobalAdmin`, the same
 * 403 `Global admin access required` as `globalAdminMiddleware`), so an app that remounts or
 * rewrites the admin routes without that middleware still cannot expose one. Then, in the order the
 * routes always made them: `requireMultiTenant` where one organisation makes the question
 * meaningless (the issuer-org link, deleting an organisation, a `new_org`
 * approval, per-organisation flag overrides — 404 `tenancy_mode_single`), the feature key against
 * the registry (an unknown key is 404 `Not found: <key>`, never created), a raw path id's shape
 * (`requireUuid`, 404), and the refusals: blocking yourself (403), a rollout counted in
 * organisations under single-tenant mode (400).
 *
 * The plain operations they call (`admin.ts`, `features.ts`, `tenants.ts`) assert nothing and stay
 * `(db, …)` for seeds, evals and tests. Effects arrive as arguments: `realtime` for the nudges
 * (`features.changed` to the one tenant whose override moved), `jobs` and `locks` for a deletion,
 * `env` for the suspension hooks, and `refreshAuth` — the caller's re-resolved session after
 * support enter/leave changed it.
 */

import type {
  AdminTenantDetail,
  AdminTenantListItem,
  AdminTenantListQuery,
  AdminUserDetail,
  AdminUserListItem,
  AdminUserListQuery,
} from '@rocketflare/kit-contracts/admin'
import type {
  AccessRequest,
  AccessRequestListQuery,
  DecideAccessRequest,
} from '@rocketflare/kit-contracts/identity/access-requests'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { KitContracts, KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type {
  FeatureFlag,
  FeatureName,
  TenantFeatureOverride,
  UpdateFeatureFlagRequest,
} from '@rocketflare/kit-contracts/registry/features'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { CoreConfig } from '../config'
import type { KitDatabase } from '../db/client'
import {
  clearTenantOverride,
  listFeatureFlags,
  listFlagOverrides,
  setTenantOverride,
  updateFeatureFlag,
} from '../features/internal/features'
import { clearOrganisationChoices } from '../features/organisation-choices'
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../http/errors'
import { rolesOf } from '../http/middleware/internal/permissions'
import type { AuthContext } from '../http/types'
import { buildSessionResponse } from '../identity/admission'
import type { ValidatedJobs } from '../jobs/internal/producer'
import type { Logger } from '../observability/logger'
import { requireMultiTenant } from '../org/tenancy'
import { confirmAndDeleteTenant } from '../org/tenants'
import { requireUuid } from '../permissions/internal/assert-can'
import type { Locks, Platform } from '../platform/types'
import { nudge, type Realtime, realtimeEvent } from '../realtime/internal/realtime'
import type { AfterCommitContext, CoreUnit } from '../units/units'
import {
  decideAccessRequest,
  enterSupport,
  getAdminTenant,
  getAdminUser,
  leaveSupport,
  listAccessRequests,
  listAdminTenants,
  listAdminUsers,
  setGlobalAdmin,
  setTenantExternalOrg,
  setTenantSuspended,
  setUserBlocked,
} from './internal/admin'

type AdminLogger = Pick<Logger, 'info' | 'warn' | 'error'>

/**
 * The caller: the platform flag (asserted), the person and their `actor`, for the records they
 * leave (a global admin's actor names another organisation, or none, while they act in this one).
 */
/** The console's caller; `ability` (when given) names the app's matrix the counts read. */
type AdminActor = Pick<AuthContext, 'isGlobalAdmin' | 'user' | 'actor'> &
  Partial<Pick<AuthContext, 'ability'>>

/** Who acts. There is no tenant: the console reaches across them. */
export interface AdminConsoleScope {
  db: KitDatabase
  auth: AdminActor
}

/** A scope whose answer depends on the deployment's config (tenancy mode, IdP-managed tenancy). */
export interface AdminConsoleConfigScope extends AdminConsoleScope {
  cfg: CoreConfig
}

/** A feature-flag screen naming a key: the app's flag registry (`contractsOf(c)`) answers it. */
export interface FeatureFlagKeyScope extends AdminConsoleConfigScope {
  contracts: KitContractsSlice<'features'>
}

/** The feature-flag screens: which keys the deployment ships depends on the app's units too. */
export interface FeatureFlagAdminScope extends FeatureFlagKeyScope {
  /** The app's units (`unitsOf(c)`): their `deploymentFeatures` join `FEATURES_ENABLED`. */
  units: readonly CoreUnit[]
}

/** Re-resolves the caller's session after support enter/leave moved it; null = signed out. */
export type RefreshAuth = () => Promise<AuthContext | null>

/** 403 `Global admin access required` unless the platform flag is set — the console's own door. */
export function assertGlobalAdmin(auth: Pick<AuthContext, 'isGlobalAdmin'>): void {
  if (!auth.isGlobalAdmin) throw new ForbiddenError('Global admin access required')
}

/**
 * A feature key from the shared registry, never from the request: a flag that no code reads does
 * nothing, so there is no "create" and an unknown key is simply not found.
 */
export function requireFeatureKey(
  contracts: KitContractsSlice<'features'>,
  key: string | undefined
): FeatureName {
  if (!key || !contracts.features.isFeatureName(key)) {
    throw new NotFoundError(`Not found: ${key ?? 'feature'}`)
  }
  return key
}

// ---- Access requests ------------------------------------------------------------------------

/** Every access request, pending first (`GET /access-requests`). */
export async function listAccessRequestsAs(
  scope: AdminConsoleScope,
  query: AccessRequestListQuery
): Promise<{ items: AccessRequest[]; total: number }> {
  assertGlobalAdmin(scope.auth)
  return listAccessRequests(scope.db, query)
}

/** Approve or reject one (`POST /access-requests/:id/decide`); a new organisation needs multi mode. */
export async function decideAccessRequestAs(
  deps: AdminConsoleConfigScope & {
    logger: AdminLogger
    jobs: ValidatedJobs | null
    /** The app's units (`unitsOf(c)`): a new organisation's `onTenantCreated` hooks. */
    units: readonly CoreUnit[]
    /** The app's contracts (`contractsOf(c)`): the new organisation's features resolve over them. */
    contracts: KitContracts
    /** Tells the requester's bell, and the units that hear of notifications. Omitted: neither. */
    realtime?: Realtime
  },
  requestId: string | undefined,
  decision: DecideAccessRequest
): Promise<AccessRequest> {
  const { db, cfg, logger, jobs, auth, units, contracts, realtime } = deps
  assertGlobalAdmin(auth)
  if (decision.decision === 'approve' && decision.approve.mode === 'new_org') {
    requireMultiTenant(cfg)
  }
  const id = requireUuid(requestId, 'id')
  return decideAccessRequest(db, cfg, logger, jobs, {
    id,
    decision,
    admin: auth.user,
    actor: auth.actor,
    units,
    contracts,
    realtime,
  })
}

// ---- Tenants --------------------------------------------------------------------------------

/** Every organisation (`GET /tenants`); in single mode the one, which the console opens. */
export async function listAdminTenantsAs(
  scope: AdminConsoleConfigScope,
  query: AdminTenantListQuery
): Promise<{ items: AdminTenantListItem[]; total: number }> {
  assertGlobalAdmin(scope.auth)
  return listAdminTenants(scope.db, query, rolesOf({ ability: scope.auth.ability }))
}

/** One organisation with its members (`GET /tenants/:id`) — in single mode too. */
export async function getAdminTenantAs(
  scope: AdminConsoleConfigScope,
  tenantId: string | undefined
): Promise<AdminTenantDetail> {
  const { db, cfg, auth } = scope
  assertGlobalAdmin(auth)
  return getAdminTenant(
    db,
    cfg,
    requireUuid(tenantId, 'id'),
    auth.user.id,
    rolesOf({ ability: auth.ability })
  )
}

/**
 * Link an organisation to the OIDC issuer's org, or unlink it (`PUT /tenants/:id/external-org`).
 * The link only means something under IdP-managed tenancy, which needs multi mode.
 */
export async function setTenantExternalOrgAs(
  scope: AdminConsoleConfigScope,
  tenantId: string | undefined,
  externalOrgId: string | null
): Promise<{ id: string; externalOrgId: string | null }> {
  const { db, cfg, auth } = scope
  assertGlobalAdmin(auth)
  requireMultiTenant(cfg)
  const row = await setTenantExternalOrg(
    db,
    requireUuid(tenantId, 'id'),
    externalOrgId,
    auth.user,
    auth.actor
  )
  return { id: row.id, externalOrgId: row.externalOrgId }
}

/**
 * Delete an organisation as its owner could (`DELETE /tenants/:id`): the slug typed back, every
 * unit's `onTenantDeleting` (when `deps.units` is given), the cascade and `tenant.purge` under the
 * `tenant:delete:<id>` lock. For a tenant no owner can reach (one IdP-managed tenancy created)
 * this is the only way to remove it. `force` skips each unit whose hook threw or timed out, never
 * one that refused. Its activity log goes with it, so the deletion (forced or not, and the units
 * skipped) is logged here instead.
 */
export async function deleteTenantAsAdmin(
  deps: AdminConsoleConfigScope & {
    logger: AdminLogger
    jobs: ValidatedJobs | undefined | null
    locks: Locks | null
    realtime: Realtime
    /** The app's units (`unitsOf(c)`): their `onTenantDeleting` hooks. Omitted, none is asked. */
    units?: readonly CoreUnit[]
    /** The bindings each `onTenantDeleting` is handed (`c.env`); required with `units`. */
    env?: RegisteredBindings
  },
  tenantId: string | undefined,
  confirm: string,
  force?: boolean
): Promise<void> {
  const { db, cfg, logger, auth, jobs, locks, realtime, units, env } = deps
  assertGlobalAdmin(auth)
  requireMultiTenant(cfg)
  const id = requireUuid(tenantId, 'id')
  const forced = force === true
  const { tenant, skippedUnits } = await confirmAndDeleteTenant(db, id, confirm, {
    jobs,
    locks,
    realtime,
    units,
    env,
    logger,
    force: forced,
  })
  logger.info(
    { tenantId: id, tenantSlug: tenant.slug, adminUserId: auth.user.id, forced, skippedUnits },
    'organisation deleted by a global admin'
  )
}

/** Suspend or reactivate an organisation (`POST /tenants/:id/suspend`). */
export async function setTenantSuspendedAs(
  deps: AdminConsoleScope & {
    env: RegisteredBindings
    /** The request's platform and units: each unit's suspension and status hooks. */
    platform: Platform
    units: readonly CoreUnit[]
    logger: AdminLogger
    realtime: Realtime
    /**
     * The deployment's config (`c.get('config')`): with the platform and the logger, what each
     * unit's `onTenantStatusChanged` is handed to queue work. Omitted, those hooks are handed none.
     */
    cfg?: CoreConfig
  },
  tenantId: string | undefined,
  suspended: boolean
): Promise<{ id: string; status: string }> {
  const { db, auth, env, platform, cfg, units, logger, realtime } = deps
  assertGlobalAdmin(auth)
  const row = await setTenantSuspended(db, {
    tenantId: requireUuid(tenantId, 'id'),
    suspended,
    admin: auth.user,
    actor: auth.actor,
    env,
    platform,
    config: cfg,
    units,
    logger,
    realtime,
  })
  return { id: row.id, status: row.status }
}

/** The caller's session answer once support enter/leave has moved it; 401 if it is gone. */
async function refreshedSession(
  db: KitDatabase,
  cfg: CoreConfig,
  refreshAuth: RefreshAuth
): Promise<SessionResponse> {
  const refreshed = await refreshAuth()
  if (!refreshed) throw new UnauthorizedError()
  return buildSessionResponse(db, cfg, refreshed)
}

/**
 * Enter an organisation as support (`POST /tenants/:id/support/enter`): a REAL `support`
 * membership row, the session pointed at it, and the refreshed session as the answer.
 */
export async function enterSupportAs(
  deps: AdminConsoleConfigScope & { auth: AdminActor & Pick<AuthContext, 'session'> },
  tenantId: string | undefined,
  refreshAuth: RefreshAuth
): Promise<SessionResponse> {
  const { db, cfg, auth } = deps
  assertGlobalAdmin(auth)
  await enterSupport(db, requireUuid(tenantId, 'id'), auth.user, auth.session.id, auth.actor)
  return refreshedSession(db, cfg, refreshAuth)
}

/** What `leaveSupportAs` is handed. */
export interface LeaveSupportDeps extends AdminConsoleConfigScope {
  auth: AdminActor & Pick<AuthContext, 'session'>
  realtime: Realtime
  /**
   * The app's units (`unitsOf(c)`): pass it, or no unit's `onMembershipEnded` runs.
   * @deprecated No replacement: omitting `units` is deprecated, and a later minor makes it
   * required. Pass `unitsOf(c)`; the deprecation is of the optional form, not of the field.
   */
  units?: readonly CoreUnit[]
  /**
   * The request's platform, config and logger: each unit's `beforeMembershipEnded` runs for the
   * support row that ends. Omitted, none runs.
   */
  after?: AfterCommitContext
}

/** Leave support (`POST /tenants/:id/support/leave`): the `support` row removed, session unpinned. */
export async function leaveSupportAs(
  deps: LeaveSupportDeps,
  tenantId: string | undefined,
  refreshAuth: RefreshAuth
): Promise<SessionResponse> {
  const { db, cfg, auth, realtime } = deps
  assertGlobalAdmin(auth)
  await leaveSupport(db, {
    tenantId: requireUuid(tenantId, 'id'),
    admin: auth.user,
    sessionId: auth.session.id,
    actor: auth.actor,
    units: deps.units ?? [],
    after: deps.after,
    realtime,
  })
  return refreshedSession(db, cfg, refreshAuth)
}

// ---- Users ----------------------------------------------------------------------------------

/** Every person, newest first (`GET /users`). */
export async function listAdminUsersAs(
  scope: AdminConsoleScope,
  query: AdminUserListQuery
): Promise<{ items: AdminUserListItem[]; total: number }> {
  assertGlobalAdmin(scope.auth)
  return listAdminUsers(scope.db, query)
}

/** One person with their memberships and linked providers (`GET /users/:id`). */
export async function getAdminUserAs(
  scope: AdminConsoleScope,
  userId: string | undefined
): Promise<AdminUserDetail> {
  assertGlobalAdmin(scope.auth)
  return getAdminUser(scope.db, requireUuid(userId, 'id'))
}

/** What `setGlobalAdminAs` is handed. */
export interface SetGlobalAdminDeps extends AdminConsoleScope {
  realtime: Realtime
  /**
   * The app's units (`unitsOf(c)`): pass it, or no unit's `onMembershipEnded` runs for the
   * `support` rows a revocation ends.
   * @deprecated No replacement: omitting `units` is deprecated, and a later minor makes it
   * required. Pass `unitsOf(c)`; the deprecation is of the optional form, not of the field.
   */
  units?: readonly CoreUnit[]
  /** The request's platform, config and logger: each unit's `beforeMembershipEnded` runs for an ended support row. */
  after?: AfterCommitContext
}

/** Grant or take away the platform flag (`POST /users/:id/global-admin`); the last one stays. */
export async function setGlobalAdminAs(
  deps: SetGlobalAdminDeps,
  userId: string | undefined,
  isGlobalAdmin: boolean
): Promise<{ id: string; isGlobalAdmin: boolean }> {
  const { db, auth, realtime } = deps
  assertGlobalAdmin(auth)
  const updated = await setGlobalAdmin(db, {
    userId: requireUuid(userId, 'id'),
    isGlobalAdmin,
    actor: auth.user,
    actingAs: auth.actor,
    units: deps.units ?? [],
    after: deps.after,
    realtime,
  })
  return { id: updated.id, isGlobalAdmin: updated.isGlobalAdmin }
}

/** Block or unblock a person (`POST /users/:id/block`); never yourself (403). */
export async function setUserBlockedAs(
  deps: AdminConsoleScope & {
    realtime: Realtime
    /** The app's units (`unitsOf(c)`): a block runs their `onMembershipEnded`. */
    units: readonly CoreUnit[]
    /**
     * The request's platform, config and logger: handed to each unit's `afterMembershipEnded` once
     * a block has committed. Omitted, none runs.
     */
    after?: AfterCommitContext
  },
  userId: string | undefined,
  blocked: boolean
): Promise<{ id: string; blockedAt: Date | null }> {
  const { db, auth, realtime, units, after } = deps
  assertGlobalAdmin(auth)
  const id = requireUuid(userId, 'id')
  if (id === auth.user.id) throw new ForbiddenError('You cannot block yourself')
  const updated = await setUserBlocked(db, { userId: id, blocked, units, after, realtime })
  return { id: updated.id, blockedAt: updated.blockedAt }
}

// ---- Feature flags --------------------------------------------------------------------------

/** Every registry flag with its platform state (`GET /feature-flags`). */
export async function listFeatureFlagsAs(
  scope: FeatureFlagAdminScope
): Promise<{ items: FeatureFlag[]; total: number }> {
  assertGlobalAdmin(scope.auth)
  const items = await listFeatureFlags(scope.db, scope.cfg, scope)
  return { items, total: items.length }
}

/**
 * Change a flag's platform state (`PATCH /feature-flags/:key`). Under single-tenant mode a
 * rollout must count people: a percentage over ONE organisation is all-or-nothing decided by an
 * opaque hash, which reads as a bug rather than a rollout, so it fails loud (400).
 */
export async function updateFeatureFlagAs(
  scope: FeatureFlagAdminScope,
  rawKey: string | undefined,
  patch: UpdateFeatureFlagRequest
): Promise<FeatureFlag> {
  const { db, cfg, auth } = scope
  assertGlobalAdmin(auth)
  const key = requireFeatureKey(scope.contracts, rawKey)
  if (cfg.TENANCY_MODE === 'single') {
    const unit = patch.rolloutUnit
    if (patch.state === 'rollout' && unit !== 'user') {
      throw new ValidationError(
        { rolloutUnit: 'Must be "user" in single-tenant mode.' },
        'There is only one organisation, so a rollout counted in organisations is all-or-nothing. Count people instead.'
      )
    }
    // The overrides page does not exist here, so an organisation's own choice left standing would
    // silently beat what the global admin just decided.
    if (patch.state !== undefined) await clearOrganisationChoices(db, key)
  }
  return updateFeatureFlag(db, cfg, scope, key, patch, auth.user.id)
}

/**
 * The organisations overriding a flag (`GET /feature-flags/:key/overrides`); with one
 * organisation the platform state already IS its answer, so 404 `tenancy_mode_single`.
 */
export async function listFlagOverridesAs(
  scope: FeatureFlagKeyScope,
  rawKey: string | undefined
): Promise<{ items: TenantFeatureOverride[]; total: number }> {
  assertGlobalAdmin(scope.auth)
  requireMultiTenant(scope.cfg)
  const items = await listFlagOverrides(scope.db, requireFeatureKey(scope.contracts, rawKey))
  return { items, total: items.length }
}

/**
 * Set one organisation's override (`PUT /feature-flags/:key/overrides/:tenantId`), then nudge
 * `features.changed` to that organisation: features ride the session, so the nudge invalidates
 * auth. Only the affected tenant is touched — a platform change would be one RPC per tenant, which
 * is why that is left to the next session fetch.
 */
export async function setTenantOverrideAs(
  deps: FeatureFlagKeyScope & { realtime: Realtime },
  rawKey: string | undefined,
  rawTenantId: string | undefined,
  enabled: boolean
): Promise<void> {
  const { db, cfg, auth, realtime, contracts } = deps
  assertGlobalAdmin(auth)
  requireMultiTenant(cfg)
  const key = requireFeatureKey(contracts, rawKey)
  const tenantId = requireUuid(rawTenantId, 'tenantId')
  await setTenantOverride(db, contracts, key, tenantId, enabled, auth.user.id)
  nudge(realtime, realtimeEvent('features.changed', tenantId))
}

/** Drop one organisation's override (`DELETE …/overrides/:tenantId`), nudging it the same way. */
export async function clearTenantOverrideAs(
  deps: FeatureFlagKeyScope & { realtime: Realtime },
  rawKey: string | undefined,
  rawTenantId: string | undefined
): Promise<void> {
  const { db, cfg, auth, realtime, contracts } = deps
  assertGlobalAdmin(auth)
  requireMultiTenant(cfg)
  const key = requireFeatureKey(contracts, rawKey)
  const tenantId = requireUuid(rawTenantId, 'tenantId')
  await clearTenantOverride(db, key, tenantId)
  nudge(realtime, realtimeEvent('features.changed', tenantId))
}
