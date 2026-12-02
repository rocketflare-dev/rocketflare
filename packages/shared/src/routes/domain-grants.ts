/**
 * `/api/domain-grants` — which group holds which role in which domain or plugin, and who may open
 * each (`route:domain-grants`). Admin+.
 */
import {
  domainGrantListResponseSchema,
  domainGrantParamsSchema,
  domainGrantSchema,
  domainSettingsParamsSchema,
  domainSettingsSchema,
  setDomainGrantRequestSchema,
  updateDomainSettingsRequestSchema,
} from '../domain-grants'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }

/** `GET /api/domain-grants`: every grant of the organisation, and each unit's settings. */
export const listDomainGrantsRoute = defineRoute({
  id: 'domain-grants.list',
  method: 'GET',
  path: '/api/domain-grants',
  response: domainGrantListResponseSchema,
  errors: [ADMIN_ONLY],
})

/** `PUT /api/domain-grants/:domain/:groupId`: grant a group a role in a unit, or change it. */
export const setDomainGrantRoute = defineRoute({
  id: 'domain-grants.set',
  method: 'PUT',
  path: '/api/domain-grants/:domain/:groupId',
  params: domainGrantParamsSchema,
  body: setDomainGrantRequestSchema,
  response: domainGrantSchema,
  errors: [
    ADMIN_ONLY,
    {
      status: 404,
      code: 'not_found',
      when: 'no installed unit or no group of the organisation has the id',
    },
  ],
})

/** `DELETE /api/domain-grants/:domain/:groupId` → 204. */
export const removeDomainGrantRoute = defineRoute({
  id: 'domain-grants.remove',
  method: 'DELETE',
  path: '/api/domain-grants/:domain/:groupId',
  params: domainGrantParamsSchema,
  response: null,
  status: [204],
  errors: [ADMIN_ONLY],
})

/** `PATCH /api/domain-grants/:domain`: who may open a unit, or its switch; the answer is its settings. */
export const updateDomainSettingsRoute = defineRoute({
  id: 'domain-grants.update-settings',
  method: 'PATCH',
  path: '/api/domain-grants/:domain',
  params: domainSettingsParamsSchema,
  body: updateDomainSettingsRequestSchema,
  response: domainSettingsSchema,
  errors: [ADMIN_ONLY, { status: 404, code: 'not_found', when: 'no installed unit has the id' }],
})
