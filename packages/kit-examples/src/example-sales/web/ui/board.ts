/**
 * The board's rules as pure functions, tested without a screen: which column a lead is in, what a
 * move does to the cached list and funnel before the server answers, and how wide each funnel bar
 * is. The page and the hooks only call them.
 */

import {
  LEAD_STAGES,
  type LeadFunnel,
  type LeadListItem,
  type LeadStage,
  PIPELINE_STAGES,
} from '@rocketflare/kit-examples/example-sales/shared'

export interface BoardColumn {
  stage: LeadStage
  leads: LeadListItem[]
}

/** One column per stage, in pipeline order, `lost` last; each keeps the list's order (newest first). */
export function boardColumns(leads: readonly LeadListItem[]): BoardColumn[] {
  return LEAD_STAGES.map(stage => ({ stage, leads: leads.filter(lead => lead.stage === stage) }))
}

/** The list with one lead moved to `stage`: what the board shows while the save is in flight. */
export function withLeadMoved<T extends { id: string; stage: LeadStage }>(
  leads: readonly T[],
  id: string,
  stage: LeadStage
): T[] {
  return leads.map(lead => (lead.id === id ? { ...lead, stage } : lead))
}

/** The funnel recomputed from its stages' current counts, as the server's `funnelOf` does. */
export function funnelWithMove(funnel: LeadFunnel, from: LeadStage, to: LeadStage): LeadFunnel {
  if (from === to) return funnel
  const counts: Record<LeadStage, number> = {
    new: 0,
    contacted: 0,
    qualified: 0,
    proposal: 0,
    won: 0,
    lost: funnel.lost,
  }
  for (const row of funnel.stages) counts[row.stage] = row.current
  counts[from] = Math.max(0, counts[from] - 1)
  counts[to] += 1
  let reached = 0
  const stages = [...PIPELINE_STAGES].reverse().map(stage => {
    reached += counts[stage]
    return { stage, current: counts[stage], reached }
  })
  return { stages: stages.reverse(), lost: counts.lost, total: reached + counts.lost }
}

/** A funnel bar's width as a share of every lead (lost included), 0–100, never NaN. */
export function funnelShare(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0
}

/** The stages a lead can be moved to from the menu: every one but its own. */
export function moveTargets(stage: LeadStage): LeadStage[] {
  return LEAD_STAGES.filter(s => s !== stage)
}

/** The data a dragged card carries: the lead's id under the domain's own type. */
export const LEAD_DRAG_TYPE = 'application/x-example-sales-lead'
