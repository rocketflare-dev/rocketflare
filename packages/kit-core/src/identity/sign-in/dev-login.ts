/**
 * Password-less sign-in for local development ONLY, as `POST /auth/dev-login` runs it: 404 unless
 * `APP_ENV === 'development'`, checked here so no route can open it elsewhere. Creates or finds the
 * user (marking the address verified), bypasses sign-up gating (but not a block), runs `onNoTenant`
 * for a member-less user so single-tenant / open modes behave as a real login would, and sets the
 * session cookie. As at a real sign-in, a person who left the single tenant or was removed from it
 * does not join it again.
 *
 * The SSO-required policy (`ServerPlugin.ssoPolicy`) applies here too, so development shows what
 * production does: 403 `sso_required` with `details.method`, which the login page turns into the
 * same `?error=sso_required&method=` screen every other method lands on. So does IdP-managed
 * tenancy: a person holding issuer-granted rights (`refusesNonOidcSignIn`) is 403 `oidc_only`.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { eq } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import type { KitDatabase } from '../../db/client'
import { ForbiddenError, NotFoundError } from '../../http/errors'
import type { Logger } from '../../observability/logger'
import { barredFromRejoining } from '../../org/departures'
import { getSingleTenant } from '../../org/internal/tenant-creation'
import type { CoreUnit } from '../../units/units'
import { findUserByEmail, membershipCount, nameFromEmail, onNoTenant } from '../admission'
import { refusesNonOidcSignIn } from '../idp/internal/idp-tenancy'
import type { CookieJar } from '../sessions/cookies'
import { users } from '../tables/users'
import { type EstablishedSession, establishSession, type LoginRequestMeta } from './login'
import { type SsoCheck, ssoAllows } from './sso-policy'

export async function devSignIn(
  deps: {
    db: KitDatabase
    config: CoreConfig
    logger: Pick<Logger, 'info' | 'warn' | 'error'>
    sso: SsoCheck
    /** Every unit (`kit.units`): a first sign-in that creates an organisation runs their hooks. */
    units: readonly CoreUnit[]
    contracts: KitContracts
  },
  jar: CookieJar,
  meta: LoginRequestMeta,
  input: { email: string; name?: string | null; path: string }
): Promise<EstablishedSession> {
  const { db, config: cfg, logger } = deps
  if (cfg.APP_ENV !== 'development') throw new NotFoundError(`Not found: ${input.path}`)
  const { email, name } = input

  let user = await findUserByEmail(db, email)
  if (user?.blockedAt) throw new ForbiddenError('Account is blocked', 'blocked')
  if (await refusesNonOidcSignIn(db, cfg, user)) {
    throw new ForbiddenError('This account signs in through single sign-on only', 'oidc_only')
  }
  const sso = await deps.sso([email])
  if (!ssoAllows(sso, 'core')) {
    throw new ForbiddenError(
      'This organisation requires single sign-on',
      ERROR_CODES.ssoRequired,
      sso.required && sso.method ? { method: sso.method } : undefined
    )
  }
  if (!user) {
    const [created] = await db
      .insert(users)
      .values({ email, name: name ?? nameFromEmail(email), emailVerifiedAt: new Date() })
      .returning()
    if (!created) throw new Error('dev-login: insert returned no row')
    user = created
  } else if (!user.emailVerifiedAt) {
    const [updated] = await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning()
    user = updated ?? user
  }
  if ((await membershipCount(db, user.id)) === 0 && !(await barredInSingle(db, cfg, user.id)))
    await onNoTenant(db, cfg, user, logger, deps, { proof: 'kit' })

  return establishSession(deps, jar, meta, user)
}

/** Under single tenancy, whether the person left THE tenant or was removed from it. */
async function barredInSingle(db: KitDatabase, cfg: CoreConfig, userId: string): Promise<boolean> {
  if (cfg.TENANCY_MODE !== 'single') return false
  const single = await getSingleTenant(db)
  return single ? barredFromRejoining(db, single.id, userId) : false
}
