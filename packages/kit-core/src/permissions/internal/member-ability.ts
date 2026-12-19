/**
 * The grant somebody holds in a tenant RIGHT NOW, for the paths with no auth context: a plugin's
 * public callback acting on a token minted earlier, and an agent run reading its requester at
 * execute time. Built from the same `buildAbility` the auth middleware uses.
 *
 * `null` for no membership, a blocked account or a suspended tenant — the cases the auth middleware
 * answers 401/403 for on a session, which these paths never go through.
 */

import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type {
  Actions,
  AppAbility,
  ShapedSubject,
  Subjects,
} from '@rocketflare/kit-contracts/registry/permissions'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import { and, eq } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import type { KitDatabase } from '../../db/client'
import { listFeatureFlagRows } from '../../features/internal/features'
import { refuseConfinedRole } from '../../http/middleware/auth'
import { seesAllRows } from '../../http/middleware/internal/permissions'
import type { AuthContext } from '../../http/types'
import { listUserDomainGrants } from '../../org/internal/domain-grants'
import {
  listDomainSettings,
  openDomainsFor,
  unitAccessDefaults,
  unitsOff,
} from '../../org/internal/domain-settings'
import { listUserGroups } from '../../org/internal/groups'
import { tenantStatusOf } from '../../org/internal/tenant-status'
import type { HostSlice } from '../../platform/host'
import { tenantUsers, users } from '../../schema'
import type { CoreUnit } from '../../units/units'
import {
  type ActorVia,
  buildAbility,
  type DomainRoles,
  declaredRole,
  type PersonActor,
  personActor,
  resolveDomainRoles,
  resolveFeatures,
  roleContractsOf,
  roleMatrixOf,
} from '../internal'
import type { AccessScope } from './access-sql'

/**
 * One requester's CASL check. A subject that may carry a conditional rule (`AgentRun`, `Document`,
 * `File`) is asked about by INSTANCE (`subject('AgentRun', runSubject(…))`): a name-only check
 * answers "yes" whenever some rule could match.
 */
export type AbilityCheck = (action: Actions, subject: Subjects | ShapedSubject) => boolean

/**
 * Who is behind a tool call, as the caller already knows it: the person's role in the tenant, the
 * admin-level flag (owner, admin, support or a global admin — the same test the request context
 * uses) and their groups with the name of each group's type. Their OWN facts, read-only; a tool
 * uses them to scope (a semantic layer's security context), never to grant.
 */
export interface ToolRequester {
  userId: string
  /** The TENANT role. A unit's own role is `ToolCtx.unitRole`, which a domain grant may raise. */
  role: MembershipRole | null
  /** Admin-level in the TENANT (owner, admin, support or a global admin). */
  isAdmin: boolean
  groups: readonly GroupRef[]
  /** Per-unit roles raised by domain grants; absent or `{}` = the tenant role everywhere. */
  domainRoles?: DomainRoles
  /**
   * The units this person may open (`AuthContext.domains`) — present only when some installed
   * unit is closed to them, restricted to groups or turned off. Absent = every unit is open. Only
   * these units' tools and knowledge sources reach their chat, agent runs and MCP client.
   */
  domains?: readonly string[]
}

export async function memberAbility(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  tenantId: string,
  userId: string
): Promise<AppAbility | null> {
  const grant = await memberGrant(db, cfg, host, tenantId, userId, 'callback')
  // A confined role acts only through its own paths, never through a unit's code acting for it.
  if (grant) refuseConfinedRole(host.units, grant.role, grant.isGlobalAdmin)
  return grant?.ability ?? null
}

async function memberGrant(
  db: KitDatabase,
  cfg: CoreConfig,
  /** The app's units and contracts (`kit`): their grants, deployment features and access modes. */
  host: HostSlice<'features'>,
  tenantId: string,
  userId: string,
  /** Which off-request path asks: the actor's credential. */
  via: ActorVia
): Promise<{
  actor: PersonActor
  ability: AppAbility
  groups: GroupRef[]
  role: MembershipRole
  isGlobalAdmin: boolean
  domainRoles: DomainRoles
  domains: string[]
} | null> {
  // Read together: the membership and the person's grants and groups live, the organisation's
  // status, flags and unit settings through the invocation's memo (a job's consumer has already
  // read the status for this message, a request's session query all three).
  const [[row], tenant, flagRows, grants, settings, groups] = await Promise.all([
    db
      .select({
        role: tenantUsers.role,
        isGlobalAdmin: users.isGlobalAdmin,
        blockedAt: users.blockedAt,
      })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
      .limit(1),
    tenantStatusOf(db, tenantId),
    listFeatureFlagRows(db, tenantId),
    listUserDomainGrants(db, tenantId, userId),
    listDomainSettings(db, tenantId),
    listUserGroups(db, tenantId, userId),
  ])
  if (!row || row.blockedAt || !tenant || tenant.status === 'suspended') return null
  const { units } = host
  const features = await resolveFeatures(cfg, host, flagRows, {
    tenantId,
    userId,
    aheadOfRollout: runsAheadOfRolloutIn(roleContractsOf(roleMatrixOf(units)), row.role),
  })
  const domainRoles = resolveDomainRoles(row.role, grants, roleContractsOf(roleMatrixOf(units)))
  const { domains } = openDomainsFor(units, {
    tenantRole: declaredRole(roleMatrixOf(units), row.role),
    bypass: seesAllRows({
      isGlobalAdmin: row.isGlobalAdmin,
      tenantUser: { role: row.role },
      roles: roleMatrixOf(units),
    }),
    grants,
    settings,
  })
  const actor = personActor(via, {
    userId,
    tenantId,
    role: row.role,
    groupIds: groups.map(g => g.id),
  })
  return {
    actor,
    ability: buildAbility(
      { role: row.role, isGlobalAdmin: row.isGlobalAdmin, features, domainRoles, actor },
      units
    ),
    groups,
    role: row.role,
    isGlobalAdmin: row.isGlobalAdmin,
    domainRoles,
    domains,
  }
}

/**
 * The person a queued job was stamped with, as they are NOW in the job's tenant — the same
 * membership read a run's requester gets (`memberGrant`), so a job never runs on a role its
 * enqueuer has since lost. A global admin (not blocked) holds every tenant, as on a request, with
 * no membership role. With no tenant on the job, an account that still exists and is not blocked.
 * `null`: they no longer have access — the consumer's lost-access policy decides what happens.
 * The tenant is ALWAYS the job's own, never the one the stamp was made in.
 */
export async function currentEnqueuer(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  tenantId: string | null,
  stamp: { userId: string; via: ActorVia }
): Promise<PersonActor | null> {
  if (tenantId) {
    const grant = await memberGrant(db, cfg, host, tenantId, stamp.userId, stamp.via)
    if (grant) return grant.actor
  }
  const [user] = await db
    .select({ isGlobalAdmin: users.isGlobalAdmin, blockedAt: users.blockedAt })
    .from(users)
    .where(eq(users.id, stamp.userId))
    .limit(1)
  if (!user || user.blockedAt) return null
  if (tenantId && !user.isGlobalAdmin) return null
  return personActor(stamp.via, { userId: stamp.userId, tenantId, role: null, groupIds: [] })
}

/** `can` for one requester, or the answer "no" to everything when there is none. */
export async function requesterCan(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  tenantId: string,
  userId: string | null
): Promise<AbilityCheck> {
  const ability = userId ? await memberAbility(db, cfg, host, tenantId, userId) : null
  return (action, subject) => ability?.can(action, subject) ?? false
}

/**
 * Everything an off-request run's tools need about its requester, read at execute time: the read
 * scope (the same as `accessScopeForUser` — the person's groups, no bypass), the CASL check, and
 * the `ToolRequester` (absent with no requester, or when they no longer hold a membership — the
 * same cases `can` answers "no" to everything for). One membership read and one groups read.
 */
export async function runRequester(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  tenantId: string,
  userId: string | null
): Promise<{
  scope: AccessScope
  can: AbilityCheck
  requester?: ToolRequester
  /** The requester as an actor, while they still hold access; absent otherwise. */
  actor?: PersonActor
}> {
  if (!userId) {
    // Nobody's doors to ask: a system run reads every unit's collection except those turned off.
    const off = await unitsOff(db, tenantId)
    const domains = unitAccessDefaults(host.units)
      .map(u => u.id)
      .filter(id => !off.has(id))
    return {
      scope: { tenantId, userId: null, groupIds: [], bypass: false, domains },
      can: () => false,
    }
  }
  const grant = await memberGrant(db, cfg, host, tenantId, userId, 'runRequester')
  // The member's groups came with the grant; with no membership, whatever rows still name them.
  const groups = grant ? grant.groups : await listUserGroups(db, tenantId, userId)
  const scope: AccessScope = {
    tenantId,
    userId,
    groupIds: groups.map(g => g.id),
    bypass: false,
    // The units they may open now; no membership opens none, so `core` only.
    domains: grant?.domains ?? [],
  }
  if (!grant) return { scope, can: () => false }
  // A confined role never has a run or a tool loop act for it: 403 `role_confined`.
  refuseConfinedRole(host.units, grant.role, grant.isGlobalAdmin)
  const role = grant.role
  return {
    scope,
    can: (action, subject) => grant.ability.can(action, subject),
    actor: grant.actor,
    requester: {
      userId,
      role,
      isAdmin: seesAllRows({
        isGlobalAdmin: grant.isGlobalAdmin,
        tenantUser: { role },
        ability: grant.ability,
      }),
      groups,
      ...withDomainRoles(grant.domainRoles),
      ...withDomains(host.units, grant.domains),
    },
  }
}

/** The `ToolRequester` of a request that already holds its auth context (chat, the MCP server). */
export function authRequester(auth: AuthContext, units: readonly CoreUnit[]): ToolRequester {
  refuseConfinedRole(units, auth.tenantUser?.role ?? null, auth.isGlobalAdmin)
  return {
    userId: auth.user.id,
    role: auth.tenantUser?.role ?? null,
    isAdmin: seesAllRows(auth),
    groups: auth.groups,
    ...withDomainRoles(auth.domainRoles),
    ...withDomains(units, auth.domains),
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
function withDomains(
  units: readonly CoreUnit[],
  domains: readonly string[] | undefined
): { domains?: readonly string[] } {
  // Undefined only from a hand-built auth context (a test's): read as every unit open.
  if (!domains) return {}
  const all = unitAccessDefaults(units).every(unit => domains.includes(unit.id))
  return all ? {} : { domains }
}
