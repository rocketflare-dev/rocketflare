/**
 * Home's activity feed (core, admin-level — the activity log's own rule): what just happened, in
 * plain words (`activitySentence`), consecutive repeats by one person folded into one line
 * (`groupActivity`). Home's one authored motion: an item that arrives while you
 * watch — Home re-reads itself on the realtime nudge behind it — slides in. Items already there
 * on the first render never move, and `prefers-reduced-motion` turns it off (`.activity-arrive`).
 */
import { ClockIcon } from '@heroicons/react/24/outline'
import {
  EmptyState,
  SectionPanel,
  SectionPanelSkeleton,
} from '@rocketflare/kit-ui/components/shared'
import { activityGroupSentenceIn, groupActivity } from '@rocketflare/kit-ui/display/activity-words'
import { timeAgoShort } from '@rocketflare/kit-ui/display/format'
import { useArrivals } from '@rocketflare/kit-ui/hooks/useArrivals'
import { useHomeSummary } from '@rocketflare/kit-ui/hooks/useHome'
import { useContracts, useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import { Link } from 'react-router'

export function HomeActivity() {
  const { data, isLoading } = useHomeSummary()
  const { roles } = useContracts()
  const words = useOrgWords()
  const items = data?.activity ?? []
  // "Marcus started 4 conversations" rather than the same line four times.
  const groups = groupActivity(items)
  const arrived = useArrivals(
    groups.map(g => g.event.id),
    Boolean(data?.activity)
  )
  if (isLoading) return <SectionPanelSkeleton rows={4} />
  if (!data?.activity) return null

  return (
    <SectionPanel
      title="Activity"
      actions={
        <Link to="/activity" className="btn btn-ghost btn-xs">
          All activity
        </Link>
      }
    >
      {items.length === 0 ? (
        <EmptyState icon={ClockIcon} message="Nothing has happened yet" size="sm" />
      ) : (
        <ul className="-my-1.5 text-sm" aria-live="polite" aria-relevant="additions">
          {groups.map(({ event, count }) => (
            <li
              key={event.id}
              data-arrived={arrived.has(event.id) || undefined}
              className={`flex items-baseline justify-between gap-3 py-1.5 ${arrived.has(event.id) ? 'activity-arrive' : ''}`}
            >
              <span className="min-w-0">
                {activityGroupSentenceIn({ event, count }, roles, words)}
              </span>
              <time
                dateTime={event.createdAt.toISOString()}
                title={event.createdAt.toLocaleString()}
                className="text-xs text-muted whitespace-nowrap tabular-nums"
              >
                {timeAgoShort(event.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </SectionPanel>
  )
}
