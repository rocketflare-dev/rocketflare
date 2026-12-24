/**
 * An external person's link: a `magic_link_tokens` row with an intent. The token engine alone
 * (mint, find, use up, the URL, and ending those a membership or a block ends); who may have one is `./internal/site-access.ts`, and what using it does is
 * `./site-redemption.ts`.
 *
 * It works on ONE public site host, for one organisation. What is stored is `site:<hash>`, which is no
 * hash of anything, so the app's own `/auth/magic-link/verify` never finds it whatever is posted, and
 * this lookup never finds an ordinary sign-in link: neither depends on the other remembering to look
 * at `intent_kind`. That covers the Worker version still running while a deploy rolls out, which has
 * never heard of the column.
 */
import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import { hashToken } from '../../crypto/internal/hash'
import { randomToken } from '../../crypto/internal/ids'
import { asDatabaseOwner, type KitDatabase } from '../../db/client'
import { type MagicLinkToken, magicLinkTokens } from '../tables/magic-link-tokens'
import { users } from '../tables/users'

/** What a link that can no longer be used has forgotten. */
export const ENDED = {
  intentProfile: null,
  intentProfileNonceHash: null,
  intentDescription: null,
}

/** The page a link opens. It shows a form and uses nothing up: mail scanners open every link. */
export const SITE_LINK_PATH = '/__auth/callback'

/** Where a link works, from the host's binding, and what it does. */
export type SiteLinkIntent = {
  host: string
  tenantId: string
  email: string
  /** Checked by `safeRedirectPath`; checked again when the link is used. */
  redirectTo: string
  ttlMs: number
} & (
  | { kind: 'sign_in' }
  | {
      kind: 'register'
      role: string
      pluginId: string
      profile: Record<string, unknown> | null
      /** Handed to the browser that registered; without it at the end, the profile is dropped. */
      profileNonce: string
    }
  | {
      kind: 'invite'
      role: string
      pluginId: string
      invitedByUserId: string
      /** The role the inviter held: a lower one by the time the link is used ends it. */
      invitedAs: string
      /** As `parseInvitationDescription` leaves it. */
      description: string | null
    }
)

export interface IssuedSiteLink {
  id: string
  /** Raw token for the URL. Never stored, never logged. */
  token: string
  expiresAt: Date
}

const siteTokenHash = async (token: string) => `site:${await hashToken(token)}`

export async function issueSiteLink(
  db: KitDatabase,
  intent: SiteLinkIntent
): Promise<IssuedSiteLink> {
  const token = randomToken(32)
  // The Worker's clock, as `tenant_departures.departed_at` is: the two are compared.
  const now = Date.now()
  const expiresAt = new Date(now + intent.ttlMs)
  const [row] = await db
    .insert(magicLinkTokens)
    .values({
      email: intent.email,
      tokenHash: await siteTokenHash(token),
      redirectTo: intent.redirectTo,
      createdAt: new Date(now),
      expiresAt,
      intentKind: intent.kind,
      intentHost: intent.host,
      intentTenantId: intent.tenantId,
      ...(intent.kind !== 'sign_in' && {
        intentRole: intent.role,
        intentPluginId: intent.pluginId,
      }),
      ...(intent.kind === 'register' && {
        intentProfile: intent.profile,
        intentProfileNonceHash: await hashToken(intent.profileNonce),
      }),
      ...(intent.kind === 'invite' && {
        intentInvitedByUserId: intent.invitedByUserId,
        intentInvitedAs: intent.invitedAs,
        intentDescription: intent.description,
      }),
    })
    .returning({ id: magicLinkTokens.id })
  if (!row) throw new Error('issueSiteLink: insert returned no row')
  return { id: row.id, token, expiresAt }
}

/** The unused link this token names on this host, for the organisation the host is bound to NOW. */
export async function findSiteLink(
  db: KitDatabase,
  token: string,
  at: { host: string; tenantId: string }
): Promise<MagicLinkToken | undefined> {
  if (!token || token.length > 256) return undefined
  const [row] = await db
    .select()
    .from(magicLinkTokens)
    .where(
      and(
        eq(magicLinkTokens.tokenHash, await siteTokenHash(token)),
        isNotNull(magicLinkTokens.intentKind),
        eq(magicLinkTokens.intentHost, at.host),
        eq(magicLinkTokens.intentTenantId, at.tenantId),
        isNull(magicLinkTokens.consumedAt)
      )
    )
    .limit(1)
  return row
}

/** An invitation's link, as the page it opens may tell of it. */
export interface SiteInvitation {
  /** Who sent it; null when they gave no name. */
  inviter: string | null
  description: string | null
}

/** The invitation this link is; null for any other link, and for one that would not work, whyever. */
export async function siteInvitation(
  db: KitDatabase,
  token: string,
  at: { host: string; tenantId: string }
): Promise<SiteInvitation | null> {
  const link = await findSiteLink(db, token, at)
  if (link?.intentKind !== 'invite' || link.expiresAt.getTime() < Date.now()) return null
  const [inviter] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, link.intentInvitedByUserId as string))
    .limit(1)
  return { inviter: inviter?.name || null, description: link.intentDescription }
}

/** What was typed into the form, for the browser that typed it: null for any other. */
export async function profileFor(
  link: MagicLinkToken,
  nonce: string | null | undefined
): Promise<Record<string, unknown> | null> {
  if (!nonce || !link.intentProfileNonceHash) return null
  return (await hashToken(nonce)) === link.intentProfileNonceHash ? link.intentProfile : null
}

/** Use the link up; false when another request, or an ending, already has. The atomic claim. */
export async function consumeSiteLink(tx: KitDatabase, id: string): Promise<boolean> {
  const rows = await tx
    .update(magicLinkTokens)
    .set({ ...ENDED, consumedAt: new Date() })
    .where(and(eq(magicLinkTokens.id, id), isNull(magicLinkTokens.consumedAt)))
    .returning({ id: magicLinkTokens.id })
  return rows.length === 1
}

/**
 * The URL of a visitor-facing link: always the BOUND host, never the request's `Host` nor the app's
 * own. `https`, except for a `*.localhost` host in development, which is served by the app's local
 * server and so has its scheme and port.
 */
export function siteLinkUrl(
  cfg: Pick<CoreConfig, 'APP_ENV' | 'APP_URL'>,
  host: string,
  token: string
): string {
  const url = new URL(`https://${host}${SITE_LINK_PATH}`)
  if (cfg.APP_ENV === 'development' && host.endsWith('.localhost')) {
    const local = new URL(cfg.APP_URL)
    url.protocol = local.protocol
    url.port = local.port
  }
  url.searchParams.set('token', token)
  return url.toString()
}

/**
 * Ended links are used up rather than deleted, so an invitation's cooldown still counts them; the
 * nightly prune deletes them.
 */
const outstanding = and(isNotNull(magicLinkTokens.intentKind), isNull(magicLinkTokens.consumedAt))

/**
 * A membership of `tenantId` ended: every link of that organisation sent TO the person, and every
 * invitation they sent for it, in the caller's transaction.
 */
export async function endSiteLinksOf(
  tx: KitDatabase,
  input: { tenantId: string; userId: string }
): Promise<void> {
  // The app role may not touch the table at all; the predicate names the organisation.
  await asDatabaseOwner(tx, owner =>
    owner
      .update(magicLinkTokens)
      .set({ ...ENDED, consumedAt: new Date() })
      .where(
        and(
          outstanding,
          eq(magicLinkTokens.intentTenantId, input.tenantId),
          or(
            eq(magicLinkTokens.intentInvitedByUserId, input.userId),
            sql`${magicLinkTokens.email} = (select lower(${users.email}) from ${users} where ${users.id} = ${input.userId})`
          )
        )
      )
  )
}

/** A blocked person's invitations, in every organisation. */
export async function endSiteLinksIssuedBy(tx: KitDatabase, userId: string): Promise<void> {
  await asDatabaseOwner(tx, owner =>
    owner
      .update(magicLinkTokens)
      .set({ ...ENDED, consumedAt: new Date() })
      .where(and(outstanding, eq(magicLinkTokens.intentInvitedByUserId, userId)))
  )
}
