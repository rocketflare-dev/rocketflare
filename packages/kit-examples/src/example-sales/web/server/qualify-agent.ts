/**
 * The lead-qualify agent — one run, two domains' tools. It reads the lead with this domain's
 * `example_sales_leads` tool and asks `example-hr`'s `example_hr_availability` tool whether the
 * owner is on leave, both from the SAME `ctx.tools`: the registry builds one tool list from every
 * unit, bound to the run's requester. Neither domain imports the other's tool.
 *
 * It scores with plain rules and calls no model, so it runs anywhere, with no AI provider at all —
 * swap the scoring for `ctx.toolLoop(...)` or `ctx.decide(...)` and the tools stay exactly where
 * they are (and the run then needs a provider).
 *
 * Start it with the lead as its SUBJECT (`{ type: EXAMPLE_SALES_LEADS_ENTITY, id: leadId }`) and
 * the kit nudges the lead's screens on each state change of the run, to the people who may see
 * it; the score it writes is this agent's own change, so it nudges that itself (`ctx.nudge`,
 * held to this domain's `example-sales:` names).
 */

import { EXAMPLE_HR_AVAILABILITY_TOOL } from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_LEAD_QUALIFIED_EVENT,
  EXAMPLE_LEAD_SUBJECT,
  EXAMPLE_QUALIFY_LEAD_AGENT,
  EXAMPLE_QUALIFY_LEAD_PROMPT,
  EXAMPLE_SALES_LEADS_ENTITY,
  EXAMPLE_SALES_LEADS_TOOL,
  LEAD_ACTIVITY,
  type Lead,
  type LeadStage,
  type QualifyLeadOutput,
  qualifyLeadInputSchema,
  qualifyLeadOutputSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import type { AgentCtx, PluginAgent } from '@rocketflare/kit-sdk/ai'
import { agentCtx } from '@rocketflare/kit-sdk/ai'
import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { z } from 'zod'
import { scoreLead } from './leads'

type Input = z.infer<typeof qualifyLeadInputSchema>

export const qualifyLeadPrompt = {
  key: EXAMPLE_QUALIFY_LEAD_PROMPT,
  title: 'Qualify a lead (example)',
  description:
    'The example sales domain’s qualify agent. It scores with rules; the prompt is unused.',
  variables: ['appName', 'tenantName'],
  defaultText: 'You qualify sales leads inside {{appName}} for {{tenantName}}.',
}

async function callTool(ctx: AgentCtx<Input>, name: string, input: unknown): Promise<unknown> {
  const tool = ctx.tools.find(t => t.name === name)
  if (!tool?.handler) throw new Error(`the ${name} tool is not available to this run`)
  return JSON.parse(await tool.handler(tool.schema.parse(input)))
}

/** The stages qualifying decides: a lead past them keeps its stage and only gets a new score. */
const UNQUALIFIED: readonly LeadStage[] = ['new', 'contacted']

/**
 * The rules: a company and some notes make a lead worth a call; an absent owner costs a little.
 * A lead still at `new` or `contacted` moves to `qualified` at 60 or more, else to `lost` (the
 * reasons say why); one already further along keeps its stage.
 */
export function scoreOf(
  lead: Pick<Lead, 'company' | 'notes' | 'stage'>,
  ownerOnLeave: boolean
): { score: number; stage: LeadStage; reasons: string[] } {
  const reasons: string[] = []
  let score = 30
  if (lead.company.trim()) {
    score += 30
    reasons.push('has a company')
  }
  if (lead.notes.trim().length >= 20) {
    score += 30
    reasons.push('has notes worth reading')
  }
  if (ownerOnLeave) {
    score -= 10
    reasons.push('owner is on leave today')
  }
  if (!UNQUALIFIED.includes(lead.stage)) return { score, stage: lead.stage, reasons }
  if (score < 60) reasons.push('too little to go on: lost')
  return { score, stage: score >= 60 ? 'qualified' : 'lost', reasons }
}

export const qualifyLeadAgent: PluginAgent<Input, QualifyLeadOutput> = {
  meta: {
    key: EXAMPLE_QUALIFY_LEAD_AGENT,
    title: 'Qualify a lead (example)',
    description: 'Scores one lead, checking with HR whether its owner is on leave.',
    inputSchema: qualifyLeadInputSchema,
    outputSchema: qualifyLeadOutputSchema,
    promptKey: EXAMPLE_QUALIFY_LEAD_PROMPT,
    exclusive: false,
  },
  run: async runtime => {
    const ctx = agentCtx(runtime)
    const { lead } = (await callTool(ctx, EXAMPLE_SALES_LEADS_TOOL, {
      leadId: ctx.input.leadId,
    })) as { lead: Lead | null }
    if (!lead) throw new Error('lead not found')
    await ctx.step('read', 'Read the lead', 'done', lead.name)
    let ownerOnLeave = false
    if (lead.ownerUserId) {
      const { onLeave } = (await callTool(ctx, EXAMPLE_HR_AVAILABILITY_TOOL, {
        userIds: [lead.ownerUserId],
      })) as { onLeave: string[] }
      ownerOnLeave = onLeave.includes(lead.ownerUserId)
    }
    await ctx.step(
      'availability',
      'Asked HR about the owner',
      'done',
      ownerOnLeave ? 'on leave' : 'available'
    )
    const { score, stage, reasons } = scoreOf(lead, ownerOnLeave)
    await scoreLead(ctx.db, ctx.tenantId, lead.id, score, stage)
    await ctx.step('score', 'Scored the lead', 'done', `${score} · ${stage}`)
    // The lead's history says who scored it: the run's actor (its requester, while they may).
    await recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: LEAD_ACTIVITY.qualified,
        subjectType: EXAMPLE_LEAD_SUBJECT,
        subjectId: lead.id,
        metadata: { score, from: lead.stage, to: stage, reasons, runId: ctx.runId },
      },
      ctx.actor
    )
    ctx.nudge(EXAMPLE_SALES_LEADS_ENTITY, lead.id)
    await ctx.emit(EXAMPLE_LEAD_QUALIFIED_EVENT, {
      payload: { leadId: lead.id, score, stage },
      idempotencyKey: `qualified:${ctx.runId}`,
    })
    return { leadId: lead.id, score, stage, ownerOnLeave, reasons }
  },
}
