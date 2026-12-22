/**
 * `/api/admin` — the global admin console (`route:admin`): access requests, organisations, people
 * and feature flags. A global admin's session cookie only (`auth: 'session'`): no API key, of any
 * organisation, reaches it. Anyone else signed in is refused with the 403 each route declares.
 *
 * The flag routes embed the app's flag keys, so their schemas are functions of its contracts.
 */

import {
  adminTenantDetailSchema,
  adminTenantListItemSchema,
  adminTenantListQuerySchema,
  adminUserDetailSchema,
  adminUserListItemSchema,
  adminUserListQuerySchema,
  blockUserRequestSchema,
  setGlobalAdminRequestSchema,
  setTenantExternalOrgRequestSchema,
  suspendTenantRequestSchema,
} from '../admin'
import {
  accessRequestListQuerySchema,
  accessRequestSchema,
  decideAccessRequestSchemaFor,
} from '../identity/access-requests'
import { sessionResponseSchema } from '../identity/auth'
import { adminIntegrationCountsSchema } from '../integrations'
import { adminDeleteTenantRequestSchema } from '../org/tenants'
import { paginatedResponse } from '../pagination'
import type { KitContractsSlice } from '../registry/contracts'
import {
  setTenantOverrideRequestSchema,
  updateFeatureFlagRequestSchema,
} from '../registry/features'
import { defineRoute, MULTI_TENANT_ONLY } from './contract'

/** The app's role contracts: what a request may give. */
type Roles = KitContractsSlice<'roles'>

const GLOBAL_ADMIN_ONLY = {
  status: 403,
  code: 'forbidden',
  when: 'the signed-in person is not a global admin',
}
const NO_SUCH_TENANT = { status: 404, code: 'not_found', when: 'no organisation has the id' }
const NO_SUCH_USER = { status: 404, code: 'not_found', when: 'no person has the id' }

// ---- Access requests ----------------------------------------------------------------------

/** `GET /api/admin/access-requests?status&q&page&pageSize`, newest first. */
export const listAccessRequestsRoute = defineRoute({
  id: 'admin.access-requests',
  method: 'GET',
  path: '/api/admin/access-requests',
  auth: 'session',
  query: accessRequestListQuerySchema,
  response: paginatedResponse(accessRequestSchema),
  errors: [GLOBAL_ADMIN_ONLY],
})

/** `POST /api/admin/access-requests/:id/decide`: approve (into an organisation) or reject. */
export const decideAccessRequestRoute = defineRoute({
  id: 'admin.decide-access-request',
  method: 'POST',
  path: '/api/admin/access-requests/:id/decide',
  auth: 'session',
  body: ({ roles }: Roles) => decideAccessRequestSchemaFor(roles.assignableRoleSchema),
  response: accessRequestSchema,
  errors: [
    GLOBAL_ADMIN_ONLY,
    { status: 404, code: 'not_found', when: 'no access request has the id' },
  ],
})

// ---- Organisations ------------------------------------------------------------------------

/** `GET /api/admin/tenants?q&status&page&pageSize`. */
export const listAdminTenantsRoute = defineRoute({
  id: 'admin.tenants',
  method: 'GET',
  path: '/api/admin/tenants',
  auth: 'session',
  query: adminTenantListQuerySchema,
  response: paginatedResponse(adminTenantListItemSchema),
  errors: [GLOBAL_ADMIN_ONLY],
})

/** `GET /api/admin/tenants/:id`: one organisation and its people. */
export const getAdminTenantRoute = defineRoute({
  id: 'admin.tenant',
  method: 'GET',
  path: '/api/admin/tenants/:id',
  auth: 'session',
  response: adminTenantDetailSchema,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_TENANT],
})

/** `POST /api/admin/tenants/:id/suspend`: suspend or reinstate; the caller reads no body. */
export const suspendTenantRoute = defineRoute({
  id: 'admin.suspend-tenant',
  method: 'POST',
  path: '/api/admin/tenants/:id/suspend',
  auth: 'session',
  body: suspendTenantRequestSchema,
  response: null,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_TENANT],
})

/**
 * `DELETE /api/admin/tenants/:id` → 204, confirmed with its slug. A unit's `onTenantDeleting` may
 * stop it: a refusal is final; a failed hook is skipped when the body says `force: true`.
 */
export const deleteAdminTenantRoute = defineRoute({
  id: 'admin.delete-tenant',
  method: 'DELETE',
  path: '/api/admin/tenants/:id',
  auth: 'session',
  body: adminDeleteTenantRequestSchema,
  response: null,
  status: [204],
  errors: [
    GLOBAL_ADMIN_ONLY,
    NO_SUCH_TENANT,
    MULTI_TENANT_ONLY,
    {
      status: 409,
      code: 'tenant_deletion_refused',
      when: "a unit's onTenantDeleting refused the deletion; force does not reach it",
    },
    {
      status: 409,
      code: 'tenant_deletion_hook_failed',
      when: "a unit's onTenantDeleting threw or timed out, and force was not set",
    },
  ],
})

/** `PUT /api/admin/tenants/:id/external-org`: bind it to an identity provider's organisation. */
export const setTenantExternalOrgRoute = defineRoute({
  id: 'admin.external-org',
  method: 'PUT',
  path: '/api/admin/tenants/:id/external-org',
  auth: 'session',
  body: setTenantExternalOrgRequestSchema,
  response: null,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_TENANT, MULTI_TENANT_ONLY],
})

/** `POST /api/admin/tenants/:id/support/enter`: act in it as `support`; the new session. */
export const enterSupportRoute = defineRoute({
  id: 'admin.support-enter',
  method: 'POST',
  path: '/api/admin/tenants/:id/support/enter',
  auth: 'session',
  response: sessionResponseSchema,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_TENANT],
})

/** `POST /api/admin/tenants/:id/support/leave`: end the support membership; the new session. */
export const leaveSupportRoute = defineRoute({
  id: 'admin.support-leave',
  method: 'POST',
  path: '/api/admin/tenants/:id/support/leave',
  auth: 'session',
  response: sessionResponseSchema,
  errors: [GLOBAL_ADMIN_ONLY],
})

// ---- People -------------------------------------------------------------------------------

/** `GET /api/admin/users?q&filter&page&pageSize`. */
export const listAdminUsersRoute = defineRoute({
  id: 'admin.users',
  method: 'GET',
  path: '/api/admin/users',
  auth: 'session',
  query: adminUserListQuerySchema,
  response: paginatedResponse(adminUserListItemSchema),
  errors: [GLOBAL_ADMIN_ONLY],
})

/** `GET /api/admin/users/:id`: one person and their memberships. */
export const getAdminUserRoute = defineRoute({
  id: 'admin.user',
  method: 'GET',
  path: '/api/admin/users/:id',
  auth: 'session',
  response: adminUserDetailSchema,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_USER],
})

/** `POST /api/admin/users/:id/global-admin`: grant or take the flag; the caller reads no body. */
export const setGlobalAdminRoute = defineRoute({
  id: 'admin.global-admin',
  method: 'POST',
  path: '/api/admin/users/:id/global-admin',
  auth: 'session',
  body: setGlobalAdminRequestSchema,
  response: null,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_USER],
})

/** `POST /api/admin/users/:id/block`: block or unblock; the caller reads no body. */
export const blockUserRoute = defineRoute({
  id: 'admin.block-user',
  method: 'POST',
  path: '/api/admin/users/:id/block',
  auth: 'session',
  body: blockUserRequestSchema,
  response: null,
  errors: [GLOBAL_ADMIN_ONLY, NO_SUCH_USER],
})

// ---- Feature flags ------------------------------------------------------------------------

/** `GET /api/admin/feature-flags`: every flag the app declares, with its platform state. */
export const listFeatureFlagsRoute = defineRoute({
  id: 'admin.feature-flags',
  method: 'GET',
  path: '/api/admin/feature-flags',
  auth: 'session',
  response: ({ features }: KitContractsSlice<'features'>) => features.featureFlagListResponseSchema,
  errors: [GLOBAL_ADMIN_ONLY],
})

/** `PATCH /api/admin/feature-flags/:key`: its state or rollout; the answer is the flag. */
export const updateFeatureFlagRoute = defineRoute({
  id: 'admin.update-feature-flag',
  method: 'PATCH',
  path: '/api/admin/feature-flags/:key',
  auth: 'session',
  body: updateFeatureFlagRequestSchema,
  response: ({ features }: KitContractsSlice<'features'>) => features.featureFlagSchema,
  errors: [GLOBAL_ADMIN_ONLY, { status: 404, code: 'not_found', when: 'no flag has the key' }],
})

/** `GET /api/admin/feature-flags/:key/overrides`: the organisations it is set for. */
export const listFlagOverridesRoute = defineRoute({
  id: 'admin.flag-overrides',
  method: 'GET',
  path: '/api/admin/feature-flags/:key/overrides',
  auth: 'session',
  response: ({ features }: KitContractsSlice<'features'>) =>
    features.tenantFeatureOverrideListResponseSchema,
  errors: [GLOBAL_ADMIN_ONLY, MULTI_TENANT_ONLY],
})

/** `PUT /api/admin/feature-flags/:key/overrides/:tenantId` → 204: on or off for one organisation. */
export const setTenantOverrideRoute = defineRoute({
  id: 'admin.set-flag-override',
  method: 'PUT',
  path: '/api/admin/feature-flags/:key/overrides/:tenantId',
  auth: 'session',
  body: setTenantOverrideRequestSchema,
  response: null,
  status: [204],
  errors: [GLOBAL_ADMIN_ONLY, MULTI_TENANT_ONLY],
})

/** `DELETE /api/admin/feature-flags/:key/overrides/:tenantId` → 204: back to the platform state. */
export const clearTenantOverrideRoute = defineRoute({
  id: 'admin.clear-flag-override',
  method: 'DELETE',
  path: '/api/admin/feature-flags/:key/overrides/:tenantId',
  auth: 'session',
  response: null,
  status: [204],
  errors: [GLOBAL_ADMIN_ONLY, MULTI_TENANT_ONLY],
})

// ---- Integrations --------------------------------------------------------------------------

/** `GET /api/admin/integrations`: connections by state for each integration, across organisations. Counts and ids only. */
export const adminIntegrationCountsRoute = defineRoute({
  id: 'admin.integrations',
  method: 'GET',
  path: '/api/admin/integrations',
  auth: 'session',
  response: adminIntegrationCountsSchema,
  errors: [GLOBAL_ADMIN_ONLY],
})
