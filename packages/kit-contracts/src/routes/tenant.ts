/**
 * `/api/tenant` and `/api/tenants` — the caller's organisation, its settings, and creating another
 * (`route:tenant`).
 */
import { tenantSettingsSchema, updateTenantSettingsRequestSchema } from '../org/tenant-settings'
import {
  createTenantRequestSchema,
  deleteTenantRequestSchema,
  tenantSchema,
  updateTenantRequestSchema,
} from '../org/tenants'
import { defineRoute, MULTI_TENANT_ONLY } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }

/** `GET /api/tenant`: the organisation the session or API key acts in. Any member. */
export const getTenantRoute = defineRoute({
  id: 'tenant.get',
  method: 'GET',
  path: '/api/tenant',
  response: tenantSchema,
})

/** `PATCH /api/tenant`: rename it (or change its slug). Admin+. */
export const updateTenantRoute = defineRoute({
  id: 'tenant.update',
  method: 'PATCH',
  path: '/api/tenant',
  body: updateTenantRequestSchema,
  response: tenantSchema,
  errors: [ADMIN_ONLY],
})

/**
 * `DELETE /api/tenant` → 204: the owner deletes it, confirming with its slug (multi-tenant only).
 */
export const deleteTenantRoute = defineRoute({
  id: 'tenant.delete',
  method: 'DELETE',
  path: '/api/tenant',
  body: deleteTenantRequestSchema,
  response: null,
  status: [204],
  errors: [
    { status: 403, code: 'forbidden', when: 'the caller is not the owner' },
    MULTI_TENANT_ONLY,
    {
      status: 409,
      code: 'tenant_deletion_refused',
      when: "a unit's onTenantDeleting refused the deletion",
    },
    {
      status: 409,
      code: 'tenant_deletion_hook_failed',
      when: "a unit's onTenantDeleting threw or timed out (only a global admin may force it)",
    },
  ],
})

/** `GET /api/tenant/settings`: the organisation's settings. Any member. */
export const getTenantSettingsRoute = defineRoute({
  id: 'tenant.settings',
  method: 'GET',
  path: '/api/tenant/settings',
  response: tenantSettingsSchema,
})

/** `PATCH /api/tenant/settings`: change any of them. Admin+. */
export const updateTenantSettingsRoute = defineRoute({
  id: 'tenant.update-settings',
  method: 'PATCH',
  path: '/api/tenant/settings',
  body: updateTenantSettingsRequestSchema,
  response: tenantSettingsSchema,
  errors: [ADMIN_ONLY],
})

/**
 * `POST /api/tenants` → 201: a new organisation the caller owns (multi-tenant only); the caller
 * selects it next (`POST /auth/select-tenant`). A person's, so the session's: an API key acts only
 * in its own organisation.
 */
export const createTenantRoute = defineRoute({
  id: 'tenant.create',
  method: 'POST',
  path: '/api/tenants',
  body: createTenantRequestSchema,
  response: tenantSchema,
  status: [201],
  errors: [
    {
      status: 403,
      code: 'insufficient_scope',
      when: 'the credential is an API key, which acts only within its own organisation',
    },
    MULTI_TENANT_ONLY,
  ],
})
