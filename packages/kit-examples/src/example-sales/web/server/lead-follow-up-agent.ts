/**
 * The lead follow-up agent — "after B, run C" with no code: its trigger listens for the kit's
 * `kit.agent-run.settled` and starts it when a qualify run about a lead SUCCEEDS. The kit starts it
 * as the person who asked for the qualify run (refused if they may no longer start it), about the
 * same lead (the settled run's subject), once per settle however often the event is delivered —
 * and stops a chain of follow-ups at `RUN_FOLLOW_UP_MAX_DEPTH`.
 *
 * It reads the lead with this domain's tool, as that person, and names the next step; a call is
 * confirmed by a person first (the run parks on the ask). It calls no model; replace the rule
 * with `ctx.decide(...)` and the trigger stays as it is.
 */

import { KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/plugins/api'
import {
  EXAMPLE_LEAD_FOLLOW_UP_AGENT,
  EXAMPLE_LEAD_FOLLOW_UP_PROMPT,
  EXAMPLE_QUALIFY_LEAD_AGENT,
  EXAMPLE_SALES_LEADS_ENTITY,
  EXAMPLE_SALES_LEADS_TOOL,
  type Lead,
  type LeadFollowUpOutput,
  leadFollowUpInputSchema,
  leadFollowUpOutputSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import { eventTrigger } from '@rocketflare/kit-sdk/agent-runs'
import type { PluginAgent } from '@rocketflare/kit-sdk/ai'
import { agentCtx } from '@rocketflare/kit-sdk/ai'
import type { z } from 'zod'

type Input = z.infer<typeof leadFollowUpInputSchema>

export const leadFollowUpPrompt = {
  key: EXAMPLE_LEAD_FOLLOW_UP_PROMPT,
  title: 'Follow up a qualified lead (example)',
  description:
    'The example sales domain’s follow-up agent. It decides by rule; the prompt is unused.',
  variables: ['appName', 'tenantName'],
  defaultText: 'You plan the next step for a qualified sales lead inside {{appName}}.',
}

export const leadFollowUpAgent: PluginAgent<Input, LeadFollowUpOutput> = {
  meta: {
    key: EXAMPLE_LEAD_FOLLOW_UP_AGENT,
    title: 'Follow up a qualified lead (example)',
    description: 'Runs after a lead is qualified, about the same lead, and names the next step.',
    inputSchema: leadFollowUpInputSchema,
    outputSchema: leadFollowUpOutputSchema,
    promptKey: EXAMPLE_LEAD_FOLLOW_UP_PROMPT,
    exclusive: false,
  },
  triggers: [
    eventTrigger(KIT_RUN_SETTLED_EVENT, {
      where: run =>
        run.agentKey === EXAMPLE_QUALIFY_LEAD_AGENT &&
        run.status === 'succeeded' &&
        run.subject?.type === EXAMPLE_SALES_LEADS_ENTITY,
      input: run => ({ leadId: run.subject?.id ?? '' }),
    }),
  ],
  run: async runtime => {
    const ctx = agentCtx(runtime)
    const tool = ctx.tools.find(t => t.name === EXAMPLE_SALES_LEADS_TOOL)
    if (!tool?.handler) throw new Error(`the ${EXAMPLE_SALES_LEADS_TOOL} tool is not available`)
    const { lead } = JSON.parse(
      await tool.handler(tool.schema.parse({ leadId: ctx.input.leadId }))
    ) as { lead: Lead | null }
    if (!lead) throw new Error('lead not found')
    const nextStep = lead.stage === 'qualified' ? ('call' as const) : ('nurture' as const)
    if (nextStep === 'call') {
      // A person confirms before anyone is asked to call: the run parks here (and survives a
      // deploy or a lost instance) until they answer. A decline cancels the run.
      await ctx.interrupt({
        key: `call:${lead.id}`,
        spec: {
          kind: 'approval',
          title: 'Call this lead?',
          message: `${lead.name} was qualified. Schedule a call with them?`,
        },
      })
    }
    await ctx.step('plan', 'Planned the next step', 'done', nextStep)
    return { leadId: lead.id, nextStep }
  },
}
