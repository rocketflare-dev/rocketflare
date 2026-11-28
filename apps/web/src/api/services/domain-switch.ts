/**
 * The kill switch, read on its own: whether a unit is turned off for an organisation
 * (`domain_settings.enabled = false`). A LEAF — drizzle, the schema and the error classes, never
 * the unit list — because `@/plugins/api` re-exports `requireUnitOn` and is evaluated before the
 * units are (a static import of `units/server` from here would run every unit's module while the
 * plugin API is half-built). Who may open a unit is `domain-settings.ts`, which re-exports these.
 */
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import { ERROR_CODES } from '@rocketflare/shared/errors'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { domainSettings } from '../../db/schema/domain-settings'
import { NotFoundError } from '../utils/core/errors'

/** The units turned off for this organisation (installed or not). */
export async function unitsOff(db: Database, tenantId: string): Promise<Set<string>> {
  const rows = await db
    .select({ domain: domainSettings.domain })
    .from(domainSettings)
    .where(and(eq(domainSettings.tenantId, tenantId), eq(domainSettings.enabled, false)))
  return new Set(rows.map(r => r.domain))
}

/** Whether `unitId` is turned off for this organisation. `core` never is. */
export async function isUnitOff(db: Database, tenantId: string, unitId: string): Promise<boolean> {
  if (unitId === CORE_UNIT_ID) return false
  const [row] = await db
    .select({ enabled: domainSettings.enabled })
    .from(domainSettings)
    .where(and(eq(domainSettings.tenantId, tenantId), eq(domainSettings.domain, unitId)))
  return row?.enabled === false
}

/** The organisations where `unitId` is turned off — what a unit's cron task skips. */
export async function tenantsWithUnitOff(db: Database, unitId: string): Promise<Set<string>> {
  const rows = await db
    .select({ tenantId: domainSettings.tenantId })
    .from(domainSettings)
    .where(and(eq(domainSettings.domain, unitId), eq(domainSettings.enabled, false)))
  return new Set(rows.map(r => r.tenantId))
}

/** 404 `domain_unavailable` — the one answer for "not yours" and "off", so neither is told apart. */
export class DomainUnavailableError extends NotFoundError {
  constructor(unitId: string) {
    super('Not found', ERROR_CODES.domainUnavailable, { domain: unitId })
    this.name = 'DomainUnavailableError'
  }
}

/**
 * Refuse unless `unitId` is on for the caller's organisation. The first line of every function a
 * unit publishes to other units (a domain's `public.ts`, a plugin's published entry): a call from
 * another unit is not gated by this unit's grants — the caller's own door decided — but a unit
 * that is OFF runs no code, whoever calls it.
 */
export async function requireUnitOn(
  caller: { db: Database; tenantId: string },
  unitId: string
): Promise<void> {
  if (await isUnitOff(caller.db, caller.tenantId, unitId)) throw new DomainUnavailableError(unitId)
}
