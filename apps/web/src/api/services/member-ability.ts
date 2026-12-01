/**
 * The grant somebody holds in a tenant RIGHT NOW, for the paths with no auth context: a plugin's
 * public callback acting on a token minted earlier, and an agent run reading its requester at
 * execute time. Built from the same `buildAbility` the auth middleware uses.
 *
 * `null` for no membership, a blocked account or a suspended tenant — the cases the auth middleware
 * answers 401/403 for on a session, which these paths never go through.
 */
import type { Actions, AppAbility, Subjects } from '@rocketflare/shared/permissions'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import { and, eq } from 'drizzle-orm'
import type { AppConfig } from '../../config'
import type { Database } from '../../db/client'
import { tenants, tenantUsers, users } from '../../db/schema'
import {
  buildAbility,
  type DomainRoles,
  resolveDomainRoles,
  resolveFeatures,
} from '../../permissions'
import { isAdminLevel } from '../middleware/permissions'
import type { AuthContext } from '../types'
import type { AccessScope } from './access-sql'
import type { ToolRequester } from './agents/tools/search-knowledge'
import { listUserDomainGrants } from './domain-grants'
import {
  installedUnits,
  listDomainSettings,
  openDomainsFor,
  unitAccessDefaults,
  unitsOff,
} from './domain-settings'
import { listFeatureFlagRows } from './features'
import { listUserGroups } from './groups'

export type AbilityCheck = (action: Actions, subject: Subjects) => boolean

export async function memberAbility(
  db: Database,
  cfg: AppConfig,
  tenantId: string,
  userId: string
): Promise<AppAbility | null> {
  return (await memberGrant(db, cfg, tenantId, userId))?.ability ?? null
}

async function memberGrant(
  db: Database,
  cfg: AppConfig,
  tenantId: string,
  userId: string
): Promise<{
  ability: AppAbility
  role: MembershipRole
  isGlobalAdmin: boolean
  domainRoles: DomainRoles
  domains: string[]
} | null> {
  const [row] = await db
    .select({
      role: tenantUsers.role,
      isGlobalAdmin: users.isGlobalAdmin,
      blockedAt: users.blockedAt,
      status: tenants.status,
    })
    .from(tenantUsers)
    .innerJoin(users, eq(users.id, tenantUsers.userId))
    .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
    .limit(1)
  if (!row || row.blockedAt || row.status === 'suspended') return null
  const [flagRows, grants, settings] = await Promise.all([
    listFeatureFlagRows(db, tenantId),
    listUserDomainGrants(db, tenantId, userId),
    listDomainSettings(db, tenantId),
  ])
  // No unit list reaches these paths yet (a plugin context, an agent run's step): the installed
  // plugins and domains, read at call time (`installedUnits`).
  const units = installedUnits()
  const features = await resolveFeatures(cfg, units, flagRows, { tenantId, userId })
  const domainRoles = resolveDomainRoles(row.role, grants)
  const { domains } = openDomainsFor(units, {
    tenantRole: row.role,
    bypass: isAdminLevel({ isGlobalAdmin: row.isGlobalAdmin, tenantUser: { role: row.role } }),
    grants,
    settings,
  })
  return {
    ability: buildAbility(
      { role: row.role, isGlobalAdmin: row.isGlobalAdmin, features, domainRoles },
      units
    ),
    role: row.role,
    isGlobalAdmin: row.isGlobalAdmin,
    domainRoles,
    domains,
  }
}

/** `can` for one requester, or the answer "no" to everything when there is none. */
export async function requesterCan(
  db: Database,
  cfg: AppConfig,
  tenantId: string,
  userId: string | null
): Promise<AbilityCheck> {
  const ability = userId ? await memberAbility(db, cfg, tenantId, userId) : null
  return (action, subject) => ability?.can(action, subject) ?? false
}

/**
 * Everything an off-request run's tools need about its requester, read at execute time: the read
 * scope (the same as `accessScopeForUser` — the person's groups, no bypass), the CASL check, and
 * the `ToolRequester` (absent with no requester, or when they no longer hold a membership — the
 * same cases `can` answers "no" to everything for). One membership read and one groups read.
 */
export async function runRequester(
  db: Database,
  cfg: AppConfig,
  tenantId: string,
  userId: string | null
): Promise<{ scope: AccessScope; can: AbilityCheck; requester?: ToolRequester }> {
  if (!userId) {
    // Nobody's doors to ask: a system run reads every unit's collection except those turned off.
    const off = await unitsOff(db, tenantId)
    const domains = unitAccessDefaults(installedUnits())
      .map(u => u.id)
      .filter(id => !off.has(id))
    return {
      scope: { tenantId, userId: null, groupIds: [], bypass: false, domains },
      can: () => false,
    }
  }
  const [grant, groups] = await Promise.all([
    memberGrant(db, cfg, tenantId, userId),
    listUserGroups(db, tenantId, userId),
  ])
  const scope: AccessScope = {
    tenantId,
    userId,
    groupIds: groups.map(g => g.id),
    bypass: false,
    // The units they may open now; no membership opens none, so `core` only.
    domains: grant?.domains ?? [],
  }
  if (!grant) return { scope, can: () => false }
  const role = grant.role
  return {
    scope,
    can: (action, subject) => grant.ability.can(action, subject),
    requester: {
      userId,
      role,
      isAdmin: isAdminLevel({ isGlobalAdmin: grant.isGlobalAdmin, tenantUser: { role } }),
      groups,
      ...withDomainRoles(grant.domainRoles),
      ...withDomains(grant.domains),
    },
  }
}

/** The `ToolRequester` of a request that already holds its auth context (chat, the MCP server). */
export function authRequester(auth: AuthContext): ToolRequester {
  return {
    userId: auth.user.id,
    role: auth.tenantUser?.role ?? null,
    isAdmin: isAdminLevel(auth),
    groups: auth.groups,
    ...withDomainRoles(auth.domainRoles),
    ...withDomains(auth.domains),
  }
}

/** Only when a grant raised something: with none, the requester is exactly what it was before. */
function withDomainRoles(domainRoles: DomainRoles): { domainRoles?: DomainRoles } {
  return Object.keys(domainRoles).length > 0 ? { domainRoles } : {}
}

/**
 * Only when some installed unit is closed to this person (restricted or turned off): with every
 * unit open the requester is exactly what it was before, and an absent list means "all open".
 */
function withDomains(domains: readonly string[] | undefined): { domains?: readonly string[] } {
  // Undefined only from a hand-built auth context (a test's): read as every unit open.
  if (!domains) return {}
  const all = unitAccessDefaults(installedUnits()).every(unit => domains.includes(unit.id))
  return all ? {} : { domains }
}
