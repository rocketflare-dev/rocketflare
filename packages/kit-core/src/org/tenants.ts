/**
 * Tenant, tenant settings and per-user preferences. Every function takes the tenant id
 * from the auth context — never from the request.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  TenantUserSettings as TenantUserSettingsDto,
  UserPreferences,
} from '@rocketflare/kit-contracts/identity/user-settings'
import type {
  TenantSettings as TenantSettingsDto,
  UpdateTenantSettingsRequest,
} from '@rocketflare/kit-contracts/org/tenant-settings'
import type {
  Tenant as TenantDto,
  UpdateTenantRequest,
} from '@rocketflare/kit-contracts/org/tenants'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { and, eq } from 'drizzle-orm'
import type { CoreConfig } from '../config'
import { isIdpManaged } from '../config'
import { asDatabaseOwner, type KitDatabase } from '../db/client'
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../http/errors'
import { operationLock } from '../http/middleware/rate-limit'
import type { AuthContext } from '../http/types'
import { enqueueJob, requireJobsQueue, type ValidatedJobs } from '../jobs/internal/producer'
import type { Logger } from '../observability/logger'
import type { Locks } from '../platform/types'
import { nudge, type Realtime, realtimeEvent } from '../realtime/internal/realtime'
import { tenantSettings, tenants, tenantUserSettings } from '../schema'
import { runTenantDeletingHooks } from '../units/unit-hooks'
import type { CoreUnit } from '../units/units'
import { forgetTenantStatus } from './internal/tenant-status'

/**
 * Why this person may not create an organisation themselves, or null when they may. The ONE rule
 * `POST /api/tenants` enforces and `GET /auth/session` reports as `canCreateTenant`, so the UI never
 * offers a button the server refuses. Single mode is the route's own 404 (`requireMultiTenant`).
 * Under IdP-managed tenancy the issuer decides which organisations exist; a person whose access
 * request is pending or rejected waits for an admin; under `TENANT_CREATION=admin_only` everybody
 * but a global admin does (checked first, so a pending requester gets that code too). Somebody whose
 * account came from a public site (`users.external_only`) was never let in: unless sign-up is open,
 * they wait as a requester does. The
 * owned-organisation ceiling is checked at creation, where the count is read under the lock.
 */
export function tenantCreationRefusal(
  cfg: CoreConfig,
  auth: Pick<AuthContext, 'isGlobalAdmin' | 'tenantId' | 'accessRequestStatus'> & {
    user?: { externalOnly?: boolean }
  }
): ConflictError | ForbiddenError | null {
  if (isIdpManaged(cfg)) {
    return new ConflictError(
      'Organisations are managed by your identity provider.',
      ERROR_CODES.idpManaged
    )
  }
  if (cfg.TENANT_CREATION === 'admin_only' && !auth.isGlobalAdmin) {
    return new ForbiddenError(
      'Organisations are created by an administrator.',
      ERROR_CODES.tenantCreationAdminOnly
    )
  }
  if (
    !auth.isGlobalAdmin &&
    auth.tenantId === null &&
    (auth.accessRequestStatus === 'pending' || auth.accessRequestStatus === 'rejected')
  ) {
    return new ForbiddenError(
      'Your access request has not been approved',
      ERROR_CODES.pendingApproval
    )
  }
  if (!auth.isGlobalAdmin && auth.user?.externalOnly && cfg.SIGNUP_MODE !== 'open') {
    return new ForbiddenError(
      'An administrator has not let you in yet',
      ERROR_CODES.pendingApproval
    )
  }
  return null
}

export function toTenantDto(row: typeof tenants.$inferSelect): TenantDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export async function getTenant(db: KitDatabase, tenantId: string): Promise<TenantDto> {
  const row = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  if (!row) throw new NotFoundError('Organisation not found')
  return toTenantDto(row)
}

export async function updateTenant(
  db: KitDatabase,
  tenantId: string,
  patch: UpdateTenantRequest,
  realtime?: Realtime
) {
  if (patch.slug) {
    const slug = patch.slug
    // A slug is unique across organisations, so the clash is one this organisation cannot see.
    const clash = await asDatabaseOwner(db, everywhere =>
      everywhere.query.tenants.findFirst({
        columns: { id: true },
        where: eq(tenants.slug, slug),
      })
    )
    if (clash && clash.id !== tenantId)
      throw new ConflictError('That slug is already taken', 'slug_taken')
  }
  const [row] = await db
    .update(tenants)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.slug !== undefined && { slug: patch.slug }),
    })
    .where(eq(tenants.id, tenantId))
    .returning()
  forgetTenantStatus(db, tenantId)
  if (!row) throw new NotFoundError('Organisation not found')
  nudge(realtime, realtimeEvent('tenant.changed', tenantId, { id: tenantId }))
  return toTenantDto(row)
}

/** What {@link deleteTenant} needs besides the database and the tenant's id. */
export interface DeleteTenantDeps {
  readonly jobs: ValidatedJobs | undefined | null
  readonly realtime?: Realtime
  /**
   * The app's units: each one's `onTenantDeleting` runs before the cascade and may stop it.
   * Omitted, no hook runs (a caller with no unit list: a script); every route passes `unitsOf(c)`.
   */
  readonly units?: readonly CoreUnit[]
  /** The bindings each `onTenantDeleting` is handed; required with `units`. */
  readonly env?: RegisteredBindings
  readonly logger?: Pick<Logger, 'warn'>
  /** A global admin's override: skip a unit whose hook failed. Never a refusal. */
  readonly force?: boolean
}

/**
 * Cascades through every `tenantRef` FK — one statement removes the organisation's world INSIDE
 * Postgres — then enqueues `tenant.purge` for everything outside it (R2 objects, a plugin's own
 * out-of-database state). The cascade alone would leave a deleted tenant's uploads in the
 * bucket for ever.
 *
 * Three orderings are load-bearing. The queue binding is proved BEFORE anything, because the purge
 * is the only thing that can ever reach a deleted tenant's state and a misconfigured deployment
 * must fail while the tenant is still there to describe. Every unit's `onTenantDeleting` runs next,
 * against the intact rows, and may stop the delete (`runTenantDeletingHooks`). And the message is
 * sent AFTER the row is gone, carrying the slug the row will no longer be able to supply, so
 * nothing is purged for an organisation that still exists. Answers the units a forced delete
 * skipped.
 */
export async function deleteTenant(
  db: KitDatabase,
  tenantId: string,
  deps: DeleteTenantDeps
): Promise<{ skippedUnits: string[] }> {
  const queue = requireJobsQueue(deps.jobs)
  let skippedUnits: string[] = []
  if (deps.units) {
    if (!deps.env) throw new Error('deleteTenant: `env` is required with `units`')
    const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
    if (!tenant) throw new NotFoundError('Organisation not found')
    ;({ skippedUnits } = await runTenantDeletingHooks(db, tenant, deps.units, deps.env, {
      force: deps.force,
      logger: deps.logger,
    }))
  }
  const [row] = await db
    .delete(tenants)
    .where(eq(tenants.id, tenantId))
    .returning({ id: tenants.id, slug: tenants.slug })
  forgetTenantStatus(db, tenantId)
  if (!row) throw new NotFoundError('Organisation not found')
  await enqueueJob(queue, {
    type: 'tenant.purge',
    payload: { tenantId, tenantSlug: row.slug },
  })
  // Members still connected refetch the session and land on /select-tenant.
  nudge(deps.realtime, realtimeEvent('tenant.changed', tenantId, { id: tenantId }))
  return { skippedUnits }
}

/**
 * Delete a tenant once its slug is typed back: 400 `confirmation_mismatch` otherwise, then
 * {@link deleteTenant} under the `tenant:delete:<id>` lock (409 `operation_in_progress` for a
 * second caller; released on every path). Answers the tenant as it was and the units a forced
 * delete skipped. Who may call it is the caller's check.
 */
export async function confirmAndDeleteTenant(
  db: KitDatabase,
  tenantId: string,
  confirm: string,
  deps: DeleteTenantDeps & { readonly locks: Locks | null }
): Promise<{ tenant: TenantDto; skippedUnits: string[] }> {
  const tenant = await getTenant(db, tenantId)
  if (confirm !== tenant.slug) {
    throw new BadRequestError(
      'Type the organisation slug to confirm deletion',
      'confirmation_mismatch'
    )
  }
  const { skippedUnits } = await operationLock(deps.locks, `tenant:delete:${tenantId}`, () =>
    deleteTenant(db, tenantId, deps)
  )
  return { tenant, skippedUnits }
}

function toSettingsDto(row: typeof tenantSettings.$inferSelect): TenantSettingsDto {
  return {
    tenantId: row.tenantId,
    timezone: row.timezone,
    notificationsEnabled: row.notificationsEnabled,
    settings: row.settings,
    updatedAt: row.updatedAt,
  }
}

/** Read (creating the default row on first access). */
export async function getTenantSettings(
  db: KitDatabase,
  tenantId: string
): Promise<TenantSettingsDto> {
  const existing = await db.query.tenantSettings.findFirst({
    where: eq(tenantSettings.tenantId, tenantId),
  })
  if (existing) return toSettingsDto(existing)
  const [row] = await db
    .insert(tenantSettings)
    .values({ tenantId })
    .onConflictDoNothing()
    .returning()
  if (row) return toSettingsDto(row)
  return getTenantSettings(db, tenantId)
}

export async function updateTenantSettings(
  db: KitDatabase,
  tenantId: string,
  patch: UpdateTenantSettingsRequest
): Promise<TenantSettingsDto> {
  const current = await getTenantSettings(db, tenantId)
  const [row] = await db
    .update(tenantSettings)
    .set({
      timezone: patch.timezone ?? current.timezone,
      notificationsEnabled: patch.notificationsEnabled ?? current.notificationsEnabled,
      settings: patch.settings ? { ...current.settings, ...patch.settings } : current.settings,
    })
    .where(eq(tenantSettings.tenantId, tenantId))
    .returning()
  if (!row) throw new NotFoundError('Organisation not found')
  return toSettingsDto(row)
}

function toPrefsDto(row: typeof tenantUserSettings.$inferSelect): TenantUserSettingsDto {
  return {
    tenantId: row.tenantId,
    userId: row.userId,
    preferences: row.preferences,
    updatedAt: row.updatedAt,
  }
}

export async function getUserPreferences(db: KitDatabase, tenantId: string, userId: string) {
  const existing = await db.query.tenantUserSettings.findFirst({
    where: and(eq(tenantUserSettings.tenantId, tenantId), eq(tenantUserSettings.userId, userId)),
  })
  if (existing) return toPrefsDto(existing)
  const [row] = await db
    .insert(tenantUserSettings)
    .values({ tenantId, userId })
    .onConflictDoNothing()
    .returning()
  if (row) return toPrefsDto(row)
  return getUserPreferences(db, tenantId, userId)
}

/** Shallow merge; a key set to `null` is removed. */
export async function updateUserPreferences(
  db: KitDatabase,
  tenantId: string,
  userId: string,
  preferences: UserPreferences
) {
  const current = await getUserPreferences(db, tenantId, userId)
  const merged: UserPreferences = { ...current.preferences }
  for (const [key, value] of Object.entries(preferences)) {
    if (value === null) delete merged[key]
    else merged[key] = value
  }
  const [row] = await db
    .update(tenantUserSettings)
    .set({ preferences: merged })
    .where(and(eq(tenantUserSettings.tenantId, tenantId), eq(tenantUserSettings.userId, userId)))
    .returning()
  return row ? toPrefsDto(row) : current
}
