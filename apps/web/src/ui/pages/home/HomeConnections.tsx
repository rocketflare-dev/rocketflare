/**
 * Home's "Connect your accounts": one line per account the reader's agents would use for them and
 * that they have not connected yet (or that stopped working), each with the service's logo, a plain
 * reason and the one button. Not on the page at all when nothing is outstanding: the part is `null`.
 * Connect starts the person's own sign-in and brings them back here.
 */
import { IntegrationMark } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { SectionPanel } from '@rocketflare/kit-ui/components/shared'
import {
  startsOnHome,
  useOutstandingConnections,
  useStartHomeConnection,
} from '@rocketflare/kit-ui/hooks/useHomeConnections'
import { Link } from 'react-router'
import { MY_CONNECTIONS_PATH } from '../integrations-guards'

export function HomeConnections() {
  const { items, total } = useOutstandingConnections()
  const { start, pending, failed } = useStartHomeConnection()
  if (items.length === 0) return null
  const more = total - items.length
  return (
    <SectionPanel title="Connect your accounts">
      <ul className="space-y-3">
        {items.map(item => (
          <li key={item.key} className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <IntegrationMark title={item.title} iconUrl={item.iconUrl} />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{item.title}</p>
                <p className="text-sm text-secondary">{item.reason}</p>
              </div>
            </div>
            {startsOnHome(item) ? (
              <button
                type="button"
                className="btn btn-sm btn-primary shrink-0 pointer-coarse:min-h-11"
                disabled={pending}
                onClick={() => void start(item).catch(() => undefined)}
              >
                {item.action}
              </button>
            ) : (
              <Link
                to={MY_CONNECTIONS_PATH}
                className="btn btn-sm btn-primary shrink-0 pointer-coarse:min-h-11"
              >
                {item.action}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-error">
          That did not start. Try again in a moment.
        </p>
      )}
      {more > 0 && (
        <p className="mt-3 text-sm text-muted">
          <Link to={MY_CONNECTIONS_PATH} className="link">
            {more === 1 ? '1 more to connect' : `${more} more to connect`}
          </Link>
        </p>
      )}
    </SectionPanel>
  )
}
