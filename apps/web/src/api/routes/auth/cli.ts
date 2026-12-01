/**
 * The browser side of CLI login: `GET /auth/cli` (where the browser goes next) and
 * `POST /auth/cli/confirm` (mint the CLI's key, answer the loopback URL). The loopback-only
 * `redirect_uri` rule, the key and its activity record are `api/auth/cli-login.ts`.
 */
import { cliConfirmRequestSchema } from '@rocketflare/shared/auth'
import { cliLoginStart, confirmCliLogin } from '../../auth/cli-login'
import { resolveCookieAuth } from '../../middleware/auth'
import { makeDefer } from '../../utils/routes/route-helpers'
import { createRouter } from '../../utils/routes/router'
import { validate } from '../../utils/routes/validate'

export const cliAuthRouter = createRouter()

cliAuthRouter.get('/cli', async c => {
  const next = await cliLoginStart(
    {
      redirectUri: c.req.query('redirect_uri'),
      hostname: c.req.query('hostname'),
      state: c.req.query('state'),
    },
    () => resolveCookieAuth(c)
  )
  return c.redirect(next.location, next.status)
})

cliAuthRouter.post('/cli/confirm', validate('json', cliConfirmRequestSchema), async c => {
  const body = await confirmCliLogin(
    { db: c.get('db'), cfg: c.get('config'), defer: makeDefer(c) },
    c.req.valid('json'),
    () => resolveCookieAuth(c)
  )
  return c.json(body)
})
