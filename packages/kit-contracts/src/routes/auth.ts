/**
 * `/auth` — sign-in, the session, the sign-in methods, the CLI's and a native app's sign-in and linked providers
 * (`route:auth`). The session and sign-in routes, which the app's first page calls, are
 * `routes/session`.
 *
 * A sign-in route's cookies are part of its promise (`cookies`), and so is where a redirect sends
 * the browser (`redirect`: a path of the app, or another origin). The session routes take the
 * session cookie only (`auth: 'session'`): an API key is an `/api` credential.
 */
import { z } from 'zod'
import {
  cliConfirmRequestSchema,
  cliConfirmResponseSchema,
  nativeConfirmRequestSchema,
  nativeConfirmResponseSchema,
  nativeRedeemRequestSchema,
  nativeSignInDetailsSchema,
  nativeSignInQuerySchema,
} from '../identity/auth'
import { linkedProvidersSchema } from '../identity/linked-providers'
import { defineRoute, type RouteError } from './contract'

const cli = cliConfirmRequestSchema.shape

/**
 * `GET /auth/cli?redirect_uri&state&hostname`: where the CLI's browser sign-in starts. A browser
 * navigation, answered with a redirect: to sign-in, to choosing an organisation, or to the page
 * that confirms the CLI's key. `redirect_uri` must be a loopback `/callback`.
 */
export const cliSignInRoute = defineRoute({
  id: 'auth.cli',
  method: 'GET',
  path: '/auth/cli',
  auth: 'public',
  query: z.object({ redirect_uri: cli.redirectUri, state: cli.state, hostname: cli.hostname }),
  response: null,
  answer: 'redirect',
  redirect: 'app',
  status: [302],
  errors: [
    {
      status: 400,
      code: 'invalid_redirect_uri',
      when: 'redirect_uri is not http://127.0.0.1:<port>/callback or http://localhost:<port>/callback',
    },
  ],
})

/**
 * `POST /auth/cli/confirm`: the signed-in person's "yes" to a CLI sign-in; mints the CLI's key and
 * answers the loopback URL that carries it.
 */
export const confirmCliSignInRoute = defineRoute({
  id: 'auth.cli-confirm',
  method: 'POST',
  path: '/auth/cli/confirm',
  auth: 'session',
  body: cliConfirmRequestSchema,
  response: cliConfirmResponseSchema,
  errors: [
    { status: 400, code: 'invalid_redirect_uri', when: 'redirectUri is not a loopback /callback' },
  ],
})

const NO_NATIVE_APP = {
  status: 404,
  code: 'not_found',
  when: 'no unit declares a native app that may sign in here (`nativeSignIn`)',
} as const satisfies RouteError
const NOT_DECLARED = {
  status: 400,
  code: 'invalid_redirect_uri',
  when: 'the redirect URI is not exactly one a unit declares',
} as const satisfies RouteError

/** Why a session is not handed to a native app: asked for the page, on its "yes", and on redeeming. */
const NOT_HANDED_ON = [
  { status: 403, code: 'blocked', when: 'the account is blocked' },
  {
    status: 403,
    code: 'email_domain_not_allowed',
    when: "the address's domain is not one ALLOWED_EMAIL_DOMAINS lists",
  },
  { status: 403, code: 'no_tenant', when: 'the person is in no organisation, or left this one' },
  { status: 403, code: 'tenant_suspended', when: 'the organisation is suspended' },
  {
    status: 403,
    code: 'acting_session',
    when: 'the session visits the organisation as support, or acts for somebody else',
  },
  { status: 403, code: 'role_confined', when: "the person's role is confined or external" },
  {
    status: 404,
    code: 'domain_unavailable',
    when: 'the unit that declares the app is turned off for the organisation',
  },
  {
    status: 403,
    code: 'sso_required',
    when: 'the address must use single sign-on, and the browser did not sign in with it',
  },
  {
    status: 403,
    code: 'sign_in_again',
    when: 'the session is older than OIDC_SESSION_MAX_AGE_DAYS allows',
  },
] as const satisfies readonly RouteError[]

/**
 * `GET /auth/native?redirect_uri&challenge&state`: where a native app opens the system browser to
 * sign a person in. A browser navigation, answered with a redirect: to sign-in and back here, to
 * choosing an organisation, or to the page that asks. It never creates anything.
 */
export const nativeSignInRoute = defineRoute({
  id: 'auth.native',
  method: 'GET',
  path: '/auth/native',
  auth: 'public',
  query: nativeSignInQuerySchema,
  response: null,
  answer: 'redirect',
  redirect: 'app',
  status: [302],
  errors: [
    NO_NATIVE_APP,
    NOT_DECLARED,
    { status: 400, code: 'validation_failed', when: 'challenge or state is missing or malformed' },
  ],
})

/** `GET /auth/native/request?redirect_uri`: the app, the person and the organisation, for the page. */
export const nativeSignInDetailsRoute = defineRoute({
  id: 'auth.native-request',
  method: 'GET',
  path: '/auth/native/request',
  auth: 'session',
  query: nativeSignInQuerySchema.pick({ redirect_uri: true }),
  response: nativeSignInDetailsSchema,
  errors: [NO_NATIVE_APP, NOT_DECLARED, ...NOT_HANDED_ON],
})

/**
 * `POST /auth/native/confirm`: the signed-in person's "yes". Answers the app's redirect URI with a
 * one-time code that lasts 60 seconds and is worth nothing without the app's verifier.
 */
export const confirmNativeSignInRoute = defineRoute({
  id: 'auth.native-confirm',
  method: 'POST',
  path: '/auth/native/confirm',
  auth: 'session',
  body: nativeConfirmRequestSchema,
  response: nativeConfirmResponseSchema,
  errors: [
    NO_NATIVE_APP,
    NOT_DECLARED,
    {
      status: 409,
      code: 'session_changed',
      when: 'the browser is now signed in as somebody else, or in another organisation',
    },
    { status: 403, code: 'csrf_failed', when: "the request came from another site's page" },
    ...NOT_HANDED_ON,
    { status: 429, code: 'rate_limited', when: 'too many requests from one address' },
  ],
})

/**
 * `POST /auth/native/redeem` → 204: the native app trades its code and verifier for a session, which
 * arrives as the session cookie and never in a body. Any answer to a code, a refusal included, uses
 * it up. A request from another site's page is refused; a native client sends no `Origin`.
 */
export const redeemNativeSignInRoute = defineRoute({
  id: 'auth.native-redeem',
  method: 'POST',
  path: '/auth/native/redeem',
  auth: 'public',
  body: nativeRedeemRequestSchema,
  response: null,
  status: [204],
  cookies: { set: ['__Host-session'] },
  errors: [
    NO_NATIVE_APP,
    {
      status: 400,
      code: 'invalid_code',
      when: 'the code is unknown, used or expired, the verifier is not its own, or the browser has signed out since',
    },
    { status: 403, code: 'csrf_failed', when: "the request came from another site's page" },
    ...NOT_HANDED_ON,
    { status: 429, code: 'rate_limited', when: 'too many requests from one address' },
  ],
})

/** `GET /auth/providers`: the providers linked to the signed-in person. */
export const listLinkedProvidersRoute = defineRoute({
  id: 'auth.providers',
  method: 'GET',
  path: '/auth/providers',
  auth: 'session',
  response: linkedProvidersSchema,
})

/** `DELETE /auth/providers/:provider` → 204: unlink one. */
export const unlinkProviderRoute = defineRoute({
  id: 'auth.unlink-provider',
  method: 'DELETE',
  path: '/auth/providers/:provider',
  auth: 'session',
  response: null,
  status: [204],
  errors: [
    { status: 404, code: 'not_found', when: 'the provider is unknown or not linked to the person' },
  ],
})
