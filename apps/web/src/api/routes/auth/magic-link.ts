/**
 * Magic-link login. `POST /request` always answers 202 (anti-enumeration) and is rate-limited at
 * the mount. `GET /verify` consumes NOTHING — it 302s to the SPA's `/magic-link/confirm`, whose
 * "Sign in" button posts a native form back to `POST /verify`, the only consuming request (303 to
 * the validated return path, or `/login?error=…`). The policy — `AUTH_OIDC_ONLY`, the
 * per-recipient mail budget, SSO required, the Origin check, single use, sign-up gating — is
 * `api/auth/magic-link-sign-in.ts`.
 */

import { magicLinkRequestSchema } from '@rocketflare/shared/auth'
import { ssoDecisionFor } from '../../../units/sso'
import { cookieJar } from '../../auth/cookies'
import {
  type MagicLinkDeps,
  magicLinkConfirmPath,
  requestEmailSignIn,
  verifyMagicLinkSignIn,
} from '../../auth/magic-link-sign-in'
import { contractsOf } from '../../middleware/contracts'
import { platformOf } from '../../middleware/platform'
import { unitsOf } from '../../middleware/units'
import type { AppContext } from '../../types'
import { createRouter } from '../../utils/routes/router'
import { validate } from '../../utils/routes/validate'

export const magicLinkRouter = createRouter()

function magicLinkDeps(c: AppContext): MagicLinkDeps {
  const db = c.get('db')
  const config = c.get('config')
  const logger = c.get('logger')
  return {
    db,
    config,
    logger,
    sso: emails => ssoDecisionFor(db, config, emails, logger),
    units: unitsOf(c),
    contracts: contractsOf(c),
  }
}

magicLinkRouter.post('/request', validate('json', magicLinkRequestSchema), async c => {
  await requestEmailSignIn(
    { ...magicLinkDeps(c), rateLimiter: platformOf(c).rateLimiter },
    c.req.valid('json')
  )
  return c.json({ ok: true }, 202)
})

/** Link from the email: never consumes — hands the token to the confirm page. */
magicLinkRouter.get('/verify', c =>
  c.redirect(magicLinkConfirmPath(c.req.query('token'), c.req.query('redirectTo')), 302)
)

/** The confirm page's form (`application/x-www-form-urlencoded`): the only consuming request. */
magicLinkRouter.post('/verify', async c => {
  const next = await verifyMagicLinkSignIn(magicLinkDeps(c), cookieJar(c), {
    url: c.req.url,
    headers: c.req.raw.headers,
    readForm: () => c.req.parseBody(),
  })
  return c.redirect(next.location, next.status)
})
