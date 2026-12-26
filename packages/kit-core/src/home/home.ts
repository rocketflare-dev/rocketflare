/**
 * `GET /api/home/summary`: every part of the signed-in Home in one request. Each part answers
 * `null` when the reader may not see it, and each mirrors the rule of the endpoint that owns the
 * same data — members through `read TenantMember`, invitations through `read Invitation`, the
 * activity log admin-level only (as `GET /api/activity`), spend admin-level and only against a
 * configured daily budget.
 *
 * The chat, agents, knowledge and spend parts are the kit packages' own, carried on their units as
 * `homeSections` (kit-ai's chat, knowledge and base units, kit-agents' unit) and read from the
 * unit list the route hands in; a part no unit answers is `null`, as chat's and knowledge's are in
 * an app that leaves those units out. Team and activity are kit-core's, below.
 */
import type { HomeSummary, HomeTeam } from '@rocketflare/kit-contracts/home'
import type { MembershipRole, TenantRole } from '@rocketflare/kit-contracts/org/tenants'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { AppConfig } from '../config/registry'
import type { Database } from '../db/client'
import { newestFirst } from '../db/internal/order'
import { holdsIn, rolesOf } from '../http/middleware/internal/permissions'
import type { AuthContext } from '../http/types'
import { namedTo, personIn, withoutExternal } from '../org/external-members'
import { listInvitations } from '../org/invitations'
import { roleProperties, rolesWith } from '../permissions/roles'
import type { Platform } from '../platform/types'
import { activityEvents, tenantUsers, users } from '../schema'
import type { CoreUnit } from '../units/units'

type TenantAuth = AuthContext & { tenantId: string }

export interface HomeContext {
  db: Database
  cfg: AppConfig
  platform: Pick<Platform, 'ai'>
  auth: TenantAuth
  now?: Date
  /** The app's units, for a section that words something by a unit's declaration (`homeSummary` sets it). */
  units?: readonly CoreUnit[]
}

/** The parts of Home a unit answers; the rest are kit-core's own. */
export type HomeUnitSection = keyof Pick<
  HomeSummary,
  'chat' | 'agents' | 'knowledge' | 'spend' | 'integrations' | 'connections'
>

/** A unit's Home parts: each loads its part for the reader, or `null` when they may not see it. */
export type HomeSections = {
  readonly [K in HomeUnitSection]?: (ctx: HomeContext) => Promise<HomeSummary[K]>
}

/**
 * Each unit part's loader, from the first unit in `units` that declares it (the kit's units come
 * first, so an app unit cannot replace a kit part).
 */
export function homeSectionsOf(units: readonly CoreUnit[]): HomeSections {
  const out: { -readonly [K in keyof HomeSections]: HomeSections[K] } = {}
  for (const unit of units) {
    for (const [part, load] of Object.entries(unit.homeSections ?? {})) {
      if (load && !Object.hasOwn(out, part)) Object.assign(out, { [part]: load })
    }
  }
  return out
}

/** How many faces the team part carries. */
export const HOME_TEAM_FACES = 6
/** How many activity items Home shows. */
export const HOME_ACTIVITY_ITEMS = 8

/** Home for one reader: the units' parts (from `units`, the app's `kit.units`) and kit-core's. */
export async function homeSummary(
  ctx: HomeContext,
  units: readonly CoreUnit[]
): Promise<HomeSummary> {
  const sections = homeSectionsOf(units)
  const [chat, agents, knowledge, integrations, connections, team, spend, activity] =
    await Promise.all([
      sections.chat?.(ctx) ?? null,
      sections.agents?.(ctx) ?? null,
      sections.knowledge?.(ctx) ?? null,
      sections.integrations?.({ ...ctx, units }) ?? null,
      sections.connections?.({ ...ctx, units }) ?? null,
      homeTeam(ctx),
      sections.spend?.(ctx) ?? null,
      homeActivity(ctx),
    ])
  return { chat, agents, knowledge, integrations, connections, team, spend, activity }
}

async function homeTeam({ db, auth }: HomeContext): Promise<HomeTeam | null> {
  if (!auth.ability.can('read', 'TenantMember')) return null
  const inTenant = eq(tenantUsers.tenantId, auth.tenantId)
  // The team is the roles the matrix counts as members; a platform role is counted apart.
  const matrix = rolesOf(auth)
  const counted = rolesWith(matrix, 'countsAsMember') as MembershipRole[]
  const [faces, byRole, invitations] = await Promise.all([
    db
      .select({
        userId: tenantUsers.userId,
        name: users.name,
        avatarUrl: users.avatarUrl,
        role: tenantUsers.role,
      })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(and(inTenant, inArray(tenantUsers.role, counted)))
      .orderBy(asc(tenantUsers.joinedAt))
      .limit(HOME_TEAM_FACES),
    db
      .select({ role: tenantUsers.role, n: sql<number>`count(*)::int` })
      .from(tenantUsers)
      .where(inTenant)
      .groupBy(tenantUsers.role),
    auth.ability.can('read', 'Invitation')
      ? listInvitations(db, auth.tenantId, { page: 1, pageSize: 3 })
      : null,
  ])
  // A count per counted role, every one present (0 when nobody holds it): the kit's three always,
  // and each role the app added that counts as a member.
  const roles: HomeTeam['roles'] = { owner: 0, admin: 0, member: 0 }
  for (const role of counted) roles[role] = 0
  let support = 0
  for (const row of byRole) {
    // A visiting support person is not one of the team — but People lists them, so they are
    // counted apart and the card says so.
    if (counted.includes(row.role)) roles[row.role] = Number(row.n)
    else if (roleProperties(matrix, row.role).platform) support += Number(row.n)
  }
  return {
    members: faces.map(f => ({ ...f, role: f.role as TenantRole })),
    total: counted.reduce((sum, role) => sum + (roles[role] ?? 0), 0),
    roles,
    support,
    invitations: invitations
      ? {
          total: invitations.total,
          recent: invitations.items.map(i => ({
            id: i.id,
            email: i.email,
            createdAt: i.createdAt,
          })),
        }
      : null,
  }
}

async function homeActivity({ db, auth }: HomeContext): Promise<HomeSummary['activity']> {
  if (!holdsIn(auth, undefined, 'read', 'ActivityEvent')) return null
  const matrix = rolesOf(auth)
  const rows = await db
    .select({
      event: activityEvents,
      actorName: users.name,
      actorEmail: users.email,
      memberRole: tenantUsers.role,
    })
    .from(activityEvents)
    .leftJoin(users, eq(users.id, activityEvents.userId))
    .leftJoin(
      tenantUsers,
      and(eq(tenantUsers.tenantId, activityEvents.tenantId), eq(tenantUsers.userId, users.id))
    )
    .where(eq(activityEvents.tenantId, auth.tenantId))
    .orderBy(newestFirst(activityEvents.createdAt))
    .limit(HOME_ACTIVITY_ITEMS)
  // Named only when the actor is one of the team: a global admin or support acting from outside
  // (or someone since removed) reads as the thing that happened, not as an unfamiliar name.
  // `actorKind` / `actorUnit` / `actorVia`: who the row was written as (a person by a credential,
  // or a unit's system work), whether or not the person is named.
  const named = await namedTo(
    db,
    auth.tenantId,
    auth,
    rows.map(r => personIn(r.event))
  )
  return rows.map(({ event, ...r }) => ({
    ...withoutExternal(auth, event, named({ userId: personIn(event), isGlobalAdmin: false })),
    actor:
      r.actorName && r.actorEmail && roleProperties(matrix, r.memberRole).countsAsMember
        ? { name: r.actorName, email: r.actorEmail }
        : null,
  }))
}
