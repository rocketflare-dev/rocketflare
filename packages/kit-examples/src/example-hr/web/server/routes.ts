/**
 * `/api/example-hr` — leave requests: list, create, decide. Mounted behind the domain's flag
 * (`index.ts`). Approving emits `example-hr.leave.approved`, which `example-sales` handles.
 * `POST /policies` puts a policy into HR's knowledge collection (`domain: 'example-hr'`).
 */

import {
  type CreateHrPolicy,
  type CreateLeaveRequest,
  createHrPolicySchema,
  createLeaveRequestSchema,
  type DecideLeaveRequest,
  decideLeaveRequestSchema,
  EXAMPLE_HR_ID,
  EXAMPLE_HR_LEAVE_ENTITY,
  EXAMPLE_HR_POLICY_SOURCE,
  EXAMPLE_LEAVE_APPROVED_EVENT,
  EXAMPLE_LEAVE_SUBJECT,
  type LeaveRequestListQuery,
  leaveRequestListQuerySchema,
} from '@rocketflare/kit-examples/example-hr/shared'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import { createLeaveRequest, decideLeaveRequest, getLeaveRequest, listLeaveRequests } from './leave'

export const exampleHrRouter = createRouter()

exampleHrRouter.get('/leave-requests', validate('query', leaveRequestListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  ctx.guard('read', EXAMPLE_LEAVE_SUBJECT)
  const query = ctx.valid<LeaveRequestListQuery>('query')
  const { items, total } = await listLeaveRequests(ctx.db, ctx.tenantId, query)
  return c.json(ctx.page(items, total, query))
})

exampleHrRouter.post('/leave-requests', validate('json', createLeaveRequestSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  ctx.guard('create', EXAMPLE_LEAVE_SUBJECT)
  const row = await createLeaveRequest(
    ctx.db,
    ctx.tenantId,
    ctx.userId,
    ctx.valid<CreateLeaveRequest>('json')
  )
  ctx.nudge(EXAMPLE_HR_LEAVE_ENTITY, row.id)
  return c.json(row, 201)
})

exampleHrRouter.post(
  '/leave-requests/:id/decision',
  validate('json', decideLeaveRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    ctx.guard('manage', EXAMPLE_LEAVE_SUBJECT)
    const id = ctx.uuid('id')
    const existing = await getLeaveRequest(ctx.db, ctx.tenantId, id)
    if (!existing) ctx.notFound('Leave request not found')
    const { decision } = ctx.valid<DecideLeaveRequest>('json')
    const row = await decideLeaveRequest(
      ctx.db,
      ctx.tenantId,
      id,
      ctx.userId,
      decision === 'approve' ? 'approved' : 'rejected'
    )
    if (!row) ctx.conflict('This leave request has already been decided')
    ctx.nudge(EXAMPLE_HR_LEAVE_ENTITY, row.id)
    if (row.status === 'approved') {
      // Recorded and fanned out to subscribers as queued jobs, never run here. The key names the
      // REQUEST, so a retried approval emits once.
      await ctx.emit(EXAMPLE_LEAVE_APPROVED_EVENT, {
        payload: {
          leaveRequestId: row.id,
          userId: row.userId,
          startsOn: row.startsOn,
          endsOn: row.endsOn,
        },
        idempotencyKey: `leave:${row.id}`,
      })
    }
    return c.json(row)
  }
)

/**
 * Add or replace a policy (keyed by its title) in HR's collection. Tenant-wide `visibility`: who
 * reads it is decided by the unit, not by groups on the document — whoever may open `example-hr`.
 */
exampleHrRouter.post('/policies', validate('json', createHrPolicySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  ctx.guard('manage', EXAMPLE_LEAVE_SUBJECT)
  const { title, text } = ctx.valid<CreateHrPolicy>('json')
  const result = await ingestDocument(ctx, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    source: EXAMPLE_HR_POLICY_SOURCE,
    externalId: title.toLowerCase(),
    domain: EXAMPLE_HR_ID,
    title,
    text,
  })
  return c.json({ documentId: result.documentId, status: result.status }, 201)
})
