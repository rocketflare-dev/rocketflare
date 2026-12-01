/**
 * Password-less sign-in for local development ONLY, as `POST /auth/dev-login` runs it: 404 unless
 * `APP_ENV === 'development'`, checked here so no route can open it elsewhere. Creates or finds the
 * user (marking the address verified), bypasses sign-up gating (but not a block), runs `onNoTenant`
 * for a member-less user so single-tenant / open modes behave as a real login would, and sets the
 * session cookie.
 *
 * The SSO-required policy (`ServerPlugin.ssoPolicy`) applies here too, so development shows what
 * production does: 403 `sso_required` with `details.method`, which the login page turns into the
 * same `?error=sso_required&method=` screen every other method lands on.
 */

import { ERROR_CODES } from '@rocketflare/shared/errors'
import type { KitContracts } from '@rocketflare/shared/kit/contracts'
import { eq } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { users } from '../../db/schema/users'
import type { CoreConfig } from '../../kit-config/core'
import { findUserByEmail, membershipCount, nameFromEmail, onNoTenant } from '../services/auth'
import type { CoreUnit } from '../units'
import { ForbiddenError, NotFoundError } from '../utils/core/errors'
import type { Logger } from '../utils/core/logger'
import type { CookieJar } from './cookies'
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
  if ((await membershipCount(db, user.id)) === 0)
    await onNoTenant(db, cfg, user, logger, deps.units, deps.contracts)

  return establishSession(deps, jar, meta, user)
}
