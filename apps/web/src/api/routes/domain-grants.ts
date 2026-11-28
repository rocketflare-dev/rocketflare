/**
 * `/api/domain-grants` — which groups hold which role in which unit (an app domain or a plugin).
 *
 *   GET    /                    manage Group — every grantable unit (with `dependsOn`) + every grant
 *   PUT    /:domain/:groupId    manage Group — create or change one grant `{ role }`
 *   DELETE /:domain/:groupId    manage Group — 404 `domain_grant_not_found` when there is none
 *
 * Administering grants is administering groups: admin+ throughout, and an admin cannot grant more
 * than they already hold (a grant tops out at `admin`). A grant raises the role of that group's
 * members inside ONE unit, for that unit's own subjects only; every core check keeps the tenant
 * role. A change reaches the people in the group on their next request (the session query reads
 * the grants), and `access.changed` tells their open tabs to refetch now.
 */
import {
  type DomainGrantListResponse,
  domainGrantParamsSchema,
  setDomainGrantRequestSchema,
} from '@rocketflare/shared/domain-grants'
import { guardPermission } from '../middleware/permissions'
import { recordActivity } from '../services/activity'
import {
  grantableUnits,
  listDomainGrants,
  removeDomainGrant,
  setDomainGrant,
} from '../services/domain-grants'
import { membersOfGroups } from '../services/groups'
import { nudgeUsers, realtimeEvent } from '../services/realtime'
import type { AppContext } from '../types'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const domainGrantsRouter = createRouter()

/** What everyone in `groupId` may do inside one unit just moved: their tabs refetch the session. */
async function nudgeGrantChanged(c: AppContext, tenantId: string, groupId: string) {
  const { db, realtime } = withAuthAndDb(c)
  const userIds = await membersOfGroups(db, tenantId, [groupId])
  nudgeUsers(realtime, userIds, realtimeEvent('access.changed', tenantId))
}

domainGrantsRouter.get('/', async c => {
  const { db, tenantId } = withAuthAndDb(c)
  guardPermission(c, 'manage', 'Group')
  const body: DomainGrantListResponse = {
    units: grantableUnits(),
    items: await listDomainGrants(db, tenantId),
  }
  return c.json(body)
})

domainGrantsRouter.put(
  '/:domain/:groupId',
  validate('param', domainGrantParamsSchema),
  validate('json', setDomainGrantRequestSchema),
  async c => {
    const { db, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'Group')
    const { domain, groupId } = c.req.valid('param')
    const { role } = c.req.valid('json')
    const row = await setDomainGrant(db, tenantId, {
      domain,
      groupId,
      role,
      grantedByUserId: user.id,
    })
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'domain_grant.set',
        subjectType: 'Group',
        subjectId: groupId,
        metadata: { domain, role },
      })
    )
    await nudgeGrantChanged(c, tenantId, groupId)
    return c.json(row)
  }
)

domainGrantsRouter.delete(
  '/:domain/:groupId',
  validate('param', domainGrantParamsSchema),
  async c => {
    const { db, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'Group')
    const { domain, groupId } = c.req.valid('param')
    await removeDomainGrant(db, tenantId, domain, groupId)
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'domain_grant.removed',
        subjectType: 'Group',
        subjectId: groupId,
        metadata: { domain },
      })
    )
    await nudgeGrantChanged(c, tenantId, groupId)
    return c.body(null, 204)
  }
)
