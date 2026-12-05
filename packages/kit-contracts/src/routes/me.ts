/**
 * `/api/me` — the signed-in person and their preferences in this organisation (`route:me`).
 */
import { userSchema } from '../identity/auth'
import {
  meResponseSchema,
  tenantUserSettingsSchema,
  updateProfileRequestSchema,
  updateTenantUserSettingsRequestSchema,
} from '../identity/user-settings'
import { defineRoute } from './contract'

/** `GET /api/me`: the person the session or API key belongs to, with their preferences. */
export const getMeRoute = defineRoute({
  id: 'me.get',
  method: 'GET',
  path: '/api/me',
  response: meResponseSchema,
})

/** `PATCH /api/me`: their name or avatar; the answer is the person. */
export const updateMeRoute = defineRoute({
  id: 'me.update',
  method: 'PATCH',
  path: '/api/me',
  body: updateProfileRequestSchema,
  response: userSchema,
})

/** `GET /api/me/preferences`: their preferences in the organisation they act in. */
export const getPreferencesRoute = defineRoute({
  id: 'me.preferences',
  method: 'GET',
  path: '/api/me/preferences',
  response: tenantUserSettingsSchema,
})

/** `PATCH /api/me/preferences`: change them; the answer is the whole set. */
export const updatePreferencesRoute = defineRoute({
  id: 'me.update-preferences',
  method: 'PATCH',
  path: '/api/me/preferences',
  body: updateTenantUserSettingsRequestSchema,
  response: tenantUserSettingsSchema,
})
