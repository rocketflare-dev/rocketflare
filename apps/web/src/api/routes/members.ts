/**
 * `/api/members`: list (every member may read; `support` rows included), role change and
 * removal (`manage TenantMember`, with the ownership invariants enforced in services/members.ts).
 * `PUT /:userId/groups` replaces one member's groups wholesale (`manage Group`) — the People
 * page's "Edit groups", and the one place membership is edited from the person rather than from
 * the group. That handler is thin: `setMemberGroupsAs` (`services/group-admin.ts`) asserts
 * `manage Group` and owns the checks, the activity row and the nudges.
 */

import { setMemberGroupsRequestSchema } from '@rocketflare/shared/groups'
import { paginationQuerySchema } from '@rocketflare/shared/pagination'
import { updateMemberRoleRequestSchema } from '@rocketflare/shared/tenants'
import { guardPermission } from '../middleware/permissions'
import { setMemberGroupsAs } from '../services/group-admin'
import { changeMemberRole, listMembers, removeMember } from '../services/members'
import { paginated } from '../utils/routes/pagination'
import { uuidParam, withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const membersRouter = createRouter()

membersRouter.get('/', validate('query', paginationQuerySchema), async c => {
  const { db, tenantId } = withAuthAndDb(c)
  guardPermission(c, 'read', 'TenantMember')
  const query = c.req.valid('query')
  const { items, total } = await listMembers(db, tenantId, query)
  return c.json(paginated(items, total, query))
})

membersRouter.patch('/:userId', validate('json', updateMemberRoleRequestSchema), async c => {
  const { db, cfg, tenantId, auth, realtime } = withAuthAndDb(c)
  guardPermission(c, 'manage', 'TenantMember')
  const membership = await changeMemberRole(db, {
    tenantId,
    targetUserId: uuidParam(c, 'userId'),
    role: c.req.valid('json').role,
    actor: auth,
    realtime,
    maxOwnedTenants: cfg.MAX_OWNED_TENANTS_PER_USER,
  })
  return c.json({ userId: membership.userId, role: membership.role })
})

membersRouter.delete('/:userId', async c => {
  const { db, tenantId, auth, realtime } = withAuthAndDb(c)
  guardPermission(c, 'manage', 'TenantMember')
  await removeMember(db, {
    tenantId,
    targetUserId: uuidParam(c, 'userId'),
    actor: auth,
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
