/**
 * The domain's queries — private; another domain would reach leads through a `public.ts`. Every
 * one filters by the tenant it is handed, which a caller takes from its context, never a request.
 */

import {
  type CreateLead,
  EXAMPLE_LEAD_SUBJECT,
  type LeadActivity,
  type LeadFunnel,
  type LeadListQuery,
  type LeadStage,
  PIPELINE_STAGES,
  type UpdateLead,
} from '@rocketflare/kit-examples/example-sales/shared'
import { isExternalRole } from '@rocketflare/kit-sdk/auth'
import { newestFirst } from '@rocketflare/kit-sdk/db'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { activityEvents, tenantUsers, users } from '@rocketflare/kit-sdk/schema-symbols'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, count, desc, eq, ne } from 'drizzle-orm'
import { exampleLeads, type LeadRow } from '../db/schema'

/** A lead with its owner's name and picture, as the board and the lead page show it. */
export type LeadWithOwner = LeadRow & {
  owner: { id: string; name: string; avatarUrl: string | null } | null
}

const withOwner = {
  lead: exampleLeads,
  ownerName: users.name,
  ownerAvatarUrl: users.avatarUrl,
}

function joinOwner(row: {
  lead: LeadRow
  ownerName: string | null
  ownerAvatarUrl: string | null
}): LeadWithOwner {
  const { lead, ownerName, ownerAvatarUrl } = row
  return {
    ...lead,
    owner:
      lead.ownerUserId && ownerName !== null
        ? { id: lead.ownerUserId, name: ownerName, avatarUrl: ownerAvatarUrl }
        : null,
  }
}

/**
 * One page of leads, newest first, each with its owner in the same query (a left join, never a
 * read per row). The board asks for one page of the largest size.
 */
export async function listLeads(
  db: Database,
  tenantId: string,
  { page, pageSize, stage }: LeadListQuery
): Promise<{ items: LeadWithOwner[]; total: number }> {
  const where = and(
    eq(exampleLeads.tenantId, tenantId),
    stage ? eq(exampleLeads.stage, stage) : undefined
  )
  const [rows, total] = await Promise.all([
    db
      .select(withOwner)
      .from(exampleLeads)
      .leftJoin(users, eq(users.id, exampleLeads.ownerUserId))
      .where(where)
      .orderBy(desc(exampleLeads.createdAt), desc(exampleLeads.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(exampleLeads, where),
  ])
  return { items: rows.map(joinOwner), total }
}

export async function getLead(
  db: Database,
  tenantId: string,
  id: string
): Promise<LeadRow | undefined> {
  const [row] = await db
    .select()
    .from(exampleLeads)
    .where(and(eq(exampleLeads.tenantId, tenantId), eq(exampleLeads.id, id)))
    .limit(1)
  return row
}

export async function getLeadWithOwner(
  db: Database,
  tenantId: string,
  id: string
): Promise<LeadWithOwner | undefined> {
  const [row] = await db
    .select(withOwner)
    .from(exampleLeads)
    .leftJoin(users, eq(users.id, exampleLeads.ownerUserId))
    .where(and(eq(exampleLeads.tenantId, tenantId), eq(exampleLeads.id, id)))
    .limit(1)
  return row && joinOwner(row)
}

export async function createLead(
  db: Database,
  tenantId: string,
  ownerUserId: string | null,
  input: CreateLead
): Promise<LeadRow> {
  const [row] = await db
    .insert(exampleLeads)
    .values({ tenantId, ownerUserId, ...input })
    .returning()
  if (!row) throw new Error('insert returned no row')
  return row
}

export async function updateLead(
  db: Database,
  tenantId: string,
  id: string,
  changes: UpdateLead
): Promise<LeadRow | undefined> {
  const [row] = await db
    .update(exampleLeads)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(exampleLeads.tenantId, tenantId), eq(exampleLeads.id, id)))
    .returning()
  return row
}

export async function deleteLead(db: Database, tenantId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(exampleLeads)
    .where(and(eq(exampleLeads.tenantId, tenantId), eq(exampleLeads.id, id)))
    .returning({ id: exampleLeads.id })
  return rows.length > 0
}

export async function setLeadOwner(
  db: Database,
  tenantId: string,
  id: string,
  ownerUserId: string | null
): Promise<LeadRow | undefined> {
  const [row] = await db
    .update(exampleLeads)
    .set({ ownerUserId, updatedAt: new Date() })
    .where(and(eq(exampleLeads.tenantId, tenantId), eq(exampleLeads.id, id)))
    .returning()
  return row
}

/**
 * Whether `userId` is one of this organisation's own people: a lead is only ever given to one, never
 * to an outside person holding an `external` role.
 */
export async function isMember(ctx: RequestCtx, userId: string): Promise<boolean> {
  const { db, tenantId } = ctx
  const [row] = await db
    .select({ role: tenantUsers.role })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
    .limit(1)
  return row !== undefined && !isExternalRole(ctx, row.role)
}

export async function scoreLead(
  db: Database,
  tenantId: string,
  id: string,
  score: number,
  stage: LeadStage
): Promise<void> {
  await db
    .update(exampleLeads)
    .set({ score, stage, updatedAt: new Date() })
    .where(and(eq(exampleLeads.tenantId, tenantId), eq(exampleLeads.id, id)))
}

/** Hands `userId`'s open (not lost) leads back to the pool; returns how many. */
export async function releaseLeadsOf(
  db: Database,
  tenantId: string,
  userId: string
): Promise<number> {
  const rows = await db
    .update(exampleLeads)
    .set({ ownerUserId: null, updatedAt: new Date() })
    .where(
      and(
        eq(exampleLeads.tenantId, tenantId),
        eq(exampleLeads.ownerUserId, userId),
        ne(exampleLeads.stage, 'lost')
      )
    )
    .returning({ id: exampleLeads.id })
  return rows.length
}

/**
 * The funnel from the count of leads in each stage. A pipeline stage's `reached` is its own count
 * plus every later pipeline stage's: a lead in `proposal` went through `new`, `contacted` and
 * `qualified` to get there. `lost` is counted apart, since the stage a lost lead left from is not
 * kept on the row.
 */
export function funnelOf(counts: Partial<Record<LeadStage, number>>): LeadFunnel {
  let reached = 0
  const stages = [...PIPELINE_STAGES].reverse().map(stage => {
    const current = counts[stage] ?? 0
    reached += current
    return { stage, current, reached }
  })
  const lost = counts.lost ?? 0
  return { stages: stages.reverse(), lost, total: reached + lost }
}

/** The funnel in ONE grouped read: a count per stage, never a query per stage. */
export async function leadFunnel(db: Database, tenantId: string): Promise<LeadFunnel> {
  const rows = await db
    .select({ stage: exampleLeads.stage, count: count() })
    .from(exampleLeads)
    .where(eq(exampleLeads.tenantId, tenantId))
    .groupBy(exampleLeads.stage)
  return funnelOf(Object.fromEntries(rows.map(r => [r.stage, Number(r.count)])))
}

/**
 * One lead's history: the activity rows this domain wrote about it, newest first, with the name
 * of whoever acted. Read here, from the kit's `activity_events` (a declared query target), rather
 * than through the kit's activity feed: that feed is the organisation's audit log, read by admins
 * only, while a lead's history is for whoever may read the lead.
 */
export async function leadActivity(
  db: Database,
  tenantId: string,
  leadId: string,
  limit = 50
): Promise<LeadActivity[]> {
  const rows = await db
    .select({
      id: activityEvents.id,
      type: activityEvents.type,
      metadata: activityEvents.metadata,
      createdAt: activityEvents.createdAt,
      actorName: users.name,
    })
    .from(activityEvents)
    .leftJoin(users, eq(users.id, activityEvents.userId))
    .where(
      and(
        eq(activityEvents.tenantId, tenantId),
        eq(activityEvents.subjectType, EXAMPLE_LEAD_SUBJECT),
        eq(activityEvents.subjectId, leadId)
      )
    )
    .orderBy(newestFirst(activityEvents.createdAt))
    .limit(limit)
  return rows.map(r => ({ ...r, metadata: r.metadata ?? {} }))
}
