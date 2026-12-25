/**
 * The sign-in routes' conformance suite (`route:auth`, `@rocketflare/kit-contracts/routes/auth`).
 *
 * - U1 PROMISED: `cliSignInRoute` answers a signed-out browser with a redirect within the app.
 * - U2 PROMISED: a `redirect_uri` that is not a loopback `/callback` is refused with its declared
 *   400.
 * - U3 PROMISED: `getSessionRoute` answers a session the contract parses, its packed rules included.
 * - U4 PROMISED: `selectTenantRoute` answers the session in the organisation chosen; one the person
 *   is not a member of is its declared 403.
 * - U5 PROMISED: `logoutRoute` answers a status it lists and clears the session cookie.
 * - U6 PROMISED: `getAuthMethodsRoute` is public and its answer parses.
 * - U7 PROMISED: `confirmCliSignInRoute` answers the loopback URL; a redirectUri that is not a
 *   loopback callback is its declared 400.
 * - U8 PROMISED: `devLoginRoute` answers the session and sets the session cookie; an address a unit
 *   requires single sign-on for is its declared 403, naming the method.
 * - U9 PROMISED: `requestMagicLinkRoute` answers 202 whatever the address.
 * - U10 PROMISED: `startOAuthRoute` redirects to the provider's origin and sets the state cookie; a
 *   provider the deployment has not configured is its declared 404.
 * - U11 PROMISED: `listLinkedProvidersRoute` parses; `unlinkProviderRoute` on a provider not linked
 *   is its declared 404.
 * - U13 PROMISED: `nativeSignInRoute`, `nativeSignInDetailsRoute`, `confirmNativeSignInRoute` and
 *   `redeemNativeSignInRoute` refuse a redirect URI or a code nobody declared or minted, each with a
 *   status and code it declares (404 where no unit declares a native app).
 * - U14 PROMISED: `logoutEverywhereRoute` answers a status it lists and clears the session cookie, and
 *   the session has ended.
 * - U12 PROMISED: every `session` route refuses a request with no credentials, and an API key.
 *
 * In a `TENANCY_MODE=single` app, `selectTenantRoute` answers its declared 404
 * `tenancy_mode_single` instead, to anyone (`closedHere`).
 */
import {
  cliSignInRoute,
  confirmCliSignInRoute,
  confirmNativeSignInRoute,
  listLinkedProvidersRoute,
  nativeSignInDetailsRoute,
  nativeSignInRoute,
  redeemNativeSignInRoute,
  unlinkProviderRoute,
} from '@rocketflare/kit-contracts/routes/auth'
import type { AnyRouteContract } from '@rocketflare/kit-contracts/routes/contract'
import {
  devLoginRoute,
  getAuthMethodsRoute,
  getSessionRoute,
  logoutEverywhereRoute,
  logoutRoute,
  requestMagicLinkRoute,
  selectTenantRoute,
  startOAuthRoute,
} from '@rocketflare/kit-contracts/routes/session'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  closedHere,
  declared,
  expectAnswer,
  expectRefusal,
  itRefusesApiKeys,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
  required,
} from './host'

const STATE = 'conformance-state-0123456789'
const LOOPBACK = 'http://127.0.0.1:8765/callback'

/** A fresh address: each sign-in makes its own person. */
const address = () => `conformance-${crypto.randomUUID().slice(0, 8)}@example.test`

export const describeAuthRoutes = conformance(
  'route:auth',
  (host: RouteHost) => `route:auth over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const sessions = async () => required((await org()).sessions, 'organisation sessions')
    const apiKey = async () => (await org()).owner

    it('U1 auth.cli: a signed-out browser is redirected within the app', async () => {
      const res = await callAs(host, cliSignInRoute, undefined, {
        query: { redirect_uri: LOOPBACK, state: STATE },
      })
      await expectAnswer(host, cliSignInRoute, res)
    })

    it('U2 auth.cli: a redirect_uri that is not a loopback callback is 400', async () => {
      const res = await callAs(host, cliSignInRoute, undefined, {
        query: { redirect_uri: 'https://example.com/callback', state: STATE },
      })
      await expectRefusal(res, declared(cliSignInRoute, 400))
    })

    it('U3 auth.session: the session parses, with its packed rules', async () => {
      const o = await org()
      const res = await callAs(host, getSessionRoute, (await sessions()).member)
      const session = (await expectAnswer(host, getSessionRoute, res)) as {
        tenant: { id: string } | null
        permissions: unknown[]
      }
      expect(session.tenant?.id).toBe(o.id)
      expect(session.permissions.length).toBeGreaterThan(0)
    })

    it('U4 auth.select-tenant: the chosen organisation’s session; another’s is 403 (single mode: 404)', async () => {
      const o = await org()
      const { owner } = await sessions()
      const res = await callAs(host, selectTenantRoute, owner, { body: { tenantId: o.id } })
      const closed = await closedHere(host, selectTenantRoute)
      if (closed) {
        await expectRefusal(res, closed)
        return
      }
      const session = (await expectAnswer(host, selectTenantRoute, res)) as {
        tenant: { id: string } | null
      }
      expect(session.tenant?.id).toBe(o.id)
      const other = await host.organisation()
      await expectRefusal(
        await callAs(host, selectTenantRoute, owner, { body: { tenantId: other.id } }),
        declared(selectTenantRoute, 403)
      )
    })

    it('U5 auth.logout: the session ends and its cookie is cleared', async () => {
      const own = required((await host.organisation()).sessions, 'organisation sessions')
      await expectAnswer(host, logoutRoute, await callAs(host, logoutRoute, own.member))
      const after = await callAs(host, getSessionRoute, own.member)
      await expectRefusal(after, { status: 401, when: 'the session has ended' })
    })

    it('U14 auth.logout-everywhere: the session ends and its cookie is cleared', async () => {
      const own = required((await host.organisation()).sessions, 'organisation sessions')
      const res = await callAs(host, logoutEverywhereRoute, own.member)
      await expectAnswer(host, logoutEverywhereRoute, res)
      const after = await callAs(host, getSessionRoute, own.member)
      await expectRefusal(after, { status: 401, when: 'the session has ended' })
    })

    it('U6 auth.methods: public, and the answer parses', async () => {
      expect(getAuthMethodsRoute.auth).toBe('public')
      await expectAnswer(
        host,
        getAuthMethodsRoute,
        await callAs(host, getAuthMethodsRoute, undefined)
      )
    })

    it('U7 auth.cli-confirm: the loopback URL; a non-loopback redirectUri is 400', async () => {
      const { owner } = await sessions()
      const body = { redirectUri: LOOPBACK, hostname: 'conformance', state: STATE }
      const res = await callAs(host, confirmCliSignInRoute, owner, { body })
      const answer = (await expectAnswer(host, confirmCliSignInRoute, res)) as {
        redirectTo: string
      }
      expect(answer.redirectTo.startsWith(LOOPBACK)).toBe(true)
      await expectRefusal(
        await callAs(host, confirmCliSignInRoute, owner, {
          body: { ...body, redirectUri: 'https://example.com/callback' },
        }),
        declared(confirmCliSignInRoute, 400)
      )
    })

    it('U8 auth.dev-login: the session, its cookie set', async () => {
      const res = await callAs(host, devLoginRoute, undefined, { body: { email: address() } })
      await expectAnswer(host, devLoginRoute, res)
    })

    it('U8b auth.dev-login: an address behind single sign-on is 403, naming the method', async () => {
      const email = required(host.ssoRequiredEmail, 'ssoRequiredEmail')
      const res = await callAs(host, devLoginRoute, undefined, { body: { email } })
      const body = (await res.clone().json()) as { details?: { method?: unknown } }
      await expectRefusal(res, declared(devLoginRoute, 403, 'sso_required'))
      expect(typeof body.details?.method).toBe('string')
    })

    it('U9 auth.magic-link-request: 202 whatever the address', async () => {
      const res = await callAs(host, requestMagicLinkRoute, undefined, {
        body: { email: address() },
      })
      await expectAnswer(host, requestMagicLinkRoute, res)
    })

    it('U10 auth.oauth-start: to the provider, the state cookie set', async () => {
      const provider = required(host.oauthProvider, 'oauthProvider')
      const res = await callAs(host, startOAuthRoute, undefined, {
        params: { provider },
        query: { returnUrl: '/documents' },
      })
      await expectAnswer(host, startOAuthRoute, res)
    })

    it('U10b auth.oauth-start: a provider not configured is 404', async () => {
      const res = await callAs(host, startOAuthRoute, undefined, {
        params: { provider: 'no-such-provider' },
      })
      await expectRefusal(res, declared(startOAuthRoute, 404))
    })

    it('U11 auth.providers: the linked providers parse; unlinking one not linked is 404', async () => {
      const { member } = await sessions()
      await expectAnswer(
        host,
        listLinkedProvidersRoute,
        await callAs(host, listLinkedProvidersRoute, member)
      )
      await expectRefusal(
        await callAs(host, unlinkProviderRoute, member, {
          params: { provider: required(host.oauthProvider, 'oauthProvider') },
        }),
        declared(unlinkProviderRoute, 404)
      )
    })

    it('U13 auth.native*: what nobody declared or minted is refused as the contract says', async () => {
      const { owner } = await sessions()
      const redirectUri = 'conformance-undeclared://auth'
      const challenge = 'c'.repeat(43)
      const state = 's'.repeat(32)
      const ids = { userId: NO_SUCH_ID, tenantId: NO_SUCH_ID }
      const refused = async (route: AnyRouteContract, status: number, res: Response) =>
        expectRefusal(res, declared(route, res.status === 404 ? 404 : status))
      const query = { redirect_uri: redirectUri, challenge, state }
      await refused(
        nativeSignInRoute,
        400,
        await callAs(host, nativeSignInRoute, undefined, { query })
      )
      await refused(
        nativeSignInDetailsRoute,
        400,
        await callAs(host, nativeSignInDetailsRoute, owner, {
          query: { redirect_uri: redirectUri },
        })
      )
      await refused(
        confirmNativeSignInRoute,
        400,
        await callAs(host, confirmNativeSignInRoute, owner, {
          body: { redirectUri, challenge, state, ...ids },
        })
      )
      const body = { code: 'n'.repeat(43), verifier: 'v'.repeat(64) }
      await refused(
        redeemNativeSignInRoute,
        400,
        await callAs(host, redeemNativeSignInRoute, undefined, { body })
      )
    })

    for (const route of [getSessionRoute, listLinkedProvidersRoute]) {
      itRequiresSignIn(host, route)
      itRefusesApiKeys(host, route, apiKey)
    }
    const tenantBody = async () => ({ body: { tenantId: (await org()).id } })
    itRequiresSignIn(host, selectTenantRoute, tenantBody)
    itRefusesApiKeys(host, selectTenantRoute, apiKey, tenantBody)
    const cliBody = () => ({
      body: { redirectUri: LOOPBACK, hostname: 'conformance', state: STATE },
    })
    itRequiresSignIn(host, confirmCliSignInRoute, cliBody)
    itRefusesApiKeys(host, confirmCliSignInRoute, apiKey, cliBody)
    const unlink = () => ({ params: { provider: NO_SUCH_ID } })
    itRequiresSignIn(host, unlinkProviderRoute, unlink)
    itRefusesApiKeys(host, unlinkProviderRoute, apiKey, unlink)
  },
  { unit: KIT_UNIT_IDS.core }
)
