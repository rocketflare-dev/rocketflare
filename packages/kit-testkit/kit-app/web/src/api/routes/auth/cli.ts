// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/cli.ts`. Do not edit: it is written from the kit's own file.
/**
 * The browser side of CLI login: `GET /auth/cli` (where the browser goes next) and
 * `POST /auth/cli/confirm` (mint the CLI's key, answer the loopback URL). The loopback-only
 * `redirect_uri` rule, the key and its activity record are `api/auth/cli-login.ts`.
 */
import { cliConfirmRequestSchema } from '@rocketflare/kit-contracts/identity/auth'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { makeDefer } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { cliLoginStart, confirmCliLogin } from '@rocketflare/kit-core/identity/sign-in/cli-login'

export const cliAuthRouter = createRouter()

cliAuthRouter.get('/cli', async c => {
  const next = await cliLoginStart(
    {
      redirectUri: c.req.query('redirect_uri'),
      hostname: c.req.query('hostname'),
      state: c.req.query('state'),
    },
    () => resolveCookieAuth(c),
    c.get('config')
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
