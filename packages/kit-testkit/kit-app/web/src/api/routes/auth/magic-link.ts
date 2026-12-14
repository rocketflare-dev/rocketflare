// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/magic-link.ts`. Do not edit: it is written from the kit's own file.
/**
 * Magic-link login. `POST /request` always answers 202 (anti-enumeration) and is rate-limited at
 * the mount. `GET /verify` consumes NOTHING — it 302s to the SPA's `/magic-link/confirm`, whose
 * "Sign in" button posts a native form back to `POST /verify`, the only consuming request (303 to
 * the validated return path, or `/login?error=…`). The policy — `AUTH_OIDC_ONLY`, the
 * per-recipient mail budget, SSO required, the Origin check, single use, sign-up gating — is
 * `api/auth/magic-link-sign-in.ts`.
 */

import { magicLinkRequestSchema } from '@rocketflare/kit-contracts/identity/auth'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { validate } from '@rocketflare/kit-core/http/validate'
import { cookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'
import {
  type MagicLinkDeps,
  magicLinkConfirmPath,
  requestEmailSignIn,
  verifyMagicLinkSignIn,
} from '@rocketflare/kit-core/identity/sign-in/magic-link-sign-in'
import { ssoDecisionFor } from '../../../units/sso'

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
    ...hostOf(c),
  }
}

magicLinkRouter.post('/request', validate('json', magicLinkRequestSchema), async c => {
  const platform = platformOf(c)
  await requestEmailSignIn(
    { ...magicLinkDeps(c), rateLimiter: platform.rateLimiter, mailer: platform.mailer },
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
