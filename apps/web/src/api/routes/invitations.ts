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
import { paginationQuerySchema } from '@rocketflare/shared/pagination'
import { bulkInviteRequestSchema, inviteMemberRequestSchema } from '@rocketflare/shared/tenants'
import { platformOf } from '../middleware/platform'
import {
  bulkInviteAs,
  inviteMemberAs,
  listInvitationsAs,
  listMyPendingInvitations,
  resendInvitationAs,
  revokeInvitationAs,
} from '../services/invitation-admin'
import { paginated } from '../utils/routes/pagination'
import { withAccountAuth, withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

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

invitationsRouter.post('/', validate('json', inviteMemberRequestSchema), async c => {
  const { db, cfg, logger, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const deps = { db, cfg, logger, jobs: platformOf(c).jobs, tenantId, auth, defer, realtime }
  return c.json(await inviteMemberAs(deps, c.req.valid('json')), 201)
})

invitationsRouter.post('/bulk', validate('json', bulkInviteRequestSchema), async c => {
  const { db, cfg, logger, tenantId, auth, defer } = withAuthAndDb(c)
  const deps = { db, cfg, logger, jobs: platformOf(c).jobs, tenantId, auth, defer }
  return c.json({ results: await bulkInviteAs(deps, c.req.valid('json')) })
})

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
