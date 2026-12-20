// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/oauth.ts`. Do not edit: it is written from the kit's own file.
/**
 * ONE generic OAuth router over the provider registry: `GET /auth/:provider` starts,
 * `GET /auth/:provider/callback` finishes. The return path is `?returnUrl=` (what the UI sends;
 * `?redirectTo=` is still accepted); `?link=1` attaches the provider to the signed-in account.
 * Everything else — the `__Host-oauth_state` flow cookie, the state check, account linking, SSO
 * required, IdP-managed tenancy, the session — is `api/auth/oauth-sign-in.ts`.
 */

import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { makeDefer } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { cookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'
import {
  finishOAuthSignIn,
  startOAuthSignIn,
} from '@rocketflare/kit-core/identity/sign-in/oauth-sign-in'
import { ssoDecisionFor } from '../../../units/sso'

export const oauthRouter = createRouter()

oauthRouter.get('/:provider', async c => {
  const link = c.req.query('link')
  const next = await startOAuthSignIn(
    { config: c.get('config'), logger: c.get('logger') },
    cookieJar(c),
    {
      provider: c.req.param('provider') ?? '',
      link: link === '1' || link === 'true',
      returnPath: c.req.query('returnUrl') ?? c.req.query('redirectTo'),
      currentAuth: () => resolveCookieAuth(c),
    }
  )
  return c.redirect(next.location, next.status)
})

oauthRouter.get('/:provider/callback', async c => {
  const db = c.get('db')
  const config = c.get('config')
  const logger = c.get('logger')
  const next = await finishOAuthSignIn(
    {
      db,
      config,
      logger,
      sso: emails => ssoDecisionFor(db, config, emails, logger),
      realtime: { defer: makeDefer(c), hub: platformOf(c).realtime },
      platform: platformOf(c),
      ...hostOf(c),
    },
    cookieJar(c),
    {
      provider: c.req.param('provider') ?? '',
      query: {
        code: c.req.query('code'),
        state: c.req.query('state'),
        error: c.req.query('error'),
      },
      callbackParams: new URL(c.req.url).searchParams,
      headers: c.req.raw.headers,
      currentAuth: () => resolveCookieAuth(c),
    }
  )
  return c.redirect(next.location, next.status)
})
