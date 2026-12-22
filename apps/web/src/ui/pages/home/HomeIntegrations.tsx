/**
 * Home's "Integrations need attention": one line per connection that is not working, in plain
 * words (what happened, what to do) with the one button that fixes it. Not on the page at all when
 * everything works: the part is `null`, and a section that says "all fine" is noise.
 */
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { SectionPanel } from '@rocketflare/kit-ui/components/shared'
import { useHomeSummary } from '@rocketflare/kit-ui/hooks/useHome'
import { Link } from 'react-router'

/** Where the person goes to fix it. */
export const INTEGRATIONS_PATH = '/settings/integrations'

export function HomeIntegrations() {
  const { data } = useHomeSummary()
  const part = data?.integrations
  if (!part || part.items.length === 0) return null
  const more = part.total - part.items.length
  return (
    <SectionPanel title="Integrations need attention">
      <ul className="space-y-3">
        {part.items.map(item => (
          <li key={item.connectionId} className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <ExclamationTriangleIcon
                className={`mt-0.5 size-5 shrink-0 ${item.status === 'reconnect_needed' ? 'text-error' : 'text-warning'}`}
                aria-hidden
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {item.title} <span className="font-normal text-muted">· {item.statusLabel}</span>
                </p>
                <p className="text-sm text-secondary">{item.message}</p>
              </div>
            </div>
            {item.action && (
              <Link to={INTEGRATIONS_PATH} className="btn btn-sm btn-primary shrink-0">
                {item.action}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="mt-3 text-xs text-muted">
          <Link to={INTEGRATIONS_PATH} className="link">
            {more === 1 ? '1 more needs attention' : `${more} more need attention`}
          </Link>
        </p>
      )}
    </SectionPanel>
  )
}
