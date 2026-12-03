/**
 * `/auth` — sign-in, the session, the sign-in methods, the CLI's sign-in and linked providers
 * (`route:auth`). The session and sign-in routes, which the app's first page calls, are
 * `routes/session`.
 *
 * A sign-in route's cookies are part of its promise (`cookies`), and so is where a redirect sends
 * the browser (`redirect`: a path of the app, or another origin). The session routes take the
 * session cookie only (`auth: 'session'`): an API key is an `/api` credential.
 */
import { z } from 'zod'
import { cliConfirmRequestSchema, cliConfirmResponseSchema } from '../identity/auth'
import { linkedProvidersSchema } from '../identity/linked-providers'
import { defineRoute } from './contract'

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
