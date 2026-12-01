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
 * Every query names the tenant. The units come from the caller — on a request `unitsOf(c)`, the
 * app's `kit.units` — and only the governed ones (`isGovernedUnit`) are listed, opened, switched
 * or defaulted here: the kit's own units are nobody's to restrict or turn off.
 */
import type {
  DomainSettings,
  RowVisibility,
  UpdateDomainSettingsRequest,
} from '@rocketflare/shared/domain-grants'
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { domainSettings } from '../../db/schema/pkg/core'
import {
  accessModeOf,
  type HeldDomainGrant,
  type OpenDomains,
  resolveOpenDomains,
  type StoredDomainSetting,
  type UnitAccessDefault,
} from '../../permissions/domains'
import { serverUnits } from '../../units/server'
import type { AppBindings } from '../types'
import { type CoreUnit, isGovernedUnit } from '../units'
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

/**
 * Every governed unit of `units` with the access mode its code declares, in unit order. The kit's
 * own units are left out: nothing restricts or turns one off.
 */
export function unitAccessDefaults(units: readonly CoreUnit[]): UnitAccessDefault[] {
  return units
    .filter(isGovernedUnit)
    .map(unit => ({ id: unit.id, ...(unit.access && { access: unit.access }) }))
}

/**
 * The installed plugins and domains, for the few paths that do not yet hold the app's unit list:
 * an agent run's requester and step, a plugin context's `memberCan` and `features`, a kit job's
 * feature check, a run's placement. Each still reads the plugin and domain barrels here, at call
 * time, until its context carries `kit.units`. Holds no kit unit, which none of those reads
 * needs: a kit unit declares no grants, access mode or deployment features. Never call it where a
 * request, an entry point or a caller hands the list in.
 */
export function installedUnits(): readonly CoreUnit[] {
  return serverUnits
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
export function openDomainsFor(
  units: readonly CoreUnit[],
  input: {
    tenantRole: MembershipRole | null
    bypass: boolean
    grants: readonly HeldDomainGrant[]
    settings: readonly StoredDomainSetting[]
  }
): OpenDomains {
  return resolveOpenDomains({ units: unitAccessDefaults(units), ...input })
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
  const unit = unitAccessDefaults(installedUnits()).find(u => u.id === unitId) ?? { id: unitId }
  const mode = accessModeOf(unit, row ? { domain: unitId, ...row } : undefined)
  return { enabled: row?.enabled !== false, visibility: mode }
}

/** Each governed unit's mode and switch in this organisation, in unit order, for the admin screen. */
export async function unitSettingsView(
  db: Database,
  tenantId: string,
  units: readonly CoreUnit[]
): Promise<DomainSettings[]> {
  const stored = new Map((await listDomainSettings(db, tenantId)).map(s => [s.domain, s]))
  return unitAccessDefaults(units).map(unit => {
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

/** A unit as the toggle reads it: a plugin's public sites, when it serves any, are cached. */
export type ToggledUnit = CoreUnit & { readonly publicSites?: { readonly cache?: unknown } }

/**
 * After the switch of `unitId` moved for one organisation: invalidate the kit's public-site cache
 * for the unit (when it declares one), then the unit's own `hooks.onUnitToggled`. Best-effort, each
 * step in its own try/catch, a failure logged and swallowed — the change has committed and stands.
 * `units` is the request's (`unitsOf(c)`); only a governed unit is ever switched.
 */
export async function runUnitToggledHooks(
  db: Database,
  input: { tenantId: string; unitId: string; enabled: boolean },
  units: readonly ToggledUnit[],
  env: AppBindings,
  logger?: Pick<Logger, 'warn'>
): Promise<void> {
  const unit = units.find(u => isGovernedUnit(u) && u.id === input.unitId)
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
