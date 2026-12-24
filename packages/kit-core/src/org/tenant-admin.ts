/**
 * Organisations as a person administers them — everything `routes/tenant.ts` (the CURRENT tenant)
 * and `routes/tenants.ts` (mine; create) answer. Each entry point makes its own checks from the
 * `auth` it is handed, before any write, in the order the routes always made them:
 *
 * - read the tenant or its settings: `read Tenant` (every member);
 * - rename, or change settings: admin-level on the TENANT role (403 `Only admins can update …`);
 *   a slug change is owner-only on top (403), and under IdP-managed tenancy a slug that differs
 *   from the current one is 409 `idp_managed` — the issuer's slug names the tenant it links;
 * - delete: multi-tenant only (404 `tenancy_mode_single`), owner-only (403), the typed slug must
 *   match (400 `confirmation_mismatch`), then under the per-tenant `tenant:delete:<id>` lock;
 * - create: a signed-in session only (403 `insufficient_scope` for an API key), multi-tenant only,
 *   `tenantCreationRefusal` (IdP-managed tenancy 409, `TENANT_CREATION=admin_only` 403 for all but a
 *   global admin, a pending or rejected access request 403), then under the per-person
 *   `tenant:create:<userId>` lock, and the new organisation is selected on the caller's session;
 * - list mine: every membership, except that an API key sees only its own organisation.
 *
 * "Owner" is an explicit `role === 'owner'` (or a global admin) — `isOwnerLevel`, never `manage
 * Tenant`, which `support` holds too. Effects arrive as arguments: `defer` for the activity rows,
 * `realtime` for the nudges, `jobs` for `tenant.purge`, `locks` for the operation lock.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { TenantSummary } from '@rocketflare/kit-contracts/identity/auth'
import type {
  TenantSettings,
  UpdateTenantSettingsRequest,
} from '@rocketflare/kit-contracts/org/tenant-settings'
import type {
  CreateTenantRequest,
  Tenant as TenantDto,
  UpdateTenantRequest,
} from '@rocketflare/kit-contracts/org/tenants'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { recordActivityAs } from '../activity/activity'
import type { CoreConfig } from '../config'
import { isIdpManaged } from '../config'
import { type KitDatabase, ownerDatabase } from '../db/client'
import { ConflictError, ForbiddenError } from '../http/errors'
import { holdsIn, isOwnerLevel } from '../http/middleware/internal/permissions'
import { operationLock } from '../http/middleware/rate-limit'
import type { Defer } from '../http/route-helpers'
import type { AuthContext } from '../http/types'
import { listTenantSummaries } from '../identity/admission'
import {
  assertAccountSession,
  isApiKeySession,
} from '../identity/api-keys/internal/api-key-session'
import { updateSelectedTenant } from '../identity/sessions/internal/sessions'
import type { ValidatedJobs } from '../jobs/internal/producer'
import type { Logger } from '../observability/logger'
import { assertCan } from '../permissions/internal/assert-can'
import type { Locks } from '../platform/types'
import type { Realtime } from '../realtime/internal/realtime'
import type { CoreUnit } from '../units/units'
import { createTenantForUser } from './internal/tenant-creation'
import { requireMultiTenant } from './tenancy'
import {
  confirmAndDeleteTenant,
  getTenant,
  getTenantSettings,
  tenantCreationRefusal,
  toTenantDto,
  updateTenant,
  updateTenantSettings,
} from './tenants'

/** The caller's standing: the ability, the tenant role and the platform flag. */
type TenantActor = Pick<
  AuthContext,
  'ability' | 'isGlobalAdmin' | 'tenantUser' | 'domainRoles' | 'tenant' | 'actor'
> & { user: { id: string } }

/** Who acts on which tenant. `tenantId` is the auth context's, never the request's. */
export interface TenantAdminScope {
  db: KitDatabase
  tenantId: string
  auth: TenantActor
}

/** A rename or a settings change: the activity row's `defer`. */
export interface TenantWriteDeps extends TenantAdminScope {
  defer: Defer
}

/**
 * 403 unless the tenant role administers the organisation's people (`manage TenantMember` in the
 * matrix: owner, admin and support in the kit's) or a global admin. On the tenant role: a domain
 * grant never raises it, and a unit's grants are not read.
 */
function assertTenantAdmin(auth: TenantActor, message: string): void {
  if (!holdsIn(auth, undefined, 'manage', 'TenantMember')) throw new ForbiddenError(message)
}

/** 403 unless the explicit owner (or a global admin) — never `manage Tenant`. */
export function assertOwner(auth: Pick<AuthContext, 'isGlobalAdmin' | 'tenantUser'>): void {
  if (!isOwnerLevel(auth)) throw new ForbiddenError('Only the organisation owner can do this')
}

/** The current tenant (`GET /api/tenant`). */
export async function getCurrentTenant(scope: TenantAdminScope): Promise<TenantDto> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Tenant')
  return getTenant(db, tenantId)
}

/**
 * Rename the current tenant, or change its slug (`PATCH /api/tenant`): admin-level, a slug change
 * owner-only, a managed slug 409 `idp_managed`; `tenant.changed` nudged, then a `tenant.updated`
 * row with the patch as its metadata.
 */
export async function updateCurrentTenant(
  deps: TenantWriteDeps & { cfg: CoreConfig; realtime: Realtime },
  patch: UpdateTenantRequest
): Promise<TenantDto> {
  const { db, cfg, tenantId, auth, defer, realtime } = deps
  assertTenantAdmin(auth, 'Only admins can update the organisation')
  if (patch.slug !== undefined) assertOwner(auth)
  // The issuer's slug names the tenant it links, so under managed tenancy a slug is not self-service.
  if (patch.slug !== undefined && isIdpManaged(cfg) && patch.slug !== auth.tenant?.slug) {
    throw new ConflictError(
      'The organisation slug is managed by your identity provider.',
      ERROR_CODES.idpManaged
    )
  }
  const tenant = await updateTenant(db, tenantId, patch, realtime)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'tenant.updated',
        subjectType: 'Tenant',
        subjectId: tenantId,
        metadata: { ...patch },
      },
      auth.actor
    )
  )
  return tenant
}

/** What a tenant deletion needs besides the database: the purge queue, the lock and the nudge. */
export interface TenantDeleteEffects {
  /** `JOBS_QUEUE`, proved before the delete (`deleteTenant`). */
  jobs: ValidatedJobs | undefined | null
  /** `platform.locks`; `null` (no lock store bound) = the delete simply runs. */
  locks: Locks | null
  realtime: Realtime
  /**
   * The app's units (`unitsOf(c)`): each one's `onTenantDeleting` runs before the cascade, with
   * the rows intact, and may stop the delete (409 `tenant_deletion_refused` or
   * `tenant_deletion_hook_failed`). Omitted, no unit is asked: pass it from every route.
   */
  units?: readonly CoreUnit[]
  /** The bindings each `onTenantDeleting` is handed (`c.env`); required with `units`. */
  env?: RegisteredBindings
  /** Where a failed `onTenantDeleting` is logged. */
  logger?: Pick<Logger, 'warn'>
}

/**
 * Delete a tenant once its slug is typed back: 400 `confirmation_mismatch` otherwise, then every
 * unit's `onTenantDeleting` (when `effects.units` is given), the cascade and `tenant.purge`, all
 * under the `tenant:delete:<id>` lock (409 `operation_in_progress` for a second caller; released
 * on every path). Returns the tenant as it was. Who may call it is the caller's check —
 * {@link deleteCurrentTenant} for an owner, the admin console for a global admin (the only one
 * that may force past a failed hook).
 */
export async function deleteTenantConfirmed(
  db: KitDatabase,
  tenantId: string,
  confirm: string,
  effects: TenantDeleteEffects
): Promise<TenantDto> {
  const { jobs, locks, realtime, units, env, logger } = effects
  const deps = { jobs, locks, realtime, units, env, logger }
  return (await confirmAndDeleteTenant(db, tenantId, confirm, deps)).tenant
}

/**
 * Delete the current tenant (`DELETE /api/tenant`): multi-tenant only (404), owner-only (403),
 * then {@link deleteTenantConfirmed}.
 */
export async function deleteCurrentTenant(
  deps: TenantAdminScope & TenantDeleteEffects & { cfg: Pick<CoreConfig, 'TENANCY_MODE'> },
  confirm: string
): Promise<void> {
  const { db, cfg, tenantId, auth } = deps
  requireMultiTenant(cfg)
  assertOwner(auth)
  await deleteTenantConfirmed(db, tenantId, confirm, deps)
}

/** The current tenant's settings, the default row created on first read (`GET /settings`). */
export async function getCurrentTenantSettings(scope: TenantAdminScope): Promise<TenantSettings> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Tenant')
  return getTenantSettings(db, tenantId)
}

/** Change the current tenant's settings (`PATCH /settings`): admin-level, then a row. */
export async function updateCurrentTenantSettings(
  deps: TenantWriteDeps,
  patch: UpdateTenantSettingsRequest
): Promise<TenantSettings> {
  const { db, tenantId, auth, defer } = deps
  assertTenantAdmin(auth, 'Only admins can update settings')
  const settings = await updateTenantSettings(db, tenantId, patch)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'tenant.settings_updated',
        subjectType: 'Tenant',
        subjectId: tenantId,
      },
      auth.actor
    )
  )
  return settings
}

/**
 * The caller's organisations, oldest membership first (`GET /api/tenants`, the switcher). An API
 * key acts only within its own organisation, so it is shown only that one.
 */
export async function listMyTenants(scope: {
  db: KitDatabase
  /** `actor`: who asks; the answer is their own memberships. */
  auth: Pick<AuthContext, 'session' | 'tenantId' | 'actor'> & { user: { id: string } }
}): Promise<{ items: TenantSummary[]; total: number }> {
  const { db, auth } = scope
  // Their memberships span organisations, whichever one the request is in.
  const summaries = await listTenantSummaries(ownerDatabase(db), auth.user.id)
  const items = isApiKeySession(auth) ? summaries.filter(t => t.id === auth.tenantId) : summaries
  return { items, total: items.length }
}

/**
 * Create an organisation with the caller as its owner and select it on their session (`POST
 * /api/tenants`): a session only (403 `insufficient_scope`), multi-tenant only (404), the creation
 * refusal (409 `idp_managed` / 403 `pending_approval`), then — under the `tenant:create:<userId>`
 * lock — the owned-organisation ceiling (a global admin has none) and the insert.
 */
export async function createTenantAs(
  deps: {
    db: KitDatabase
    cfg: CoreConfig
    auth: Pick<
      AuthContext,
      'session' | 'isGlobalAdmin' | 'tenantId' | 'accessRequestStatus' | 'actor'
    > & {
      user: { id: string; externalOnly?: boolean }
    }
    /** `platform.locks`; `null` (no lock store bound) = the create simply runs. */
    locks: Locks | null
    /** The app's units (`unitsOf(c)`): the new organisation's `onTenantCreated` hooks. */
    units: readonly CoreUnit[]
    /** The app's contracts (`contractsOf(c)`): the new tenant's features resolve over them. */
    contracts: KitContractsSlice<'features'>
  },
  input: CreateTenantRequest
): Promise<TenantDto> {
  const { db, cfg, auth, locks, units, contracts } = deps
  assertAccountSession(auth)
  requireMultiTenant(cfg)
  const refusal = tenantCreationRefusal(cfg, auth)
  if (refusal) throw refusal
  const { name, slug } = input
  const tenant = await operationLock(locks, `tenant:create:${auth.user.id}`, () =>
    createTenantForUser(db, {
      actor: auth.actor,
      name,
      slug,
      userId: auth.user.id,
      role: 'owner',
      config: cfg,
      maxOwnedTenants: auth.isGlobalAdmin ? undefined : cfg.MAX_OWNED_TENANTS_PER_USER,
      units,
      contracts,
    })
  )
  await updateSelectedTenant(db, auth.session.id, tenant.id)
  return toTenantDto(tenant)
}
