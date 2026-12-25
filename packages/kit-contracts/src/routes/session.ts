/**
 * `/auth` — the session, signing in and signing out (`route:auth`, with `routes/auth`). Apart
 * from the rest of the area because the app's first page calls these: a bundle that starts with
 * them keeps none of the account routes.
 *
 * A sign-in route's cookies are part of its promise (`cookies`), and so is where a redirect sends
 * the browser (`redirect`: a path of the app, or another origin). The session routes take the
 * session cookie only (`auth: 'session'`): an API key is an `/api` credential.
 */
import { z } from 'zod'
import {
  authMethodsSchema,
  devLoginRequestSchema,
  logoutResponseSchema,
  magicLinkRequestSchema,
  selectTenantRequestSchema,
  sessionResponseSchema,
} from '../identity/auth'
import { defineRoute, MULTI_TENANT_ONLY } from './contract'

/** The login cookie, by its deployed name. */
export const SESSION_COOKIE = '__Host-session'

/** The short-lived cookie an OAuth round trip carries its state in, by its deployed name. */
export const OAUTH_STATE_COOKIE = '__Host-oauth_state'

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

/**
 * `POST /auth/select-tenant`: act in another organisation; the answer is the new session
 * (multi-tenant only).
 */
export const selectTenantRoute = defineRoute({
  id: 'auth.select-tenant',
  method: 'POST',
  path: '/auth/select-tenant',
  auth: 'session',
  body: selectTenantRequestSchema,
  response: sessionResponseSchema,
  errors: [
    { status: 403, code: 'forbidden', when: 'the person is not a member of the organisation' },
    MULTI_TENANT_ONLY,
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

/**
 * `POST /auth/logout/everywhere`: every session the signed-in person has ends, this one included, in
 * every browser and native app. Answers as `logoutRoute`. API keys and connected AI clients stay.
 */
export const logoutEverywhereRoute = defineRoute({
  id: 'auth.logout-everywhere',
  method: 'POST',
  path: '/auth/logout/everywhere',
  auth: 'session',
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
