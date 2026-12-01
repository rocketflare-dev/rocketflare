/**
 * `POST /auth/dev-login`: password-less login for local development ONLY (404 unless
 * `APP_ENV === 'development'`, `api/auth/dev-login.ts`); answers the session response + cookie.
 */

import { devLoginRequestSchema } from '@rocketflare/shared/auth'
import { ssoDecisionFor } from '../../../units/sso'
import { cookieJar } from '../../auth/cookies'
import { devSignIn } from '../../auth/dev-login'
import { loginRequestMeta } from '../../auth/login'
import { resolveCookieAuth } from '../../middleware/auth'
import { contractsOf } from '../../middleware/contracts'
import { unitsOf } from '../../middleware/units'
import { buildSessionResponse } from '../../services/auth'
import { UnauthorizedError } from '../../utils/core/errors'
import { createRouter } from '../../utils/routes/router'
import { validate } from '../../utils/routes/validate'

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
      units: unitsOf(c),
      contracts: contractsOf(c),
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
