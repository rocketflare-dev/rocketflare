// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/domain-grants.ts`. Do not edit: it is written from the kit's own file.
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
 * Thin: each handler validates, calls ONE service in `services/domain-grant-admin.ts` with the
 * caller's `auth` and the effects it needs (`audit` — the agents package's `recordAudit` —,
 * `defer`, `realtime`, and for a settings change the bindings its toggled hooks take), and
 * answers. It guards nothing itself: `manage Group` on the tenant role, the installed-unit and
 * same-tenant-group checks, the transactions and the nudges are the service's.
 */

import { recordAudit } from '@rocketflare/kit-agents/governance/audit'
import {
  domainGrantParamsSchema,
  domainSettingsParamsSchema,
  setDomainGrantRequestSchema,
  updateDomainSettingsRequestSchema,
} from '@rocketflare/kit-contracts/org/domain-grants'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  listDomainGrantsAs,
  removeDomainGrantAs,
  setDomainGrantAs,
  updateDomainSettingsAs,
} from '@rocketflare/kit-core/org/domain-grant-admin'

export const domainGrantsRouter = createRouter()

domainGrantsRouter.get('/', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await listDomainGrantsAs({ db, tenantId, auth, units: unitsOf(c) }))
})

domainGrantsRouter.patch(
  '/:domain',
  validate('param', domainSettingsParamsSchema),
  validate('json', updateDomainSettingsRequestSchema),
  async c => {
    const { db, tenantId, auth, defer, realtime, logger } = withAuthAndDb(c)
    const settings = await updateDomainSettingsAs(
      {
        db,
        tenantId,
        auth,
        units: unitsOf(c),
        audit: recordAudit,
        defer,
        realtime,
        platform: platformOf(c),
        env: c.env,
        logger,
      },
      c.req.valid('param').domain,
      c.req.valid('json')
    )
    return c.json(settings)
  }
)

domainGrantsRouter.put(
  '/:domain/:groupId',
  validate('param', domainGrantParamsSchema),
  validate('json', setDomainGrantRequestSchema),
  async c => {
    const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
    const row = await setDomainGrantAs(
      { db, tenantId, auth, units: unitsOf(c), audit: recordAudit, defer, realtime },
      { ...c.req.valid('param'), role: c.req.valid('json').role }
    )
    return c.json(row)
  }
)

domainGrantsRouter.delete(
  '/:domain/:groupId',
  validate('param', domainGrantParamsSchema),
  async c => {
    const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
    await removeDomainGrantAs(
      { db, tenantId, auth, units: unitsOf(c), audit: recordAudit, defer, realtime },
      c.req.valid('param')
    )
    return c.body(null, 204)
  }
)
