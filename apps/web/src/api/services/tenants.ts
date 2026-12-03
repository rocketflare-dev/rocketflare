/**
 * Tenant, tenant settings and per-user preferences. Every function takes the tenant id
 * from the auth context — never from the request.
 */

import { ERROR_CODES } from '@rocketflare/shared/errors'
import type {
  TenantSettings as TenantSettingsDto,
  UpdateTenantSettingsRequest,
} from '@rocketflare/shared/tenant-settings'
import type { Tenant as TenantDto, UpdateTenantRequest } from '@rocketflare/shared/tenants'
import type {
  TenantUserSettings as TenantUserSettingsDto,
  UserPreferences,
} from '@rocketflare/shared/user-settings'
import { and, eq } from 'drizzle-orm'
import { type AppConfig, isIdpManaged } from '../../config'
import type { Database } from '../../db/client'
import { tenantSettings, tenants, tenantUserSettings } from '../../db/schema'
import type { AppBindings, AuthContext } from '../types'
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/core/errors'
import type { Logger } from '../utils/core/logger'
import { runTenantDeletingHooks } from '../utils/db/tenant-helpers'
import { enqueueJob, type JobsQueue, requireJobsQueue } from './jobs'
import { nudge, type Realtime, realtimeEvent } from './realtime'

/**
 * Why this person may not create an organisation themselves, or null when they may. The ONE rule
 * `POST /api/tenants` enforces and `GET /auth/session` reports as `canCreateTenant`, so the UI never
 * offers a button the server refuses. Single mode is the route's own 404 (`requireMultiTenant`).
 * Under IdP-managed tenancy the issuer decides which organisations exist; a person whose access
 * request is pending or rejected waits for an admin. The owned-organisation ceiling is checked at
 * creation, where the count is read under the lock.
 */
export function tenantCreationRefusal(
  cfg: AppConfig,
  auth: Pick<AuthContext, 'isGlobalAdmin' | 'tenantId' | 'accessRequestStatus'>
): ConflictError | ForbiddenError | null {
  if (isIdpManaged(cfg)) {
    return new ConflictError(
      'Organisations are managed by your identity provider.',
      ERROR_CODES.idpManaged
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

export async function getTenant(db: Database, tenantId: string): Promise<TenantDto> {
  const row = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  if (!row) throw new NotFoundError('Organisation not found')
  return toTenantDto(row)
}

export async function updateTenant(
  db: Database,
  tenantId: string,
  patch: UpdateTenantRequest,
  realtime?: Realtime
) {
  if (patch.slug) {
    const clash = await db.query.tenants.findFirst({
      columns: { id: true },
      where: eq(tenants.slug, patch.slug),
    })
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
  if (!row) throw new NotFoundError('Organisation not found')
  nudge(realtime, realtimeEvent('tenant.changed', tenantId, { id: tenantId }))
  return toTenantDto(row)
}

export interface DeleteTenantDeps {
  jobs: JobsQueue | undefined | null
  env: AppBindings
  logger?: Pick<Logger, 'warn'>
  realtime?: Realtime
  /** A global admin's override: skip units whose `onTenantDeleting` failed (never a refusal). */
  force?: boolean
}

/**
 * Cascades through every `tenantRef` FK — one statement removes the organisation's world INSIDE
 * Postgres — then enqueues `tenant.purge` for everything outside it (R2 objects, a plugin's own
 * out-of-database state). The cascade alone would leave a deleted tenant's uploads in the
 * bucket for ever.
 *
 * Two orderings are load-bearing. The queue binding is proved BEFORE the delete, because the purge
 * is the only thing that can ever reach a deleted tenant's state and a misconfigured deployment
 * must fail while the tenant is still there to describe. And the message is sent AFTER the row is
 * gone, carrying the slug the row will no longer be able to supply, so nothing is purged for an
 * organisation that still exists.
 *
 * Before any of it, every unit's `onTenantDeleting` runs against the intact rows and may stop it.
 */
export async function deleteTenant(
  db: Database,
  tenantId: string,
  deps: DeleteTenantDeps
): Promise<{ skippedUnits: string[] }> {
  const { realtime } = deps
  const queue = requireJobsQueue(deps.jobs)
  const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  if (!tenant) throw new NotFoundError('Organisation not found')
  const { skippedUnits } = await runTenantDeletingHooks(db, tenant, deps.env, {
    force: deps.force,
    logger: deps.logger,
  })
  const [row] = await db
    .delete(tenants)
    .where(eq(tenants.id, tenantId))
    .returning({ id: tenants.id, slug: tenants.slug })
  if (!row) throw new NotFoundError('Organisation not found')
  await enqueueJob(queue, {
    type: 'tenant.purge',
    payload: { tenantId, tenantSlug: row.slug },
  })
  // Members still connected refetch the session and land on /select-tenant.
  nudge(realtime, realtimeEvent('tenant.changed', tenantId, { id: tenantId }))
  return { skippedUnits }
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
  db: Database,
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
  db: Database,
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

export async function getUserPreferences(db: Database, tenantId: string, userId: string) {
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
  db: Database,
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
