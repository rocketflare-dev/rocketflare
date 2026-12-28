/**
 * DB-backed cookie sessions: the cookie holds a random token, the row holds its SHA-256.
 * `resolveSession` is the ONE query behind every cookie-authenticated request — session + user +
 * best membership + tenant + the membership's groups and their domain grants + the tenant's domain
 * settings + pending access
 * request through LATERAL joins, so the auth middleware costs one round trip however far the Worker is from Postgres.
 * Sliding 30-day expiry, never past the session's own `max_expires_at` when it has one (an OIDC
 * sign-in under `OIDC_MANAGED_TENANCY`): `touchSession` extends at most hourly (SQL-throttled) and
 * is called through `waitUntil`, never awaited on the response path.
 */

import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import type { MembershipRole, TenantStatus } from '@rocketflare/kit-contracts/org/tenants'
import type { FeatureFlagEvaluation } from '@rocketflare/kit-contracts/registry/features'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { hashToken } from '../../../crypto/internal/hash'
import { randomToken } from '../../../crypto/internal/ids'
import { type KitDatabase, rows } from '../../../db/client'
import type { HeldDomainGrant, StoredDomainSetting } from '../../../permissions/internal/domains'
import { tenants, tenantUsers, type User, userSessions, users } from '../../../schema'
import { SESSION_TTL_MS } from '../cookies'

export interface CreateSessionInput {
  userId: string
  selectedTenantId?: string | null
  ip?: string | null
  userAgent?: string | null
  /** How long after sign-in the session ends however active it is (stored as `max_expires_at`). */
  maxAgeMs?: number
  /** A time it may not outlive either: the bound of the session it was handed on from. */
  endsBy?: Date | null
  /** When the person signed in, for a session handed on from another (`created_at`); else now. */
  signedInAt?: Date
  /** The plugin sign-in it came from (`user_sessions.sso_plugin_id`). */
  sso?: SessionSso | null
}

/** The plugin, and its connection when it named one, whose single sign-on made a session. */
export interface SessionSso {
  pluginId: string
  connectionId?: string
}

export interface CreatedSession {
  /** The cookie value. Never stored. */
  token: string
  id: string
  expiresAt: Date
}

export async function createSession(
  db: KitDatabase,
  input: CreateSessionInput
): Promise<CreatedSession> {
  const token = randomToken(32)
  const now = Date.now()
  const bounds = [
    ...(input.maxAgeMs === undefined ? [] : [now + input.maxAgeMs]),
    ...(input.endsBy ? [input.endsBy.getTime()] : []),
  ]
  const maxExpiresAt = bounds.length > 0 ? new Date(Math.min(...bounds)) : null
  const expiresAt = new Date(Math.min(now + SESSION_TTL_MS, maxExpiresAt?.getTime() ?? Infinity))
  const [row] = await db
    .insert(userSessions)
    .values({
      userId: input.userId,
      tokenHash: await hashToken(token),
      selectedTenantId: input.selectedTenantId ?? null,
      expiresAt,
      maxExpiresAt,
      createdAt: input.signedInAt,
      ssoPluginId: input.sso?.pluginId ?? null,
      ssoConnectionId: input.sso?.connectionId ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent?.slice(0, 512) ?? null,
    })
    .returning({ id: userSessions.id })
  if (!row) throw new Error('createSession: insert returned no row')
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, input.userId))
  return { token, id: row.id, expiresAt }
}

export interface ResolvedMembership {
  tenantId: string
  role: MembershipRole
  tenant: { id: string; name: string; slug: string; status: TenantStatus }
  /** When the organisation was last used (`touchTenantAccess`), so a fresh one is not touched. */
  tenantLastAccessedAt: Date | null
  /** The groups this membership belongs to, in the ACTIVE tenant only. */
  groups: GroupRef[]
  /**
   * The domain grants those groups hold (`domain_grants`), read in the same round trip — the raw
   * rows; `resolveDomainRoles` folds them into per-unit roles. Empty when the tenant has none.
   */
  domainGrants: HeldDomainGrant[]
  /** The organisation's `domain_settings` rows — who may open each unit, and the kill switch. */
  domainSettings: StoredDomainSetting[]
}

export interface ResolvedSession {
  session: { id: string; expiresAt: Date; lastSeenAt: Date; selectedTenantId: string | null }
  user: User
  /** The selected tenant while the membership is valid, else the oldest membership, else null. */
  membership: ResolvedMembership | null
  /** Latest access request for the user's email, if any. */
  accessRequestStatus: 'pending' | 'approved' | 'rejected' | null
  /**
   * Feature-flag rollout state for the resolved tenant, read in the same round trip. It is
   * the raw stored state, not the answer: `resolveFeatures` evaluates it, because a percentage
   * rollout is a hash the `config` test project has to be able to exercise without a database.
   */
  flagRows: FeatureFlagEvaluation[]
}

interface SessionRow {
  session_id: string
  expires_at: Date | string
  last_seen_at: Date | string
  selected_tenant_id: string | null
  user_id: string
  email: string
  name: string
  avatar_url: string | null
  is_global_admin: boolean
  global_admin_source: User['globalAdminSource']
  email_verified_at: Date | string | null
  last_login_at: Date | string | null
  blocked_at: Date | string | null
  blocked_source: User['blockedSource']
  external_only: boolean
  user_created_at: Date | string
  user_updated_at: Date | string
  membership_tenant_id: string | null
  membership_role: MembershipRole | null
  tenant_name: string | null
  tenant_slug: string | null
  tenant_status: TenantStatus | null
  tenant_last_accessed_at: Date | string | null
  groups: GroupRef[] | string | null
  domain_grants: HeldDomainGrant[] | string | null
  domain_settings: StoredDomainSetting[] | string | null
  flag_rows: FeatureFlagEvaluation[] | string | null
  access_request_status: 'pending' | 'approved' | 'rejected' | null
}

/** Both drivers hand jsonb back parsed; a driver that hands back text must not crash auth. */
function parseJsonArray<T>(value: T[] | string | null): T[] {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

const asDate = (v: Date | string): Date => (v instanceof Date ? v : new Date(v))
const asDateOrNull = (v: Date | string | null): Date | null => (v === null ? null : asDate(v))

/** One round trip: session → user → best membership → tenant → latest access request. */
export async function resolveSession(
  db: KitDatabase,
  token: string
): Promise<ResolvedSession | null> {
  const tokenHash = await hashToken(token)
  const result = await db.execute(sql`
    SELECT
      us.id                    AS session_id,
      us.expires_at,
      us.last_seen_at,
      us.selected_tenant_id,
      u.id                     AS user_id,
      u.email, u.name, u.avatar_url, u.is_global_admin, u.global_admin_source,
      u.email_verified_at, u.last_login_at, u.blocked_at, u.blocked_source, u.external_only,
      u.created_at             AS user_created_at,
      u.updated_at             AS user_updated_at,
      m.tenant_id              AS membership_tenant_id,
      m.role                   AS membership_role,
      t.name                   AS tenant_name,
      t.slug                   AS tenant_slug,
      t.status                 AS tenant_status,
      t.last_accessed_at       AS tenant_last_accessed_at,
      g.groups                 AS groups,
      dg.domain_grants         AS domain_grants,
      ds.domain_settings       AS domain_settings,
      ff.flag_rows             AS flag_rows,
      ar.status                AS access_request_status
    FROM user_sessions us
    INNER JOIN users u ON u.id = us.user_id
    LEFT JOIN LATERAL (
      SELECT tu.tenant_id, tu.role
      FROM tenant_users tu
      WHERE tu.user_id = u.id
      ORDER BY (tu.tenant_id = us.selected_tenant_id) DESC NULLS LAST, tu.joined_at ASC
      LIMIT 1
    ) m ON true
    LEFT JOIN tenants t ON t.id = m.tenant_id
    LEFT JOIN LATERAL (
      SELECT coalesce(
               jsonb_agg(jsonb_build_object('id', gr.id, 'name', gr.name, 'typeName', gt.name)
                         ORDER BY gt.name, gr.name),
               '[]'::jsonb
             ) AS groups
      FROM group_members gm
      INNER JOIN groups gr ON gr.id = gm.group_id
      INNER JOIN group_types gt ON gt.id = gr.group_type_id
      WHERE gm.tenant_id = m.tenant_id AND gm.user_id = u.id
    ) g ON true
    LEFT JOIN LATERAL (
      -- Domain grants held through those groups: raw rows, folded into per-unit roles in
      -- TypeScript (resolveDomainRoles). An organisation with none pays an empty index probe.
      SELECT coalesce(
               jsonb_agg(jsonb_build_object('domain', d.domain, 'role', d.role)
                         ORDER BY d.domain, d.role),
               '[]'::jsonb
             ) AS domain_grants
      FROM domain_grants d
      INNER JOIN group_members dgm
        ON dgm.group_id = d.group_id AND dgm.tenant_id = d.tenant_id
      WHERE d.tenant_id = m.tenant_id AND dgm.user_id = u.id
    ) dg ON true
    LEFT JOIN LATERAL (
      -- Who may open each unit and whether it is on (Settings → Domains): raw rows, folded into
      -- auth.domains in TypeScript (resolveOpenDomains). None, for an organisation that never set one.
      SELECT coalesce(
               jsonb_agg(jsonb_build_object('domain', s.domain, 'access', s.access,
                                            'enabled', s.enabled) ORDER BY s.domain),
               '[]'::jsonb
             ) AS domain_settings
      FROM domain_settings s
      WHERE s.tenant_id = m.tenant_id
    ) ds ON true
    LEFT JOIN LATERAL (
      -- Feature flags. Joined here rather than fetched separately so the auth path stays ONE
      -- round trip, exactly as the groups lateral above does. It returns the stored STATE, not the
      -- answer: the percentage rollout is evaluated in TypeScript so one frozen hash serves the
      -- server, the admin preview and the config test project, which has no database.
      SELECT coalesce(
               jsonb_agg(jsonb_build_object(
                 'key', f.key,
                 'state', f.state,
                 'rolloutPercent', f.rollout_percent,
                 'rolloutUnit', f.rollout_unit,
                 'override', o.enabled,
                 'overrideSource', o.source
               ) ORDER BY f.key),
               '[]'::jsonb
             ) AS flag_rows
      FROM feature_flags f
      LEFT JOIN tenant_feature_overrides o
        ON o.flag_key = f.key AND o.tenant_id = m.tenant_id
    ) ff ON true
    LEFT JOIN LATERAL (
      SELECT a.status
      FROM access_requests a
      -- Lower-cased when written, so the plain column: lower(a.email) reads the whole table, on
      -- every request with a cookie.
      WHERE a.email = lower(u.email)
      ORDER BY a.created_at DESC
      LIMIT 1
    ) ar ON true
    WHERE us.token_hash = ${tokenHash}
    LIMIT 1
  `)
  const row = rows<SessionRow>(result)[0]
  if (!row) return null

  const user: User = {
    id: row.user_id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    isGlobalAdmin: row.is_global_admin,
    globalAdminSource: row.global_admin_source,
    emailVerifiedAt: asDateOrNull(row.email_verified_at),
    lastLoginAt: asDateOrNull(row.last_login_at),
    blockedAt: asDateOrNull(row.blocked_at),
    blockedSource: row.blocked_source,
    externalOnly: row.external_only,
    createdAt: asDate(row.user_created_at),
    updatedAt: asDate(row.user_updated_at),
  }
  const membership: ResolvedMembership | null =
    row.membership_tenant_id && row.membership_role && row.tenant_name && row.tenant_slug
      ? {
          tenantId: row.membership_tenant_id,
          role: row.membership_role,
          tenant: {
            id: row.membership_tenant_id,
            name: row.tenant_name,
            slug: row.tenant_slug,
            status: row.tenant_status ?? 'active',
          },
          tenantLastAccessedAt: asDateOrNull(row.tenant_last_accessed_at),
          groups: parseJsonArray(row.groups),
          domainGrants: parseJsonArray(row.domain_grants),
          domainSettings: parseJsonArray(row.domain_settings),
        }
      : null
  return {
    session: {
      id: row.session_id,
      expiresAt: asDate(row.expires_at),
      lastSeenAt: asDate(row.last_seen_at),
      selectedTenantId: row.selected_tenant_id,
    },
    user,
    membership,
    flagRows: parseJsonArray(row.flag_rows),
    accessRequestStatus: row.access_request_status,
  }
}

/** How often a session or an organisation records its use: at most once an hour. */
export const TOUCH_INTERVAL_MS = 60 * 60 * 1000

/**
 * Whether a use last recorded at `last` is due to be recorded again. The auth middleware asks it
 * before it sends `touchSession` / `touchTenantAccess`, so a request inside the hour sends no
 * statement at all; the SQL keeps its own throttle as the backstop (another isolate's clock, a
 * race between two requests).
 */
export function touchDue(last: Date | null, now: number = Date.now()): boolean {
  return last === null || now - last.getTime() >= TOUCH_INTERVAL_MS
}

/**
 * Slide the expiry by `SESSION_TTL_MS`, capped at `max_expires_at`; the SQL predicate makes it a
 * no-op unless the last touch is > 1 hour old.
 */
export async function touchSession(db: KitDatabase, sessionId: string): Promise<void> {
  const slideTo = new Date(Date.now() + SESSION_TTL_MS)
  await db
    .update(userSessions)
    .set({
      lastSeenAt: new Date(),
      expiresAt: sql`least(${slideTo.toISOString()}::timestamptz, coalesce(${userSessions.maxExpiresAt}, 'infinity'::timestamptz))`,
    })
    .where(
      and(
        eq(userSessions.id, sessionId),
        lt(userSessions.lastSeenAt, sql`now() - interval '1 hour'`)
      )
    )
}

/** Throttled `tenants.last_accessed_at` (once an hour) — drives idle-tenant housekeeping. */
export async function touchTenantAccess(db: KitDatabase, tenantId: string): Promise<void> {
  await db
    .update(tenants)
    .set({ lastAccessedAt: new Date() })
    .where(
      and(
        eq(tenants.id, tenantId),
        or(
          isNull(tenants.lastAccessedAt),
          lt(tenants.lastAccessedAt, sql`now() - interval '1 hour'`)
        )
      )
    )
}

export async function updateSelectedTenant(
  db: KitDatabase,
  sessionId: string,
  tenantId: string | null
): Promise<void> {
  await db
    .update(userSessions)
    .set({ selectedTenantId: tenantId })
    .where(eq(userSessions.id, sessionId))
}

/** Every tenant the user belongs to — the hubs that can hold one of their sockets. */
export async function userTenantIds(db: KitDatabase, userId: string): Promise<string[]> {
  const rows = await db
    .select({ tenantId: tenantUsers.tenantId })
    .from(tenantUsers)
    .where(eq(tenantUsers.userId, userId))
  return rows.map(r => r.tenantId)
}

export async function deleteSession(db: KitDatabase, sessionId: string): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.id, sessionId))
}

/**
 * Sign-out: delete the session a cookie's token names, whatever state its person or organisation
 * is in (blocked, suspended, expired) — what was deleted, or null when no row matched.
 */
export async function deleteSessionByToken(
  db: KitDatabase,
  token: string
): Promise<{ id: string; userId: string } | null> {
  const [row] = await db
    .delete(userSessions)
    .where(eq(userSessions.tokenHash, await hashToken(token)))
    .returning({ id: userSessions.id, userId: userSessions.userId })
  return row ?? null
}

/** Signing out everywhere, or a block: every session of one user. */
export async function deleteUserSessions(db: KitDatabase, userId: string): Promise<number> {
  const rows = await db
    .delete(userSessions)
    .where(eq(userSessions.userId, userId))
    .returning({ id: userSessions.id })
  return rows.length
}

/**
 * Deprovisioning from ONE tenant: every session of one user that is pinned to (selects) that
 * tenant, those on its public site hosts included. Sessions selected to another tenant, or to none,
 * are left alone — `resolveSession` re-resolves membership on every request, so they never act in a
 * tenant the person has left.
 */
export async function deleteUserSessionsInTenant(
  db: KitDatabase,
  userId: string,
  tenantId: string
): Promise<number> {
  const ended = await db
    .delete(userSessions)
    .where(and(eq(userSessions.userId, userId), eq(userSessions.selectedTenantId, tenantId)))
    .returning({ id: userSessions.id })
  return ended.length
}
