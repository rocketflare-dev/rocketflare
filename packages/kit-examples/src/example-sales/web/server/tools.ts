/**
 * The sales domain's tools. `example_sales_leads`, on every surface: one lead, or the newest few,
 * read-only; the qualify agent calls it in the same run as `example-hr`'s availability tool.
 * `example_sales_move_lead`, for a person in chat or their AI client: the board's move, by the board's
 * own service, and in a chat on a lead's page only that lead.
 */

import {
  EXAMPLE_LEAD_SUBJECT,
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_LEAD_CARD,
  EXAMPLE_SALES_LEADS_TOOL,
  EXAMPLE_SALES_MOVE_LEAD_TOOL,
  LEAD_STAGE_LABELS,
  leadCardSchema,
  leadStageSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import type { Tool, ToolCtx } from '@rocketflare/kit-sdk/ai'
import { defineTool } from '@rocketflare/kit-sdk/ai'
import { z } from 'zod'
import { changeLeadAs } from './lead-actions'
import { getLead, listLeads } from './leads'

export const leadsInputSchema = z.object({
  leadId: z.string().uuid().optional().describe('One lead by id; omit to list the newest'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe('How many to list (default 10)'),
})
export type LeadsInput = z.infer<typeof leadsInputSchema>

export async function exampleSalesTools(ctx: ToolCtx): Promise<Tool[]> {
  const features = await ctx.features()
  if (!features.includes(EXAMPLE_SALES_FLAG) || !ctx.can('read', EXAMPLE_LEAD_SUBJECT)) return []
  return [
    leadsTool(ctx) as Tool,
    ...(ctx.can('update', EXAMPLE_LEAD_SUBJECT) ? [moveLeadTool(ctx) as Tool] : []),
  ]
}

export const moveLeadInputSchema = z.object({
  leadId: z.string().uuid().describe('The lead to move'),
  stage: leadStageSchema.describe('The stage it moves to'),
})
export type MoveLeadInput = z.infer<typeof moveLeadInputSchema>

export function moveLeadTool(ctx: ToolCtx): Tool<MoveLeadInput> {
  return defineTool({
    name: EXAMPLE_SALES_MOVE_LEAD_TOOL,
    description: 'Move one sales lead to another pipeline stage. Answers the lead as it now is.',
    schema: moveLeadInputSchema,
    surfaces: ['chat', 'mcp'],
    egress: false,
    sideEffects: true,
    label: ({ stage }) => `Moving the lead to ${LEAD_STAGE_LABELS[stage]}`,
    mcp: { title: 'Move a sales lead', annotations: { openWorldHint: false } },
    async handler({ leadId, stage }, call) {
      const me = ctx.asPerson()
      // In a chat about one lead the kit has refused another `leadId`. This also refuses a chat about
      // anything else, where no field of this input could be compared.
      if (call?.context && call.context.ref.leadId !== leadId) {
        return me.badRequest('This chat is about another lead. Open that lead to change it.')
      }
      const lead = await changeLeadAs(me, leadId, { stage })
      return JSON.stringify({
        summary: `Moved ${lead.name} to ${LEAD_STAGE_LABELS[lead.stage]}`,
        lead,
      })
    },
  })
}

export function leadsTool(ctx: ToolCtx): Tool<LeadsInput> {
  return defineTool({
    name: EXAMPLE_SALES_LEADS_TOOL,
    description:
      'Read sales leads in this workspace: one by id, or the newest few, with their company, ' +
      'notes, pipeline stage (new, contacted, qualified, proposal, won or lost), score and owner.',
    schema: leadsInputSchema,
    label: 'Looking up leads',
    // Reads this organisation's own leads; nothing leaves.
    egress: false,
    readsContent: true,
    mcp: { title: 'Sales leads', annotations: { openWorldHint: false } },
    // In chat, one lead read by id shows as a card (`chatCards` in the UI half): a pure mapper of
    // the result, named in this domain's namespace.
    cards(result) {
      const lead = leadCardSchema.safeParse((JSON.parse(result) as { lead?: unknown }).lead)
      return lead.success ? [{ name: EXAMPLE_SALES_LEAD_CARD, value: lead.data }] : []
    },
    async handler(input) {
      if (input.leadId) {
        const lead = await getLead(ctx.db, ctx.tenantId, input.leadId)
        return JSON.stringify(lead ? { lead } : { lead: null, hint: 'No lead has that id here.' })
      }
      const { items, total } = await listLeads(ctx.db, ctx.tenantId, {
        page: 1,
        pageSize: input.limit ?? 10,
      })
      return JSON.stringify({ total, leads: items })
    },
  })
}
