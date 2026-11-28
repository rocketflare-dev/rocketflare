/**
 * `/api/domain-grants` — which groups hold which role in which unit (an app domain or a plugin).
 *
 *   GET    /                    manage Group — every grantable unit (with `dependsOn`) + every grant
 *                               + each unit's `settings` (access mode and switch)
 *   PATCH  /:domain             manage Group — `{ access?, enabled? }`: who may open the unit
 *                               (`tenant` | `groups`), and the kill switch
 *   PUT    /:domain/:groupId    manage Group — create or change one grant `{ role }`
 *   DELETE /:domain/:groupId    manage Group — 404 `domain_grant_not_found` when there is none
 *
 * Administering grants is administering groups: admin+ throughout, and an admin cannot grant more
 * than they already hold (a grant tops out at `admin`). A grant raises the role of that group's
 * members inside ONE unit, for that unit's own subjects only; every core check keeps the tenant
 * role. A change reaches the people in the group on their next request (the session query reads
 * the grants), and `access.changed` tells their open tabs to refetch now. A change of mode or
 * switch reaches everyone in the organisation the same way.
 */
import {
  type DomainGrantListResponse,
  domainGrantParamsSchema,
  domainSettingsParamsSchema,
  setDomainGrantRequestSchema,
  updateDomainSettingsRequestSchema,
} from '@rocketflare/shared/domain-grants'
import { guardPermission } from '../middleware/permissions'
import { recordActivity } from '../services/activity'
import { recordAudit } from '../services/agents/audit'
import {
  assertGrantableUnit,
  grantableUnits,
  listDomainGrants,
  removeDomainGrant,
  setDomainGrant,
} from '../services/domain-grants'
import {
  isUnitOff,
  runUnitToggledHooks,
  setDomainSettings,
  unitSettingsView,
} from '../services/domain-settings'
import { membersOfGroups } from '../services/groups'
import { nudge, nudgeUsers, realtimeEvent } from '../services/realtime'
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
    settings: await unitSettingsView(db, tenantId),
  }
  return c.json(body)
})

domainGrantsRouter.patch(
  '/:domain',
  validate('param', domainSettingsParamsSchema),
  validate('json', updateDomainSettingsRequestSchema),
  async c => {
    const { db, tenantId, user, defer, realtime, logger } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'Group')
    const { domain } = c.req.valid('param')
    const change = c.req.valid('json')
    assertGrantableUnit(domain)
    // The change and its audit row commit together; the activity feed row may lag behind.
    const switched = await db.transaction(async tx => {
      const wasOff = await isUnitOff(tx, tenantId, domain)
      await setDomainSettings(tx, tenantId, domain, change, user.id)
      await recordAudit(tx, {
        tenantId,
        type: 'domain_settings.changed',
        actorUserId: user.id,
        domain,
        data: { ...change },
      })
      return change.enabled !== undefined && change.enabled === wasOff
    })
    // The switch moved: the unit drops what it serves outside the doors (its caches).
    if (switched) {
      defer(() =>
        runUnitToggledHooks(
          db,
          { tenantId, unitId: domain, enabled: change.enabled === true },
          c.env,
          logger
        )
      )
    }
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'domain_settings.changed',
        subjectType: 'Tenant',
        subjectId: tenantId,
        metadata: { domain, ...change },
      })
    )
    // Who may open the unit moved for everyone here: every open tab refetches its session.
    nudge(realtime, realtimeEvent('access.changed', tenantId))
    const settings = (await unitSettingsView(db, tenantId)).find(s => s.domain === domain)
    return c.json(settings)
  }
)

domainGrantsRouter.put(
  '/:domain/:groupId',
  validate('param', domainGrantParamsSchema),
  validate('json', setDomainGrantRequestSchema),
  async c => {
    const { db, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'Group')
    const { domain, groupId } = c.req.valid('param')
    const { role } = c.req.valid('json')
    const row = await db.transaction(async tx => {
      const grant = await setDomainGrant(tx, tenantId, {
        domain,
        groupId,
        role,
        grantedByUserId: user.id,
      })
      await recordAudit(tx, {
        tenantId,
        type: 'domain_grant.set',
        actorUserId: user.id,
        domain,
        data: { groupId, role },
      })
      return grant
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
    await db.transaction(async tx => {
      await removeDomainGrant(tx, tenantId, domain, groupId)
      await recordAudit(tx, {
        tenantId,
        type: 'domain_grant.removed',
        actorUserId: user.id,
        domain,
        data: { groupId },
      })
    })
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
