/**
 * An external person's session on ONE public site host: a `user_sessions` row with a `site_host`,
 * for the organisation in `selected_tenant_id`.
 *
 * It and the app's own session can never be used as each other. What is stored is `site:<hash>`,
 * which is no hash of anything, so `resolveSession` (the Worker version still running while a deploy
 * rolls out included) finds no row whatever cookie is sent; and this lookup names the host, which no
 * app session has.
 *
 * The row proves nothing by itself. `resolveSiteSession` asks again on every request whether the
 * person is still a member of the host's organisation, with no other to fall back to, and hands its
 * caller the role and the units turned off to judge.
 */
import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { hashToken } from '../../../crypto/internal/hash'
import { randomToken } from '../../../crypto/internal/ids'
import { asDatabaseOwner, type KitDatabase, ownerDatabase, rows } from '../../../db/client'
import type { PublicSiteBinding } from '../../../http/internal/public-site-hosts'
import { type MembershipRole, tenantUsers } from '../../../org/internal/tables/tenant-users'
import { userSessions } from '../../tables/user-sessions'
import { users } from '../../tables/users'
import { SESSION_TTL_MS } from '../cookies'
import type { CreatedSession } from './sessions'

const siteSessionHash = async (token: string) => `site:${await hashToken(token)}`

export interface CreateSiteSessionInput {
  userId: string
  tenantId: string
  /** The bound host, as the deployment's config names it. */
  host: string
  ip: string | null
  userAgent: string | null
}

/**
 * Mint one, or null when the person is no longer a member. Whoever proved the person (a link today,
 * an identity provider later) did so before this, in a transaction that has ended: the membership is
 * locked while the row is written, so a removal in between leaves no session behind.
 */
export async function createSiteSession(
  db: KitDatabase,
  input: CreateSiteSessionInput
): Promise<CreatedSession | null> {
  const token = randomToken(32)
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
  const tokenHash = await siteSessionHash(token)
  return ownerDatabase(db).transaction(async tx => {
    const [member] = await tx
      .select({ role: tenantUsers.role })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, input.tenantId), eq(tenantUsers.userId, input.userId)))
      .for('share')
    if (!member) return null
    const [row] = await tx
      .insert(userSessions)
      .values({
        userId: input.userId,
        tokenHash,
        selectedTenantId: input.tenantId,
        siteHost: input.host,
        expiresAt,
        ip: input.ip,
        userAgent: input.userAgent?.slice(0, 512) ?? null,
      })
      .returning({ id: userSessions.id })
    if (!row) throw new Error('createSiteSession: insert returned no row')
    await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, input.userId))
    return { token, id: row.id, expiresAt }
  })
}

/** Who holds a session here, before anybody has asked whether their role makes them a visitor. */
export interface ResolvedSiteSession {
  sessionId: string
  lastSeenAt: Date
  userId: string
  email: string
  name: string
  tenantId: string
  role: MembershipRole
  /** The units the organisation has turned off. */
  unitsOff: readonly string[]
}

interface SiteSessionRow {
  session_id: string
  last_seen_at: Date | string
  user_id: string
  email: string
  name: string
  tenant_id: string
  role: MembershipRole
  units_off: string[] | string
}

/**
 * One query, one answer: the person this token names on this host, while they may still be somebody
 * there. Null for an unknown, expired or other host's token; for a person who is blocked, a global
 * admin or no longer a member; and for an organisation that is not active or not the host's.
 */
export async function resolveSiteSession(
  db: KitDatabase,
  token: string,
  binding: PublicSiteBinding
): Promise<ResolvedSiteSession | null> {
  if (token.length > 256 || binding.tenant.by === 'unit') return null
  const tenant =
    binding.tenant.by === 'id'
      ? sql`${binding.tenant.tenantId}::uuid`
      : // The one tenant, as `getSingleTenant` reads it.
        sql`(SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1)`
  const tokenHash = await siteSessionHash(token)
  // Sessions are no organisation's table, and the app role may not read it.
  const result = await asDatabaseOwner(db, owner =>
    owner.execute(sql`
    SELECT us.id AS session_id, us.last_seen_at,
           u.id AS user_id, u.email, u.name,
           tu.tenant_id, tu.role,
           coalesce((SELECT jsonb_agg(ds.domain) FROM domain_settings ds
                     WHERE ds.tenant_id = tu.tenant_id AND ds.enabled = false), '[]'::jsonb) AS units_off
    FROM user_sessions us
    INNER JOIN users u ON u.id = us.user_id
    INNER JOIN tenant_users tu ON tu.user_id = us.user_id AND tu.tenant_id = us.selected_tenant_id
    INNER JOIN tenants t ON t.id = tu.tenant_id
    WHERE us.token_hash = ${tokenHash}
      AND us.site_host = ${binding.host}
      AND us.selected_tenant_id = ${tenant}
      AND us.expires_at > now()
      AND t.status = 'active'
      AND u.blocked_at IS NULL
      AND NOT u.is_global_admin
    LIMIT 1
  `)
  )
  const row = rows<SiteSessionRow>(result)[0]
  if (!row) return null
  return {
    sessionId: row.session_id,
    lastSeenAt: new Date(row.last_seen_at),
    userId: row.user_id,
    email: row.email,
    name: row.name,
    tenantId: row.tenant_id,
    role: row.role,
    unitsOff: typeof row.units_off === 'string' ? JSON.parse(row.units_off) : row.units_off,
  }
}

/** Sign-out on a site host: the session this token names there, whatever state its person is in. */
export async function deleteSiteSession(
  db: KitDatabase,
  token: string,
  host: string
): Promise<boolean> {
  const tokenHash = await siteSessionHash(token)
  const ended = await asDatabaseOwner(db, owner =>
    owner
      .delete(userSessions)
      .where(and(eq(userSessions.tokenHash, tokenHash), eq(userSessions.siteHost, host)))
      .returning({ id: userSessions.id })
  )
  return ended.length > 0
}

/**
 * A membership of `tenantId` ended, whatever role it was: the person's sessions on that
 * organisation's sites, and any whose organisation is already gone from the row. In the caller's
 * transaction, before the caller clears `selected_tenant_id` on the person's other sessions.
 */
export async function deleteSiteSessionsOf(
  db: KitDatabase,
  input: { userId: string; tenantId: string }
): Promise<void> {
  await asDatabaseOwner(db, owner =>
    owner
      .delete(userSessions)
      .where(
        and(
          eq(userSessions.userId, input.userId),
          isNotNull(userSessions.siteHost),
          or(
            eq(userSessions.selectedTenantId, input.tenantId),
            isNull(userSessions.selectedTenantId)
          )
        )
      )
  )
}
