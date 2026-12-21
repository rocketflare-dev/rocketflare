/**
 * A lead's stage as the kit's `.status-badge`: the stage's words, and a tone from the stylesheet's
 * own vocabulary (`data-status`), so the badge themes with the app. `lost` is the quiet tone: a
 * lead that left the pipeline is not a failure of anyone's.
 */

import { LEAD_STAGE_LABELS, type LeadStage } from '@rocketflare/kit-examples/example-sales/shared'

const TONE: Record<LeadStage, string> = {
  new: 'draft',
  contacted: 'pending',
  qualified: 'in-progress',
  proposal: 'awaiting-review',
  won: 'completed',
  lost: 'archived',
}

export function StageBadge({ stage }: { stage: LeadStage }) {
  return (
    <span className="status-badge" data-status={TONE[stage]}>
      {LEAD_STAGE_LABELS[stage]}
    </span>
  )
}
