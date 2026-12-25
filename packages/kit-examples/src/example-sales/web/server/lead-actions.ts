/**
 * What a person does to a lead, each asserting its own right before it reads the row: the 403
 * comes before the 404, and a rewritten route cannot drop the check. Each takes the request's
 * context (`requestCtx(c)`), so the tenant, the person and their rights are the request's own,
 * and records what it did in the lead's activity (`recordActivityAs`, deferred: a failed audit
 * write never fails a change that was made).
 */

import { whoIsOnLeave } from '@rocketflare/kit-examples/example-hr/web/public'
import {
  type AssignLead,
  type CreateLead,
  EXAMPLE_LEAD_SUBJECT,
  EXAMPLE_QUALIFY_LEAD_AGENT,
  EXAMPLE_SALES_LEADS_ENTITY,
  LEAD_ACTIVITY,
  type LeadDetail,
  type LeadListQuery,
  type UpdateLead,
} from '@rocketflare/kit-examples/example-sales/shared'
import type { PersonCtx } from '@rocketflare/kit-sdk/ai'
import { DomainUnavailableError } from '@rocketflare/kit-sdk/auth'
import { ForbiddenError } from '@rocketflare/kit-sdk/errors'
import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { LeadRow } from '../db/schema'
import {
  createLead,
  deleteLead,
  getLead,
  getLeadWithOwner,
  isMember,
  leadActivity,
  leadFunnel,
  listLeads,
  setLeadOwner,
  updateLead,
} from './leads'

function record(
  ctx: PersonCtx,
  leadId: string,
  type: string,
  metadata: Record<string, unknown> = {}
) {
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type,
        subjectType: EXAMPLE_LEAD_SUBJECT,
        subjectId: leadId,
        metadata,
      },
      ctx.actor
    )
  )
}

/**
 * Whether HR has the lead's owner on leave today, asked through `example-hr`'s `public.ts` (the
 * `dependsOn` edge) with THIS request's context, so HR's own rule decides. HR turned off, or a
 * reader HR does not let read leave, is not an error on a lead's page: the answer is "unknown".
 */
async function ownerOnLeave(ctx: RequestCtx, ownerUserId: string | null) {
  if (ownerUserId === null) return false
  try {
    return (await whoIsOnLeave(ctx, [ownerUserId])).length > 0
  } catch (error) {
    if (error instanceof DomainUnavailableError || error instanceof ForbiddenError) return null
    throw error
  }
}

/** The board's page of leads. */
export async function readLeads(ctx: RequestCtx, query: LeadListQuery) {
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  const { items, total } = await listLeads(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

/** The funnel strip over the board: one grouped count, every stage at once. */
export async function readFunnel(ctx: RequestCtx) {
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  return leadFunnel(ctx.db, ctx.tenantId)
}

/** One lead's history, newest first. */
export async function readActivity(ctx: RequestCtx) {
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  const id = ctx.uuid('id')
  if (!(await getLead(ctx.db, ctx.tenantId, id))) ctx.notFound('Lead not found')
  return { items: await leadActivity(ctx.db, ctx.tenantId, id) }
}

export async function readLead(ctx: RequestCtx): Promise<LeadDetail> {
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  const row = await getLeadWithOwner(ctx.db, ctx.tenantId, ctx.uuid('id'))
  if (!row) ctx.notFound('Lead not found')
  return { ...row, ownerOnLeave: await ownerOnLeave(ctx, row.ownerUserId) }
}

export async function addLead(ctx: RequestCtx, input: CreateLead): Promise<LeadRow> {
  ctx.guard('create', EXAMPLE_LEAD_SUBJECT)
  const row = await createLead(ctx.db, ctx.tenantId, ctx.userId, input)
  record(ctx, row.id, LEAD_ACTIVITY.created, { name: row.name })
  ctx.nudge(EXAMPLE_SALES_LEADS_ENTITY, row.id)
  return row
}

/**
 * The one write behind the board's drag, its "Move to…" menu and the lead page's form. A stage
 * change is recorded as a move (from, to), a field change as an edit naming the fields.
 */
export function changeLead(ctx: RequestCtx, changes: UpdateLead): Promise<LeadRow> {
  ctx.guard('update', EXAMPLE_LEAD_SUBJECT)
  return changeLeadAs(ctx, ctx.uuid('id'), changes)
}

/** {@link changeLead} for whoever asks, a route or a tool (`ctx.asPerson()`), by the lead's id. */
export async function changeLeadAs(
  ctx: PersonCtx,
  id: string,
  changes: UpdateLead
): Promise<LeadRow> {
  ctx.guard('update', EXAMPLE_LEAD_SUBJECT)
  const before = await getLead(ctx.db, ctx.tenantId, id)
  if (!before) ctx.notFound('Lead not found')
  const row = await updateLead(ctx.db, ctx.tenantId, id, changes)
  if (!row) ctx.notFound('Lead not found')
  if (changes.stage !== undefined && changes.stage !== before.stage) {
    record(ctx, id, LEAD_ACTIVITY.moved, { from: before.stage, to: changes.stage })
  }
  const fields = (['name', 'company', 'notes'] as const).filter(
    f => changes[f] !== undefined && changes[f] !== before[f]
  )
  if (fields.length > 0) record(ctx, id, LEAD_ACTIVITY.updated, { fields })
  ctx.nudge(EXAMPLE_SALES_LEADS_ENTITY, id)
  return row
}

/**
 * Give the lead to a member of this organisation, or back to the pool. HR is asked whether the
 * new owner is on leave today (409 when they are); someone outside the organisation is a 400.
 */
export async function assignLead(ctx: RequestCtx, { ownerUserId }: AssignLead): Promise<LeadRow> {
  ctx.guard('update', EXAMPLE_LEAD_SUBJECT)
  const id = ctx.uuid('id')
  if (!(await getLead(ctx.db, ctx.tenantId, id))) ctx.notFound('Lead not found')
  if (ownerUserId !== null) {
    if (!(await isMember(ctx, ownerUserId))) {
      ctx.badRequest('That person is not a member here', 'example_sales_not_a_member')
    }
    const away = await whoIsOnLeave(ctx, [ownerUserId])
    if (away.length > 0) {
      ctx.conflict('That person is on leave today', 'example_sales_owner_on_leave')
    }
  }
  const row = await setLeadOwner(ctx.db, ctx.tenantId, id, ownerUserId)
  if (!row) ctx.notFound('Lead not found')
  record(ctx, id, LEAD_ACTIVITY.assigned, { ownerUserId })
  ctx.nudge(EXAMPLE_SALES_LEADS_ENTITY, row.id)
  return row
}

/**
 * Delete a lead: its owner may, and so may whoever holds `delete` on leads (the owner and admins
 * of the organisation, `manage` in the domain's grants). Anyone else who may update leads gets
 * 403 `example_sales_not_lead_owner`; who may not even update them, 403 before the row is read.
 */
export async function removeLead(ctx: RequestCtx): Promise<void> {
  ctx.guard('update', EXAMPLE_LEAD_SUBJECT)
  const id = ctx.uuid('id')
  const lead = await getLead(ctx.db, ctx.tenantId, id)
  if (!lead) ctx.notFound('Lead not found')
  if (!ctx.can('delete', EXAMPLE_LEAD_SUBJECT) && lead.ownerUserId !== ctx.userId) {
    ctx.forbidden('Only the lead’s owner or an admin may delete it', 'example_sales_not_lead_owner')
  }
  if (!(await deleteLead(ctx.db, ctx.tenantId, id))) ctx.notFound('Lead not found')
  record(ctx, id, LEAD_ACTIVITY.deleted, { name: lead.name })
  ctx.nudge(EXAMPLE_SALES_LEADS_ENTITY, id)
}

/**
 * Start the qualify agent about this lead, as the signed-in person, through the domain's own door
 * (`ctx.startAgentRun`): the kit's gates apply (who may start the agent, the budgets, the active
 * run cap). One active run per lead: a second press while one runs answers that run.
 */
export async function qualifyLead(ctx: RequestCtx): Promise<{ runId: string }> {
  ctx.guard('update', EXAMPLE_LEAD_SUBJECT)
  const id = ctx.uuid('id')
  if (!(await getLead(ctx.db, ctx.tenantId, id))) ctx.notFound('Lead not found')
  const subject = { type: EXAMPLE_SALES_LEADS_ENTITY, id }
  const { runId, deduplicated } = await ctx.startAgentRun({
    agentKey: EXAMPLE_QUALIFY_LEAD_AGENT,
    input: { leadId: id },
    subject,
    concurrencyKey: `${subject.type}:${id}`,
  })
  if (!deduplicated) record(ctx, id, LEAD_ACTIVITY.qualifyStarted, { runId })
  return { runId }
}
