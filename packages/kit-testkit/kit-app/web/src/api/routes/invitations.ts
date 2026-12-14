// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/invitations.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/invitations`: pending list (read), create / bulk / resend / revoke (`manage
 * Invitation`), plus the tenant-free `GET /pending` — invitations addressed to MY email across
 * tenants (the login-prologue banner; a session only — an API key gets 403 `insufficient_scope`).
 * The public token routes live in `invite.ts`.
 *
 * Thin: each handler validates, calls ONE service in `services/invitation-admin.ts` with the
 * caller's `auth` and the raw path id, and answers. The CASL action, the id's shape, the tenant,
 * who may issue which role, the email job, the activity rows and the nudges are the service's.
 */

import {
  bulkInviteRequestSchemaFor,
  inviteMemberRequestSchemaFor,
  type TenantRole,
} from '@rocketflare/kit-contracts/org/tenants'
import { paginationQuerySchema } from '@rocketflare/kit-contracts/pagination'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { requestRoleContracts } from '@rocketflare/kit-core/http/middleware/units'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAccountAuth, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import { validate, validateFor } from '@rocketflare/kit-core/http/validate'
import {
  bulkInviteAs,
  inviteMemberAs,
  listInvitationsAs,
  listMyPendingInvitations,
  resendInvitationAs,
  revokeInvitationAs,
} from '@rocketflare/kit-core/org/invitation-admin'
import type { z } from 'zod'

export const invitationsRouter = createRouter()

// Tenant-free, before `/:id` so "pending" is never parsed as an id.
invitationsRouter.get('/pending', async c => {
  const { db, auth } = withAccountAuth(c)
  const { items } = await listMyPendingInvitations({ db, auth })
  return c.json({ items })
})

invitationsRouter.get('/', validate('query', paginationQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listInvitationsAs({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})

/** The roles this app's invitations may give (its role contracts, as the request's matrix carries them). */
const assignableOf = (c: AppContext) =>
  requestRoleContracts(c).assignableRoleSchema as z.ZodType<TenantRole>

invitationsRouter.post(
  '/',
  validateFor('json', c => inviteMemberRequestSchemaFor(assignableOf(c))),
  async c => {
    const { db, cfg, logger, tenantId, auth, defer, realtime } = withAuthAndDb(c)
    const deps = { db, cfg, logger, jobs: platformOf(c).jobs, tenantId, auth, defer, realtime }
    return c.json(await inviteMemberAs(deps, c.req.valid('json')), 201)
  }
)

invitationsRouter.post(
  '/bulk',
  validateFor('json', c => bulkInviteRequestSchemaFor(assignableOf(c))),
  async c => {
    const { db, cfg, logger, tenantId, auth, defer } = withAuthAndDb(c)
    const deps = { db, cfg, logger, jobs: platformOf(c).jobs, tenantId, auth, defer }
    return c.json({ results: await bulkInviteAs(deps, c.req.valid('json')) })
  }
)

invitationsRouter.post('/:id/resend', async c => {
  const { db, cfg, logger, tenantId, auth, defer } = withAuthAndDb(c)
  const deps = { db, cfg, logger, jobs: platformOf(c).jobs, tenantId, auth, defer }
  return c.json(await resendInvitationAs(deps, c.req.param('id')))
})

invitationsRouter.delete('/:id', async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  await revokeInvitationAs({ db, tenantId, auth, defer, realtime }, c.req.param('id'))
  return c.body(null, 204)
})
