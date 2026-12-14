// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/dev-login.ts`. Do not edit: it is written from the kit's own file.
/**
 * `POST /auth/dev-login`: password-less login for local development ONLY (404 unless
 * `APP_ENV === 'development'`, `api/auth/dev-login.ts`); answers the session response + cookie.
 */

import { devLoginRequestSchema } from '@rocketflare/kit-contracts/identity/auth'
import { UnauthorizedError } from '@rocketflare/kit-core/http/errors'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { buildSessionResponse } from '@rocketflare/kit-core/identity/admission'
import { cookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'
import { devSignIn } from '@rocketflare/kit-core/identity/sign-in/dev-login'
import { loginRequestMeta } from '@rocketflare/kit-core/identity/sign-in/login'
import { ssoDecisionFor } from '../../../units/sso'

export const devLoginRouter = createRouter()

devLoginRouter.post('/dev-login', validate('json', devLoginRequestSchema), async c => {
  const db = c.get('db')
  const cfg = c.get('config')
  const logger = c.get('logger')
  const { token } = await devSignIn(
    {
      db,
      config: cfg,
      logger,
      sso: emails => ssoDecisionFor(db, cfg, emails, logger),
      ...hostOf(c),
    },
    cookieJar(c),
    loginRequestMeta(c.req.raw.headers),
    { ...c.req.valid('json'), path: c.req.path }
  )
  // The cookie is on the RESPONSE; resolve the new session from its token, not the request.
  const auth = await resolveCookieAuth(c, token)
  if (!auth) throw new UnauthorizedError()
  return c.json(await buildSessionResponse(db, cfg, auth))
})
