/**
 * Session establishment, the last step of every sign-in (magic link, OAuth/OIDC, dev login, a
 * plugin's `identityFor().signIn`, a native app's redeemed code): mint the session for the chosen tenant (else the person's
 * oldest membership, else none) and set the `__Host-session` cookie through the jar.
 *
 * Under IdP-managed tenancy every session, however it signed in, ends `OIDC_SESSION_MAX_AGE_DAYS`
 * after sign-in however active it is, so nobody outlasts the issuer's last word on them; the cookie
 * ends then too.
 */

import type { CoreConfig } from '../../config'
import { isIdpManaged } from '../../config'
import type { KitDatabase } from '../../db/client'
import type { AuthContext } from '../../http/types'
import { defaultTenantFor } from '../admission'
import { type CookieJar, setSessionCookie } from '../sessions/cookies'
import { createSession, deleteSession, type SessionSso } from '../sessions/internal/sessions'
import type { User } from '../tables/users'

/**
 * The person the request's session cookie names, resolved only when a step needs it — so a flow
 * keeps its order of checks (a 400 for a bad input before any session lookup, which can itself
 * throw 403 `blocked`). A route passes `() => resolveCookieAuth(c)`.
 */
export type CurrentAuth = () => Promise<AuthContext | null>

/** What a session records about the request that signed in. */
export interface LoginRequestMeta {
  ip: string | null
  userAgent: string | null
}

/** The client IP and user agent from a request's headers (`cf-connecting-ip`, else the first hop). */
export function loginRequestMeta(headers: Headers): LoginRequestMeta {
  return {
    ip:
      headers.get('cf-connecting-ip') ??
      headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      null,
    userAgent: headers.get('user-agent') ?? null,
  }
}

export interface EstablishedSession {
  sessionId: string
  tenantId: string | null
  /** The raw session token, also set as the cookie. Never logged. */
  token: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** What a session carries of the sign-in, or of the session, it came from. */
export interface SessionOrigin {
  sso?: SessionSso | null
  endsBy?: Date | null
  signedInAt?: Date
  /** Asked once the session is written. If it throws, the session is deleted and no cookie is set. */
  stillStands?: (sessionId: string) => Promise<void>
}

/** Session for `selectedTenantId` (else the user's oldest membership, or none), cookie set. */
export async function establishSession(
  deps: { db: KitDatabase; config: CoreConfig },
  jar: CookieJar,
  meta: LoginRequestMeta,
  user: User,
  selectedTenantId?: string | null,
  from: SessionOrigin = {}
): Promise<EstablishedSession> {
  const { db, config } = deps
  const tenantId = selectedTenantId ?? (await defaultTenantFor(db, user.id))
  const session = await createSession(db, {
    userId: user.id,
    selectedTenantId: tenantId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    maxAgeMs: isIdpManaged(config) ? config.OIDC_SESSION_MAX_AGE_DAYS * DAY_MS : undefined,
    endsBy: from.endsBy,
    signedInAt: from.signedInAt,
    sso: from.sso,
  })
  try {
    await from.stillStands?.(session.id)
  } catch (err) {
    await deleteSession(db, session.id)
    throw err
  }
  setSessionCookie(jar, session.token, session.expiresAt)
  return { sessionId: session.id, tenantId, token: session.token }
}
