// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/groups.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/groups` — group types, groups and their membership.
 *
 *   GET    /types                      manage Group
 *   POST   /types                      manage Group
 *   PATCH  /types/:id                  manage Group
 *   DELETE /types/:id[?force=1]        manage Group — 409 `group_in_use` while it still grants
 *   GET    /            ?typeId=       manage Group
 *   POST   /                           manage Group
 *   GET    /:id                        manage Group — with members
 *   PATCH  /:id                        manage Group
 *   DELETE /:id[?force=1]              manage Group — 409 `group_in_use` while it still grants
 *   POST   /:id/members { userIds }    manage Group — every id must already be a tenant member
 *   DELETE /:id/members/:userId        manage Group
 *   GET    /mine                       any member — what the caller belongs to
 *
 * Thin: each handler validates, calls ONE service in `services/group-admin.ts` with the caller's
 * `auth` (its CASL `ability` included) and the raw path id, and answers. It guards nothing itself:
 * the action, the id's shape, the tenant, the in-use refusal (forcing narrows content, never opens
 * it), the activity rows and the realtime nudges are the service's.
 */
import {
  addGroupMembersRequestSchema,
  createGroupRequestSchema,
  createGroupTypeRequestSchema,
  groupListQuerySchema,
  updateGroupRequestSchema,
  updateGroupTypeRequestSchema,
} from '@rocketflare/kit-contracts/org/groups'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  addGroupMembersAs,
  createGroupAs,
  createGroupTypeAs,
  deleteGroupAs,
  deleteGroupTypeAs,
  getGroupAs,
  listGroupsAs,
  listGroupTypesAs,
  listMyGroups,
  removeGroupMemberAs,
  updateGroupAs,
  updateGroupTypeAs,
} from '@rocketflare/kit-core/org/group-admin'

export const groupsRouter = createRouter()

// ---- Mine (every member) ------------------------------------------------------------------

groupsRouter.get('/mine', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { items } = await listMyGroups({ db, tenantId, auth })
  return c.json({ items })
})

// ---- Group types --------------------------------------------------------------------------

groupsRouter.get('/types', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { items } = await listGroupTypesAs({ db, tenantId, auth })
  return c.json({ items })
})

groupsRouter.post('/types', validate('json', createGroupTypeRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const row = await createGroupTypeAs({ db, tenantId, auth, defer, realtime }, c.req.valid('json'))
  return c.json(row, 201)
})

groupsRouter.patch('/types/:id', validate('json', updateGroupTypeRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const row = await updateGroupTypeAs(
    { db, tenantId, auth, defer, realtime },
    c.req.param('id'),
    c.req.valid('json')
  )
  return c.json(row)
})

groupsRouter.delete('/types/:id', async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  await deleteGroupTypeAs(
    { db, units: unitsOf(c), tenantId, auth, defer, realtime },
    c.req.param('id'),
    {
      force: c.req.query('force') === '1',
    }
  )
  return c.body(null, 204)
})

// ---- Groups -------------------------------------------------------------------------------

groupsRouter.get('/', validate('query', groupListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { items } = await listGroupsAs({ db, tenantId, auth }, c.req.valid('query'))
  return c.json({ items })
})

groupsRouter.post('/', validate('json', createGroupRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const row = await createGroupAs({ db, tenantId, auth, defer, realtime }, c.req.valid('json'))
  return c.json(row, 201)
})

groupsRouter.get('/:id', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getGroupAs({ db, tenantId, auth }, c.req.param('id')))
})

groupsRouter.patch('/:id', validate('json', updateGroupRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const row = await updateGroupAs(
    { db, tenantId, auth, defer, realtime },
    c.req.param('id'),
    c.req.valid('json')
  )
  return c.json(row)
})

groupsRouter.delete('/:id', async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  await deleteGroupAs(
    { db, units: unitsOf(c), tenantId, auth, defer, realtime },
    c.req.param('id'),
    {
      force: c.req.query('force') === '1',
    }
  )
  return c.body(null, 204)
})

// ---- Membership ---------------------------------------------------------------------------

groupsRouter.post('/:id/members', validate('json', addGroupMembersRequestSchema), async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const group = await addGroupMembersAs(
    { db, tenantId, auth, defer, realtime },
    c.req.param('id'),
    c.req.valid('json').userIds
  )
  return c.json(group)
})

groupsRouter.delete('/:id/members/:userId', async c => {
  const { db, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  await removeGroupMemberAs(
    { db, tenantId, auth, defer, realtime },
    c.req.param('id'),
    c.req.param('userId')
  )
  return c.body(null, 204)
})
