/**
 * `pnpm seed` turns the flag on; `pnpm seed --demo` adds a dozen leads spread over the pipeline
 * (so the board and the funnel look like a team's), owned by several of the organisation's
 * members and a few left in the pool. Fixed ids and `onConflictDoNothing`: the seed is re-run
 * freely and never moves a lead somebody has since moved.
 */

import { EXAMPLE_SALES_FLAG, type LeadStage } from '@rocketflare/kit-examples/example-sales/shared'
import { staffOnly } from '@rocketflare/kit-sdk/auth'
import type { SeedCtx } from '@rocketflare/kit-sdk/db'
import { tenantUsers } from '@rocketflare/kit-sdk/schema-symbols'
import { and, asc, eq } from 'drizzle-orm'
import { exampleLeads } from '../db/schema'

const DAY = 86_400_000

interface DemoLead {
  key: string
  name: string
  company: string
  notes: string
  stage: LeadStage
  score?: number
  /** Which member owns it: an index into the organisation's members (the owner first), or none. */
  ownerIndex?: number
  ageDays: number
}

const DEMO_LEADS: readonly DemoLead[] = [
  {
    key: 'lead:northwind',
    name: 'Dana Ruiz',
    company: 'Northwind Freight',
    notes: 'Asked for a quote on cold-chain storage for the spring season.',
    stage: 'new',
    ownerIndex: 0,
    ageDays: 1,
  },
  {
    key: 'lead:harbour',
    name: 'Sam Okafor',
    company: 'Harbour Logistics',
    notes: '',
    stage: 'new',
    ownerIndex: 0,
    ageDays: 2,
  },
  {
    key: 'lead:walk-in',
    name: 'Walk-in enquiry',
    company: '',
    notes: '',
    stage: 'new',
    ageDays: 3,
  },
  {
    key: 'lead:alder',
    name: 'Priya Natarajan',
    company: 'Alder & Finch',
    notes: 'Met at the trade fair; wants a call after the board meeting on Thursday.',
    stage: 'contacted',
    ownerIndex: 1,
    ageDays: 6,
  },
  {
    key: 'lead:quarry',
    name: 'Tomás Lindqvist',
    company: 'Quarry Lane Bakeries',
    notes: 'Three sites, looking to replace their delivery scheduling.',
    stage: 'contacted',
    ownerIndex: 2,
    ageDays: 8,
  },
  {
    key: 'lead:meridian',
    name: 'Grace Adeyemi',
    company: 'Meridian Clinics',
    notes: '',
    stage: 'contacted',
    ageDays: 9,
  },
  {
    key: 'lead:bluefin',
    name: 'Hiro Tanaka',
    company: 'Bluefin Outfitters',
    notes: 'Budget approved for Q2; needs a demo for their operations lead.',
    stage: 'qualified',
    score: 90,
    ownerIndex: 1,
    ageDays: 14,
  },
  {
    key: 'lead:copperleaf',
    name: 'Elena Petrova',
    company: 'Copperleaf Studio',
    notes: 'Small team, quick decision. Interested in the annual plan.',
    stage: 'qualified',
    score: 90,
    ownerIndex: 0,
    ageDays: 16,
  },
  {
    key: 'lead:ostrava',
    name: 'Marek Novak',
    company: 'Ostrava Rail Parts',
    notes: 'Proposal sent on the 4th; procurement asked for a revised payment schedule.',
    stage: 'proposal',
    score: 90,
    ownerIndex: 2,
    ageDays: 24,
  },
  {
    key: 'lead:lumen',
    name: 'Aisha Rahman',
    company: 'Lumen Opticians',
    notes: 'Proposal for twelve branches, waiting on their finance director.',
    stage: 'proposal',
    score: 90,
    ownerIndex: 1,
    ageDays: 27,
  },
  {
    key: 'lead:fernhill',
    name: 'Owen Hughes',
    company: 'Fernhill Dairy',
    notes: 'Signed the two-year agreement. Onboarding starts next month.',
    stage: 'won',
    score: 90,
    ownerIndex: 0,
    ageDays: 40,
  },
  {
    key: 'lead:gridline',
    name: 'Chris Morgan',
    company: 'Gridline Print',
    notes: 'Went with an in-house build.',
    stage: 'lost',
    score: 60,
    ownerIndex: 2,
    ageDays: 35,
  },
]

export async function seed(ctx: SeedCtx): Promise<void> {
  await ctx.setFeature?.(EXAMPLE_SALES_FLAG)
}

export async function seedDemo(ctx: SeedCtx): Promise<void> {
  // The organisation's own people, the seeded owner first, so a demo spreads its leads over them.
  const others = await ctx.db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, ctx.tenantId), staffOnly({ units: ctx.units ?? [] })))
    .orderBy(asc(tenantUsers.joinedAt), asc(tenantUsers.userId))
  const members = [ctx.ownerId, ...others.map(m => m.userId).filter(id => id !== ctx.ownerId)]
  const now = Date.now()
  await ctx.db
    .insert(exampleLeads)
    .values(
      DEMO_LEADS.map(lead => ({
        id: ctx.demoId(lead.key),
        tenantId: ctx.tenantId,
        name: lead.name,
        company: lead.company,
        notes: lead.notes,
        stage: lead.stage,
        score: lead.score ?? null,
        ownerUserId:
          lead.ownerIndex === undefined
            ? null
            : (members[lead.ownerIndex % members.length] ?? null),
        createdAt: new Date(now - lead.ageDays * DAY),
        updatedAt: new Date(now - lead.ageDays * DAY),
      }))
    )
    .onConflictDoNothing()
  ctx.log(
    `${DEMO_LEADS.length} leads across the pipeline (owned by ${Math.min(3, members.length)} people), example-sales flag on`
  )
}
