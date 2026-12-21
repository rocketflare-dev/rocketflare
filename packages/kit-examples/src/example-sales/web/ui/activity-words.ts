/** A lead's activity row as a sentence, in the product's words (never the raw event type). */

import {
  LEAD_ACTIVITY,
  LEAD_STAGE_LABELS,
  type LeadActivity,
  leadStageSchema,
} from '@rocketflare/kit-examples/example-sales/shared'

const stageWord = (value: unknown) => {
  const stage = leadStageSchema.safeParse(value)
  return stage.success ? LEAD_STAGE_LABELS[stage.data] : 'another stage'
}

const list = (value: unknown) =>
  Array.isArray(value) && value.length > 0 ? value.join(', ') : 'its details'

export function activitySentence(row: Pick<LeadActivity, 'type' | 'metadata'>): string {
  const m = row.metadata
  switch (row.type) {
    case LEAD_ACTIVITY.created:
      return 'added the lead'
    case LEAD_ACTIVITY.moved:
      return `moved it from ${stageWord(m.from)} to ${stageWord(m.to)}`
    case LEAD_ACTIVITY.updated:
      return `edited ${list(m.fields)}`
    case LEAD_ACTIVITY.assigned:
      return m.ownerUserId ? 'gave it a new owner' : 'put it back in the pool'
    case LEAD_ACTIVITY.qualifyStarted:
      return 'asked the qualify agent to score it'
    case LEAD_ACTIVITY.qualified:
      return m.from === m.to
        ? `scored it ${String(m.score)}`
        : `scored it ${String(m.score)}, which moved it to ${stageWord(m.to)}`
    default:
      return 'changed it'
  }
}
