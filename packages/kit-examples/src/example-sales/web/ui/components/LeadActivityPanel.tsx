/** A lead's history, newest first: who did what to it, in words, and when. */

import {
  EmptyState,
  formatDateTime,
  SectionPanel,
  SkeletonRows,
  timeAgo,
} from '@rocketflare/kit-sdk/ui-kit'
import { activitySentence } from '../activity-words'
import { useLeadActivity } from '../hooks/useLeads'

export function LeadActivityPanel({ leadId }: { leadId: string }) {
  const activity = useLeadActivity(leadId)
  return (
    <SectionPanel title="Activity">
      {activity.isLoading ? (
        <SkeletonRows rows={3} />
      ) : !activity.data || activity.data.items.length === 0 ? (
        <EmptyState
          size="sm"
          message={
            activity.isError ? 'The history could not be loaded' : 'Nothing has happened yet'
          }
          description={activity.isError ? undefined : 'Moves, edits and scores show up here.'}
        />
      ) : (
        <ol className="divide-y divide-[color:var(--border-subtle)]">
          {activity.data.items.map(row => (
            <li
              key={row.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5 text-sm"
            >
              <span>
                <span className="font-medium">{row.actorName ?? 'An agent'}</span>{' '}
                {activitySentence(row)}
              </span>
              <time
                className="text-xs text-muted"
                dateTime={row.createdAt.toISOString()}
                title={formatDateTime(row.createdAt)}
              >
                {timeAgo(row.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </SectionPanel>
  )
}
