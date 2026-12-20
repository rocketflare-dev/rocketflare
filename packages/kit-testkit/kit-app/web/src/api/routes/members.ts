// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/members.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/members`: list (every member may read; `support` rows included), role change and
 * removal (`manage TenantMember`, with the ownership invariants enforced in services/members.ts).
 * `PUT /:userId/groups` replaces one member's groups wholesale (`manage Group`) — the People
 * page's "Edit groups", and the one place membership is edited from the person rather than from
 * the group.
 *
 * Thin: each handler validates, calls ONE service with the caller's `auth` and the raw path id,
 * and answers. The CASL action, the id's shape, the tenant, the ownership invariants, the activity
 * rows and the nudges are the service's (`services/members.ts`, `services/group-admin.ts`).
 */

import { setMemberGroupsRequestSchema } from '@rocketflare/kit-contracts/org/groups'
import {
  type TenantRole,
  updateMemberRoleRequestSchemaFor,
} from '@rocketflare/kit-contracts/org/tenants'
import type { RouteResponse } from '@rocketflare/kit-contracts/routes/contract'
import { listMembersRoute } from '@rocketflare/kit-contracts/routes/members'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { requestRoleContracts, unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate, validateFor } from '@rocketflare/kit-core/http/validate'
import { setMemberGroupsAs } from '@rocketflare/kit-core/org/group-admin'
import { changeMemberRole, listMembers, removeMember } from '@rocketflare/kit-core/org/members'
import type { z } from 'zod'

export const membersRouter = createRouter()

// The route contract the CLI and the UI call (`@rocketflare/shared/routes/members`): its query
// schema validates, its response types the answer.
membersRouter.get('/', validate('query', listMembersRoute.query), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listMembers({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query) satisfies RouteResponse<typeof listMembersRoute>)
})

membersRouter.patch(
  '/:userId',
  validateFor('json', c =>
    updateMemberRoleRequestSchemaFor(
      requestRoleContracts(c).assignableRoleSchema as z.ZodType<TenantRole>
    )
  ),
  async c => {
    const { db, cfg, tenantId, auth, realtime } = withAuthAndDb(c)
    const membership = await changeMemberRole(db, {
      tenantId,
      targetUserId: c.req.param('userId'),
      role: c.req.valid('json').role,
      actor: auth,
      realtime,
      maxOwnedTenants: cfg.MAX_OWNED_TENANTS_PER_USER,
    })
    return c.json({ userId: membership.userId, role: membership.role })
  }
)

membersRouter.delete('/:userId', async c => {
  const { db, cfg, logger, tenantId, auth, realtime } = withAuthAndDb(c)
  await removeMember(db, {
    tenantId,
    targetUserId: c.req.param('userId'),
    actor: auth,
    units: unitsOf(c),
    after: { platform: platformOf(c), config: cfg, logger },
    realtime,
  })
  return c.body(null, 204)
})

membersRouter.put('/:userId/groups', validate('json', setMemberGroupsRequestSchema), async c => {
  const { db, tenantId, auth, realtime, defer } = withAuthAndDb(c)
  const { items } = await setMemberGroupsAs(
    { db, tenantId, auth, defer, realtime },
    c.req.param('userId'),
    c.req.valid('json').groupIds
  )
  return c.json({ items })
})
