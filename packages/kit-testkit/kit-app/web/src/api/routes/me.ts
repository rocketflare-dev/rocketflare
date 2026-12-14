// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/me.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/me`: the signed-in user's profile and per-tenant preferences. Profile belongs to the
 * PERSON (`users`), preferences to the person-in-this-tenant (`tenant_user_settings`).
 *
 * Thin: each handler is one `services/profile.ts` call with the caller's `auth`; every query names
 * the caller, never an id from the request.
 */
import {
  updateProfileRequestSchema,
  updateTenantUserSettingsRequestSchema,
} from '@rocketflare/kit-contracts/identity/user-settings'
import { withAuth, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  getMyPreferences,
  getMyProfile,
  updateMyPreferences,
  updateMyProfile,
} from '@rocketflare/kit-core/identity/profile'

export const meRouter = createRouter()

meRouter.get('/', async c => {
  const { db, auth } = withAuth(c)
  return c.json(await getMyProfile({ db, auth }))
})

meRouter.patch('/', validate('json', updateProfileRequestSchema), async c => {
  const { db, auth } = withAuth(c)
  return c.json(await updateMyProfile({ db, auth }, c.req.valid('json')))
})

meRouter.get('/preferences', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getMyPreferences({ db, tenantId, auth }))
})

meRouter.patch('/preferences', validate('json', updateTenantUserSettingsRequestSchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await updateMyPreferences({ db, tenantId, auth }, c.req.valid('json').preferences))
})
