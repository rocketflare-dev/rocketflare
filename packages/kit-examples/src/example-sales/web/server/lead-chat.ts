/**
 * The chat on a lead's page: what it is about, read for the person who asks before every message.
 * It names its tools, so the assistant there keeps to this lead: the leads tool, the one that moves
 * it, and HR's word on who is away. The page renders it with `<ChatPanel>` (`ui/pages/LeadPage.tsx`).
 */

import { EXAMPLE_HR_AVAILABILITY_TOOL } from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_LEAD_SUBJECT,
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_LEAD_CHAT,
  EXAMPLE_SALES_LEADS_TOOL,
  EXAMPLE_SALES_MOVE_LEAD_TOOL,
  LEAD_STAGE_LABELS,
  leadChatRefSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import { defineChatContext } from '@rocketflare/kit-sdk/ai'
import { getLeadWithOwner } from './leads'

export const leadChat = defineChatContext({
  kind: EXAMPLE_SALES_LEAD_CHAT,
  ref: leadChatRefSchema,
  feature: EXAMPLE_SALES_FLAG,
  guard: { action: 'read', subject: EXAMPLE_LEAD_SUBJECT },
  tools: [EXAMPLE_SALES_LEADS_TOOL, EXAMPLE_SALES_MOVE_LEAD_TOOL, EXAMPLE_HR_AVAILABILITY_TOOL],
  instructions: 'Help with this one sales lead: what is known of it and what to do next.',
  async open(me, { leadId }) {
    const lead = await getLeadWithOwner(me.db, me.tenantId, leadId)
    if (!lead) return me.notFound('Lead not found')
    return {
      title: lead.name,
      text: [
        `Lead ${lead.id}: ${lead.name}, ${lead.company || 'no company'}.`,
        `Stage: ${LEAD_STAGE_LABELS[lead.stage]}. Score: ${lead.score ?? 'none yet'}.`,
        `Owner: ${lead.owner ? `${lead.owner.name} (${lead.owner.id})` : 'nobody'}.`,
        `Notes: ${lead.notes || 'none'}`,
      ].join('\n'),
    }
  },
})
