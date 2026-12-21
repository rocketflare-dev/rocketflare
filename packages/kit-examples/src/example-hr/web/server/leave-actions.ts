/**
 * What a person does with leave, each asserting its own right before it reads a row: the 403
 * comes before the 404, and a rewritten route cannot drop the check. Each takes the request's
 * context (`requestCtx(c)`), so the tenant, the person and their rights are the request's own.
 */

import {
  type CreateHrPolicy,
  type CreateLeaveRequest,
  type DecideLeaveRequest,
  EXAMPLE_HR_ID,
  EXAMPLE_HR_LEAVE_ENTITY,
  EXAMPLE_HR_POLICY_SOURCE,
  EXAMPLE_LEAVE_APPROVED_EVENT,
  EXAMPLE_LEAVE_SUBJECT,
  type LeaveRequestListQuery,
} from '@rocketflare/kit-examples/example-hr/shared'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import type { LeaveRequestRow } from '../db/schema'
import { createLeaveRequest, decideLeaveRequest, getLeaveRequest, listLeaveRequests } from './leave'

/** A page of the organisation's leave requests. */
export async function readLeaveRequests(ctx: RequestCtx, query: LeaveRequestListQuery) {
  ctx.guard('read', EXAMPLE_LEAVE_SUBJECT)
  const { items, total } = await listLeaveRequests(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

/** Ask for leave, as the caller. */
export async function requestLeave(
  ctx: RequestCtx,
  input: CreateLeaveRequest
): Promise<LeaveRequestRow> {
  ctx.guard('create', EXAMPLE_LEAVE_SUBJECT)
  const row = await createLeaveRequest(ctx.db, ctx.tenantId, ctx.userId, input)
  ctx.nudge(EXAMPLE_HR_LEAVE_ENTITY, row.id)
  return row
}

/**
 * Approve or reject the request at the path's `:id`, once. Approving emits
 * `example-hr.leave.approved`, which `example-sales` handles.
 */
export async function decideLeave(
  ctx: RequestCtx,
  { decision }: DecideLeaveRequest
): Promise<LeaveRequestRow> {
  ctx.guard('manage', EXAMPLE_LEAVE_SUBJECT)
  const id = ctx.uuid('id')
  const existing = await getLeaveRequest(ctx.db, ctx.tenantId, id)
  if (!existing) ctx.notFound('Leave request not found')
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
  return row
}

/**
 * Add or replace a policy (keyed by its title) in HR's collection. Tenant-wide `visibility`: who
 * reads it is decided by the unit, not by groups on the document — whoever may open `example-hr`.
 */
export async function addPolicy(ctx: RequestCtx, { title, text }: CreateHrPolicy) {
  ctx.guard('manage', EXAMPLE_LEAVE_SUBJECT)
  const result = await ingestDocument(ctx, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    source: EXAMPLE_HR_POLICY_SOURCE,
    externalId: title.toLowerCase(),
    domain: EXAMPLE_HR_ID,
    title,
    text,
  })
  return { documentId: result.documentId, status: result.status }
}
