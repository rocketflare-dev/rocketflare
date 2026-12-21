/**
 * Qualifying from the lead: a button that starts the qualify agent through this domain's own
 * route (`ctx.startAgentRun`), then the run itself, live, with the kit's run blocks (the timeline
 * and the status badge from `@rocketflare/kit-sdk/ui-runs`). The run's id rides in the address
 * (`?run=`), so a reload keeps watching it. When it settles, the lead is read again and its score
 * and stage show in Details.
 */

import type { AgentRunWithEvents } from '@rocketflare/kit-contracts/registry/agents'
import { SectionPanel, SkeletonRows } from '@rocketflare/kit-sdk/ui-kit'
import {
  RunStatusBadge,
  RunTimeline,
  runOwesAnswer,
  useLiveRun,
} from '@rocketflare/kit-sdk/ui-runs'
import { Link } from 'react-router'
import { useLeadQualifyRun } from '../hooks/useLeadQualifyRun'

export function LeadQualifyPanel({
  runId,
  canQualify,
  starting,
  onQualify,
}: {
  runId: string | null
  canQualify: boolean
  starting: boolean
  onQualify: () => void
}) {
  const run = useLeadQualifyRun(runId)
  const owes = run.data ? runOwesAnswer(run.data.status) : false
  return (
    <SectionPanel
      title="Qualify"
      description="The example agent scores the lead and asks HR whether its owner is away."
      actions={
        canQualify && (
          <button
            type="button"
            className="btn btn-sm btn-primary pointer-coarse:min-h-11"
            disabled={starting || owes}
            onClick={onQualify}
          >
            {owes ? 'Qualifying…' : runId ? 'Qualify again' : 'Qualify lead'}
          </button>
        )
      }
    >
      {!runId ? (
        <p className="text-sm text-muted">
          {canQualify
            ? 'A New or Contacted lead moves to Qualified at a score of 60 or more, otherwise to Lost; a lead further along keeps its stage.'
            : 'You can read this lead but not qualify it.'}
        </p>
      ) : run.isLoading ? (
        <SkeletonRows rows={3} />
      ) : !run.data ? (
        <p className="text-sm text-muted">This run could not be loaded.</p>
      ) : (
        <LiveRun run={run.data} />
      )}
    </SectionPanel>
  )
}

function LiveRun({ run }: { run: AgentRunWithEvents }) {
  useLiveRun(run)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RunStatusBadge status={run.status} />
        <Link to={`/agents/runs/${run.id}`} className="link text-sm">
          Open the run
        </Link>
      </div>
      <RunTimeline events={run.events} settled={!runOwesAnswer(run.status)} />
      {run.error && <p className="text-sm text-error">{run.error}</p>}
    </div>
  )
}
