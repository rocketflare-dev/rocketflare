/**
 * `/api/example-hr` — leave requests: list, create, decide. Mounted behind the domain's flag
 * (`index.ts`). Approving emits `example-hr.leave.approved`, which `example-sales` handles.
 * `POST /policies` puts a policy into HR's knowledge collection (`domain: 'example-hr'`). Each
 * handler reads the request and hands it to `leave-actions.ts`, which asserts the caller's right
 * first.
 */

import {
  type CreateHrPolicy,
  type CreateLeaveRequest,
  createHrPolicySchema,
  createLeaveRequestSchema,
  type DecideLeaveRequest,
  decideLeaveRequestSchema,
  type LeaveRequestListQuery,
  leaveRequestListQuerySchema,
} from '@rocketflare/kit-examples/example-hr/shared'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import { addPolicy, decideLeave, readLeaveRequests, requestLeave } from './leave-actions'

export const exampleHrRouter = createRouter()

exampleHrRouter.get('/leave-requests', validate('query', leaveRequestListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await readLeaveRequests(ctx, ctx.valid<LeaveRequestListQuery>('query')))
})

exampleHrRouter.post('/leave-requests', validate('json', createLeaveRequestSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await requestLeave(ctx, ctx.valid<CreateLeaveRequest>('json')), 201)
})

exampleHrRouter.post(
  '/leave-requests/:id/decision',
  validate('json', decideLeaveRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    return c.json(await decideLeave(ctx, ctx.valid<DecideLeaveRequest>('json')))
  }
)

exampleHrRouter.post('/policies', validate('json', createHrPolicySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await addPolicy(ctx, ctx.valid<CreateHrPolicy>('json')), 201)
})
