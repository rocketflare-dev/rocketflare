/**
 * Domain settings — per organisation and unit: who may open it (`tenant` | `groups`) and whether
 * it is on (`db/schema/domain-settings.ts`, docs/CONCEPTS.md §1 "Domain access and the kill switch").
 *
 * Three readers, one rule (`resolveOpenDomains` in `permissions/domains.ts`):
 *
 * - a PERSON's credential — the cookie session reads the rows in its one query; an API key, an MCP
 *   token and an agent run's requester read them here (`listDomainSettings`) — folds them into
 *   `auth.domains`, the units whose doors they may open;
 * - work nobody requested (a queued job, a cron, an event handler, an agent run's step, another
 *   unit's call into a public function) asks only the kill switch: `unitsOff` / `isUnitOff`;
 * - creation of a run reads the unit's mode once (`unitPlacement`) and stamps the row's
 *   `visibility`, so a later change never widens it.
 *
 * Every query names the tenant. Units are read from `serverUnits` at CALL time, never at import
 * (the unit list reads every unit's module, and a unit's module may read this one).
 */
import type {
  DomainSettings,
  RowVisibility,
  UpdateDomainSettingsRequest,
} from '@rocketflare/shared/domain-grants'
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { domainSettings } from '../../db/schema'
import {
  accessModeOf,
  type HeldDomainGrant,
  type OpenDomains,
  resolveOpenDomains,
  type StoredDomainSetting,
  type UnitAccessDefault,
} from '../../permissions/domains'
import { type ServerUnit, serverUnits } from '../../units/server'
import type { AppBindings } from '../types'
import type { Logger } from '../utils/core/logger'
import { bumpPublicSiteSwitch } from './public-site-switch'

export {
  DomainUnavailableError,
  definePublic,
  isUnitOff,
  publicUnitOf,
  requireUnitOn,
  tenantsWithUnitOff,
  unitsOff,
} from './domain-switch'

/** Every installed unit with the access mode its code declares. */
export function unitAccessDefaults(): UnitAccessDefault[] {
  return serverUnits.map(unit => ({ id: unit.id, ...(unit.access && { access: unit.access }) }))
}

/** One organisation's stored rows. Empty for an organisation that never changed one. */
export async function listDomainSettings(
  db: Database,
  tenantId: string
): Promise<StoredDomainSetting[]> {
  return db
    .select({
      domain: domainSettings.domain,
      access: domainSettings.access,
      enabled: domainSettings.enabled,
    })
    .from(domainSettings)
    .where(eq(domainSettings.tenantId, tenantId))
}

/** `auth.domains` and the units the person holds a grant in, for one membership. */
export function openDomainsFor(input: {
  tenantRole: Parameters<typeof resolveOpenDomains>[0]['tenantRole']
  bypass: boolean
  grants: readonly HeldDomainGrant[]
  settings: readonly StoredDomainSetting[]
}): OpenDomains {
  return resolveOpenDomains({ units: unitAccessDefaults(), ...input })
}

/**
 * Where a new run or thread of `unitId` lands: whether the unit is on, and the `visibility` to
 * stamp on the row from its access mode. `core` is always on and `tenant`.
 */
export async function unitPlacement(
  db: Database,
  tenantId: string,
  unitId: string
): Promise<{ enabled: boolean; visibility: RowVisibility }> {
  if (unitId === CORE_UNIT_ID) return { enabled: true, visibility: 'tenant' }
  const [row] = await db
    .select({ access: domainSettings.access, enabled: domainSettings.enabled })
    .from(domainSettings)
    .where(and(eq(domainSettings.tenantId, tenantId), eq(domainSettings.domain, unitId)))
  const unit = unitAccessDefaults().find(u => u.id === unitId) ?? { id: unitId }
  const mode = accessModeOf(unit, row ? { domain: unitId, ...row } : undefined)
  return { enabled: row?.enabled !== false, visibility: mode }
}

/** Each installed unit's mode and switch in this organisation, in unit order, for the admin screen. */
export async function unitSettingsView(db: Database, tenantId: string): Promise<DomainSettings[]> {
  const stored = new Map((await listDomainSettings(db, tenantId)).map(s => [s.domain, s]))
  return unitAccessDefaults().map(unit => {
    const setting = stored.get(unit.id)
    return {
      domain: unit.id,
      access: accessModeOf(unit, setting),
      defaultAccess: unit.access ?? 'tenant',
      enabled: setting?.enabled !== false,
    }
  })
}

/** Change a unit's mode, its switch, or both. The caller has checked the unit is installed. */
export async function setDomainSettings(
  db: Database,
  tenantId: string,
  domain: string,
  change: UpdateDomainSettingsRequest,
  updatedByUserId: string
): Promise<void> {
  const set = {
    ...(change.access !== undefined && { access: change.access }),
    ...(change.enabled !== undefined && { enabled: change.enabled }),
    updatedByUserId,
  }
  await db
    .insert(domainSettings)
    .values({ tenantId, domain, ...set })
    .onConflictDoUpdate({
      target: [domainSettings.tenantId, domainSettings.domain],
      set: { ...set, updatedAt: new Date() },
    })
}

/**
 * After the switch of `unitId` moved for one organisation: invalidate the kit's public-site cache
 * for the unit (when it declares one), then the unit's own `hooks.onUnitToggled`. Best-effort, each
 * step in its own try/catch, a failure logged and swallowed — the change has committed and stands.
 * `units` is injectable so the contract can be tested against fixtures.
 */
export async function runUnitToggledHooks(
  db: Database,
  input: { tenantId: string; unitId: string; enabled: boolean },
  env: AppBindings,
  logger?: Pick<Logger, 'warn'>,
  units: readonly ServerUnit[] = serverUnits
): Promise<void> {
  const unit = units.find(u => u.shared.id === input.unitId)
  if (!unit) return
  const log = { tenantId: input.tenantId, unit: input.unitId, enabled: input.enabled }
  if (unit.publicSites?.cache) {
    try {
      await bumpPublicSiteSwitch(env, input.unitId)
    } catch (err) {
      logger?.warn({ err, ...log }, 'domain switch: public-site cache invalidation failed')
    }
  }
  try {
    await unit.hooks?.onUnitToggled?.(db, input.tenantId, input.enabled, env)
  } catch (err) {
    logger?.warn({ err, ...log }, 'domain switch: onUnitToggled hook failed')
  }
}

/** May this person open `unitId` here? `core` always; any other unit only when in `domains`. */
export function mayOpenUnit(auth: { domains: readonly string[] }, unitId: string): boolean {
  return unitId === CORE_UNIT_ID || auth.domains.includes(unitId)
}
