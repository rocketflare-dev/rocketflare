/**
 * `/auth` — sign-in routes a sealed client sends a person to (`route:auth`).
 */
import { z } from 'zod'
import { cliConfirmRequestSchema } from '../auth'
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
  status: [302],
  errors: [
    {
      status: 400,
      code: 'invalid_redirect_uri',
      when: 'redirect_uri is not http://127.0.0.1:<port>/callback or http://localhost:<port>/callback',
    },
  ],
})
