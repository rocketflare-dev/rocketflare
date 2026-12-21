/**
 * `/api/example-sales` — leads: the board's list and funnel, one lead with its owner's leave and
 * its history, create, change (fields and stage, one PATCH), assign, delete and qualify. Each
 * handler reads the request and hands it to `lead-actions.ts`, which asserts the caller's right
 * first. Assigning and reading one lead ask `example-hr` whether the owner is on leave through its
 * `public.ts` — the one door into another domain, open only because `index.ts` lists `example-hr`
 * in `dependsOn`. The call carries THIS request's context, so HR's own rule (who may read leave)
 * is applied to this caller.
 */

import {
  type AssignLead,
  assignLeadSchema,
  type CreateLead,
  createLeadSchema,
  EXAMPLE_LEAD_SUBJECT,
  type LeadListQuery,
  leadListQuerySchema,
  type UpdateLead,
  updateLeadSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import { addLead, assignLead, changeLead, qualifyLead, readLead, removeLead } from './lead-actions'
import { getLead, leadActivity, leadFunnel, listLeads } from './leads'

export const exampleSalesRouter = createRouter()

exampleSalesRouter.get('/leads', validate('query', leadListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  const query = ctx.valid<LeadListQuery>('query')
  const { items, total } = await listLeads(ctx.db, ctx.tenantId, query)
  return c.json(ctx.page(items, total, query))
})

/** The funnel strip over the board: one grouped count, every stage at once. */
exampleSalesRouter.get('/leads/funnel', async c => {
  const ctx: RequestCtx = requestCtx(c)
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  return c.json(await leadFunnel(ctx.db, ctx.tenantId))
})

exampleSalesRouter.post('/leads', validate('json', createLeadSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await addLead(ctx, ctx.valid<CreateLead>('json')), 201)
})

exampleSalesRouter.get('/leads/:id', async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await readLead(ctx))
})

exampleSalesRouter.patch('/leads/:id', validate('json', updateLeadSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await changeLead(ctx, ctx.valid<UpdateLead>('json')))
})

exampleSalesRouter.delete('/leads/:id', async c => {
  const ctx: RequestCtx = requestCtx(c)
  await removeLead(ctx)
  return c.body(null, 204)
})

exampleSalesRouter.get('/leads/:id/activity', async c => {
  const ctx: RequestCtx = requestCtx(c)
  ctx.guard('read', EXAMPLE_LEAD_SUBJECT)
  const id = ctx.uuid('id')
  if (!(await getLead(ctx.db, ctx.tenantId, id))) ctx.notFound('Lead not found')
  return c.json({ items: await leadActivity(ctx.db, ctx.tenantId, id) })
})

exampleSalesRouter.post('/leads/:id/assign', validate('json', assignLeadSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await assignLead(ctx, ctx.valid<AssignLead>('json')))
})

exampleSalesRouter.post('/leads/:id/qualify', async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await qualifyLead(ctx), 202)
})
