/**
 * `example-sales` — an example APP DOMAIN, shared half: leads moving through a pipeline of stages,
 * their owner, their activity, a funnel over the stages and a qualify agent.
 *
 * It depends on `example-hr` (`dependsOn` in the domain's server `index.ts`): assigning a lead
 * asks HR whether the new owner is on leave through `example-hr`'s `public.ts`, an approved leave
 * hands that person's open leads back to the pool (an event handler), and the qualify agent uses
 * this domain's leads tool and HR's availability tool in one run. docs/CONCEPTS.md §20.
 */

import { paginatedResponse, paginationQuerySchema } from '@rocketflare/kit-contracts/pagination'
import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'
import type { FeatureDefinition } from '@rocketflare/kit-contracts/registry/features'
import { z } from 'zod'

export const EXAMPLE_SALES_ID = 'example-sales'

/** Gates the nav item, the page, the mount, the tool and the agent. `pnpm seed` turns it on. */
export const EXAMPLE_SALES_FLAG = 'example-sales'

export const EXAMPLE_LEAD_SUBJECT = 'ExampleLead'

/** The lead-qualify agent: reads the lead and its owner's availability, and scores it. */
export const EXAMPLE_QUALIFY_LEAD_AGENT = 'example-sales.qualify-lead'
export const EXAMPLE_QUALIFY_LEAD_PROMPT = 'example-sales-qualify-lead'

/**
 * The follow-up agent: started by the kit when a qualify run about a lead succeeds (a trigger on
 * `kit.agent-run.settled`), as the same person, about the same lead.
 */
export const EXAMPLE_LEAD_FOLLOW_UP_AGENT = 'example-sales.lead-follow-up'
export const EXAMPLE_LEAD_FOLLOW_UP_PROMPT = 'example-sales-lead-follow-up'

/** Emitted when the agent scores a lead. */
export const EXAMPLE_LEAD_QUALIFIED_EVENT = 'example-sales.lead.qualified'

/** The realtime entity a lead change nudges — also the UI's query-key root. */
export const EXAMPLE_SALES_LEADS_ENTITY = 'example-sales:leads'

/** The leads tool's name, on every surface. */
export const EXAMPLE_SALES_LEADS_TOOL = 'example_sales_leads'
/** The tool that moves a lead between stages, in chat and for an AI client. */
export const EXAMPLE_SALES_MOVE_LEAD_TOOL = 'example_sales_move_lead'

/** What the chat on a lead's page is about (`chatContexts`): the kind, and the ref naming the lead. */
export const EXAMPLE_SALES_LEAD_CHAT = 'example-sales.lead'
export const leadChatRefSchema = z.object({ leadId: z.string().uuid() })

export const EXAMPLE_LEAD_NAME_MAX = 200
export const EXAMPLE_LEAD_NOTES_MAX = 4_000

/**
 * The pipeline, in order: a lead moves forward through the open stages to `won`, or out of the
 * pipeline to `lost` from any of them. The board draws one column per stage in this order.
 */
export const LEAD_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'] as const
export const leadStageSchema = z.enum(LEAD_STAGES)
export type LeadStage = z.infer<typeof leadStageSchema>

/** The stages a lead passes through on the way to `won`: the funnel's rows. `lost` is apart. */
export const PIPELINE_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won'] as const
/** Where a lead stops: nothing is owed on a lead in one of these. */
export const CLOSED_STAGES: readonly LeadStage[] = ['won', 'lost']

/** The words a person reads for each stage, on every surface. */
export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  proposal: 'Proposal',
  won: 'Won',
  lost: 'Lost',
}

export const leadSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  name: z.string(),
  company: z.string(),
  notes: z.string(),
  stage: leadStageSchema,
  score: z.number().int().min(0).max(100).nullable(),
  ownerUserId: z.string().uuid().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type Lead = z.infer<typeof leadSchema>

/** A lead on the board and in the list: with its owner's name and picture, read in the same query. */
export const leadListItemSchema = leadSchema.extend({
  owner: z
    .object({ id: z.string().uuid(), name: z.string(), avatarUrl: z.string().nullable() })
    .nullable(),
})
export type LeadListItem = z.infer<typeof leadListItemSchema>

/**
 * One lead's page: the lead, its owner, and whether `example-hr` has the owner on leave today —
 * read through HR's `public.ts` along the `dependsOn` edge. `null` when HR cannot say (HR is off
 * for the organisation, or the reader may not read leave), which the page says in words.
 */
export const leadDetailSchema = leadListItemSchema.extend({
  ownerOnLeave: z.boolean().nullable(),
})
export type LeadDetail = z.infer<typeof leadDetailSchema>

/** The chat card the leads tool makes of one lead (`Tool.cards`), and what it carries. */
export const EXAMPLE_SALES_LEAD_CARD = 'example-sales.lead'
export const leadCardSchema = leadSchema.pick({ id: true, name: true, company: true, stage: true })
export type LeadCard = z.infer<typeof leadCardSchema>

export const leadListResponseSchema = paginatedResponse(leadListItemSchema)
export type LeadListResponse = z.infer<typeof leadListResponseSchema>

export const leadListQuerySchema = paginationQuerySchema.extend({
  stage: leadStageSchema.optional(),
})
export type LeadListQuery = z.infer<typeof leadListQuerySchema>

const leadName = z.string().trim().min(1, 'Give the lead a name').max(EXAMPLE_LEAD_NAME_MAX)
const leadCompany = z.string().trim().max(EXAMPLE_LEAD_NAME_MAX)
const leadNotes = z.string().trim().max(EXAMPLE_LEAD_NOTES_MAX)

export const createLeadSchema = z.object({
  name: leadName,
  company: leadCompany.default(''),
  notes: leadNotes.default(''),
})
export type CreateLead = z.infer<typeof createLeadSchema>

/**
 * `PATCH /leads/:id`: any of the fields and the stage. The board's drag and its "Move to…" menu
 * send `{ stage }` alone; the lead page's form sends the fields it changed. At least one.
 */
export const updateLeadSchema = z
  .object({
    name: leadName,
    company: leadCompany,
    notes: leadNotes,
    stage: leadStageSchema,
  })
  .partial()
  .refine(body => Object.keys(body).length > 0, { message: 'Nothing to change' })
export type UpdateLead = z.infer<typeof updateLeadSchema>

export const assignLeadSchema = z.object({ ownerUserId: z.string().uuid().nullable() })
export type AssignLead = z.infer<typeof assignLeadSchema>

/**
 * The funnel over the pipeline: for each open stage, how many leads are in it now (`current`) and
 * how many reached it or got past it (`reached`: in it or in a later pipeline stage). `lost` is
 * apart: a lost lead left the pipeline, and its count is not spread over the stages.
 */
export const leadFunnelSchema = z.object({
  stages: z.array(
    z.object({
      stage: z.enum(PIPELINE_STAGES),
      current: z.number().int().min(0),
      reached: z.number().int().min(0),
    })
  ),
  lost: z.number().int().min(0),
  total: z.number().int().min(0),
})
export type LeadFunnel = z.infer<typeof leadFunnelSchema>

/** A lead's history: the activity rows written about it, newest first. */
export const leadActivitySchema = z.object({
  id: z.string().uuid(),
  type: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  actorName: z.string().nullable(),
  createdAt: z.coerce.date(),
})
export type LeadActivity = z.infer<typeof leadActivitySchema>
export const leadActivityListSchema = z.object({ items: z.array(leadActivitySchema) })

/** The activity types this domain writes, each about one lead (`subjectType` = the subject). */
export const LEAD_ACTIVITY = {
  created: 'example-sales.lead.created',
  updated: 'example-sales.lead.updated',
  moved: 'example-sales.lead.moved',
  assigned: 'example-sales.lead.assigned',
  qualifyStarted: 'example-sales.lead.qualify-started',
  qualified: 'example-sales.lead.qualified',
  deleted: 'example-sales.lead.deleted',
} as const

/** `POST /leads/:id/qualify`: the run the qualify agent was started as, to watch on the page. */
export const qualifyLeadStartedSchema = z.object({ runId: z.string().uuid() })
export type QualifyLeadStarted = z.infer<typeof qualifyLeadStartedSchema>

export const qualifyLeadInputSchema = z.object({ leadId: z.string().uuid() })
export const qualifyLeadOutputSchema = z.object({
  leadId: z.string().uuid(),
  score: z.number().int().min(0).max(100),
  /** `qualified`, or `lost` when the score is too low to work. */
  stage: leadStageSchema,
  /** Whether the owner is on approved leave today — read with `example-hr`'s tool. */
  ownerOnLeave: z.boolean(),
  reasons: z.array(z.string()),
})
export type QualifyLeadOutput = z.infer<typeof qualifyLeadOutputSchema>

export const leadFollowUpInputSchema = z.object({ leadId: z.string().uuid() })
export const leadFollowUpOutputSchema = z.object({
  leadId: z.string().uuid(),
  /** What to do next: call a qualified lead, keep the rest warm. */
  nextStep: z.enum(['call', 'nurture']),
})
export type LeadFollowUpOutput = z.infer<typeof leadFollowUpOutputSchema>

export const leadQualifiedPayloadSchema = z.object({
  leadId: z.string().uuid(),
  score: z.number().int().min(0).max(100),
  stage: leadStageSchema,
})
export type LeadQualifiedPayload = z.infer<typeof leadQualifiedPayloadSchema>

export const exampleSalesShared = {
  id: EXAMPLE_SALES_ID,
  label: 'Sales (example)',
  subjects: [EXAMPLE_LEAD_SUBJECT],
  agentKeys: [EXAMPLE_QUALIFY_LEAD_AGENT, EXAMPLE_LEAD_FOLLOW_UP_AGENT],
  promptKeys: [EXAMPLE_QUALIFY_LEAD_PROMPT, EXAMPLE_LEAD_FOLLOW_UP_PROMPT],
  events: { [EXAMPLE_LEAD_QUALIFIED_EVENT]: leadQualifiedPayloadSchema },
  features: {
    [EXAMPLE_SALES_FLAG]: {
      label: 'Sales (example domain)',
      description:
        'The example sales domain: leads, assignment that asks HR who is on leave, and a ' +
        'lead-qualify agent. Gates its nav item, page, /api/example-sales mount, tool and agent. ' +
        'Safe to delete.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    } satisfies FeatureDefinition,
  },
} as const satisfies SharedDomain
