/**
 * `/auth` — sign-in, the session and the sign-in methods (`route:auth`).
 *
 * A sign-in route's cookies are part of its promise (`cookies`), and so is where a redirect sends
 * the browser (`redirect`: a path of the app, or another origin). The session routes take the
 * session cookie only (`auth: 'session'`): an API key is an `/api` credential.
 */
import { z } from 'zod'
import {
  authMethodsSchema,
  cliConfirmRequestSchema,
  cliConfirmResponseSchema,
  devLoginRequestSchema,
  linkedProvidersSchema,
  logoutResponseSchema,
  magicLinkRequestSchema,
  selectTenantRequestSchema,
  sessionResponseSchema,
} from '../auth'
import { defineRoute } from './contract'

const cli = cliConfirmRequestSchema.shape

/** The login cookie, by its deployed name. */
export const SESSION_COOKIE = '__Host-session'
/** The short-lived cookie an OAuth round trip carries its state in, by its deployed name. */
export const OAUTH_STATE_COOKIE = '__Host-oauth_state'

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
 * `GET /auth/session`: the signed-in person, the organisation they act in (or none), every
 * membership, the packed CASL rules (`permissions`) and the flags on there. A signed-out browser
 * gets the 401 every `session` route answers, which the UI reads as "not signed in".
 */
export const getSessionRoute = defineRoute({
  id: 'auth.session',
  method: 'GET',
  path: '/auth/session',
  auth: 'session',
  response: sessionResponseSchema,
})

/** `POST /auth/select-tenant`: act in another organisation; the answer is the new session. */
export const selectTenantRoute = defineRoute({
  id: 'auth.select-tenant',
  method: 'POST',
  path: '/auth/select-tenant',
  auth: 'session',
  body: selectTenantRequestSchema,
  response: sessionResponseSchema,
  errors: [
    { status: 403, code: 'forbidden', when: 'the person is not a member of the organisation' },
  ],
})

/**
 * `POST /auth/logout`: the session ends and its cookie is cleared — 204, or 200 with the URL the
 * browser visits to end the identity provider's session too.
 */
export const logoutRoute = defineRoute({
  id: 'auth.logout',
  method: 'POST',
  path: '/auth/logout',
  auth: 'public',
  response: logoutResponseSchema,
  status: [204, 200],
  cookies: { cleared: [SESSION_COOKIE] },
})

/** `GET /auth/methods`: the sign-in methods this deployment offers. Public: the login page's. */
export const getAuthMethodsRoute = defineRoute({
  id: 'auth.methods',
  method: 'GET',
  path: '/auth/methods',
  auth: 'public',
  response: authMethodsSchema,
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

/**
 * `POST /auth/dev-login`: sign in as any address, development only (the methods say whether it is
 * on). Writes the session cookie and answers the session. An address a unit requires single
 * sign-on for is refused, the method to use in `details.method`.
 */
export const devLoginRoute = defineRoute({
  id: 'auth.dev-login',
  method: 'POST',
  path: '/auth/dev-login',
  auth: 'public',
  body: devLoginRequestSchema,
  response: sessionResponseSchema,
  cookies: { set: [SESSION_COOKIE] },
  errors: [
    { status: 403, code: 'sso_required', when: 'a unit requires single sign-on for the address' },
  ],
})

/**
 * `POST /auth/magic-link/request` → 202 whatever the address (no account is revealed): the email,
 * when there is one to send, carries the link. Its body is not a promise; the caller reads none.
 */
export const requestMagicLinkRoute = defineRoute({
  id: 'auth.magic-link-request',
  method: 'POST',
  path: '/auth/magic-link/request',
  auth: 'public',
  body: magicLinkRequestSchema,
  response: null,
  status: [202],
})

/**
 * `GET /auth/:provider?returnUrl`: an OAuth or OIDC sign-in starts — a full-page navigation,
 * redirected to the provider with the round trip's state in its cookie. `link=1` attaches the
 * provider to the signed-in person instead. A provider this deployment has not configured is 404.
 */
export const startOAuthRoute = defineRoute({
  id: 'auth.oauth-start',
  method: 'GET',
  path: '/auth/:provider',
  auth: 'public',
  query: z.object({ returnUrl: z.string().optional(), link: z.string().optional() }),
  response: null,
  answer: 'redirect',
  redirect: 'external',
  status: [302],
  cookies: { set: [OAUTH_STATE_COOKIE] },
  errors: [
    { status: 404, code: 'not_found', when: 'the deployment has not configured the provider' },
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
