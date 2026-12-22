// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/integrations-callback.ts`. Do not edit: it is written from the kit's own file.
/**
 * `GET /api/integrations/callback`: where an outside service sends the browser back after a person
 * signed in to it, or an administrator consented, to connect an integration. A vendor registers this
 * exact URL with its app, so it is a public route beneath the authed `/api/integrations` mount,
 * registered before it (`api/index.ts`) with a per-IP limit.
 *
 * No session is demanded at the door because a failure must be a redirect, never a bare 401 in a
 * browser tab. The route proves the caller itself: the signed state (`completeConnectAs`) names the
 * organisation and the person, the session cookie must be that person's, and the ability to connect
 * is asked again. Every outcome, success or not, is a 302 to Settings carrying a code from a fixed
 * list (`finishCallback`): never a message, a stack or a secret. Thin: one service.
 */

import { reauthenticate } from '@rocketflare/kit-core/http/middleware/auth'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { makeDefer } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { finishCallback } from '@rocketflare/kit-integrations/callback'
import type { IntegrationUnit } from '@rocketflare/kit-integrations/registry'

export const integrationsCallbackRouter = createRouter()

integrationsCallbackRouter.get('/', async c => {
  const db = c.get('db')
  const cfg = c.get('config')
  const query = Object.fromEntries(
    Object.entries(c.req.query()).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )
  const auth = await reauthenticate(c, db)
  const scope = auth
    ? {
        db,
        cfg,
        auth,
        defer: makeDefer(c),
        jobs: platformOf(c).jobs,
        units: unitsOf(c) as readonly IntegrationUnit[],
      }
    : null
  return c.redirect(await finishCallback(scope, query, cfg), 302)
})
