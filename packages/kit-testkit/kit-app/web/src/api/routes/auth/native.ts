// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/native.ts`. Do not edit: it is written from the kit's own file.
/**
 * Signing in to a native app through the browser: `GET /auth/native` (where the browser goes next),
 * `GET /auth/native/request` (what the page shows), `POST /auth/native/confirm` (the person's yes,
 * answering the app's redirect URI with a one-time code) and `POST /auth/native/redeem` (the app
 * trades the code for a session cookie). 404 unless a unit declares an app (`nativeSignIn`); every
 * check is kit-core's `identity/sign-in/native-sign-in.ts`.
 */
import {
  confirmNativeSignInRoute,
  nativeSignInDetailsRoute,
  redeemNativeSignInRoute,
} from '@rocketflare/kit-contracts/routes/auth'
import type { RouteResponse } from '@rocketflare/kit-contracts/routes/contract'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { validate } from '@rocketflare/kit-core/http/validate'
import { cookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'
import {
  confirmNativeSignIn,
  type NativeSignInDeps,
  nativeSignInDetails,
  nativeSignInStart,
  redeemNativeSignIn,
} from '@rocketflare/kit-core/identity/sign-in/native-sign-in'
import { ssoDecisionFor } from '../../../units/sso'

export const nativeAuthRouter = createRouter()

function nativeDeps(c: AppContext): NativeSignInDeps {
  const db = c.get('db')
  const config = c.get('config')
  const logger = c.get('logger')
  const sso: NativeSignInDeps['sso'] = emails => ssoDecisionFor(db, config, emails, logger)
  return { db, config, logger, sso, units: unitsOf(c) }
}

nativeAuthRouter.use('/native/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
})

nativeAuthRouter.get('/native', async c => {
  const next = await nativeSignInStart(nativeDeps(c), c.req.query(), () => resolveCookieAuth(c))
  return c.redirect(next.location, next.status)
})

nativeAuthRouter.get(
  '/native/request',
  validate('query', nativeSignInDetailsRoute.query),
  async c => {
    const { redirect_uri } = c.req.valid('query')
    const body = await nativeSignInDetails(nativeDeps(c), redirect_uri, () => resolveCookieAuth(c))
    return c.json(body satisfies RouteResponse<typeof nativeSignInDetailsRoute>)
  }
)

nativeAuthRouter.post(
  '/native/confirm',
  validate('json', confirmNativeSignInRoute.body),
  async c => {
    const input = c.req.valid('json')
    const request = { url: c.req.url, headers: c.req.raw.headers }
    const body = await confirmNativeSignIn(nativeDeps(c), request, input, () =>
      resolveCookieAuth(c)
    )
    return c.json(body satisfies RouteResponse<typeof confirmNativeSignInRoute>)
  }
)

nativeAuthRouter.post('/native/redeem', validate('json', redeemNativeSignInRoute.body), async c => {
  const request = { url: c.req.url, headers: c.req.raw.headers }
  await redeemNativeSignIn(nativeDeps(c), cookieJar(c), request, c.req.valid('json'))
  return c.body(null, 204)
})
