/**
 * Admin → Integrations: for each integration, how many connections are in each state across the
 * deployment. Counts only: the server returns no organisation, person or label.
 */
import { LinkIcon } from '@heroicons/react/24/outline'
import { INTEGRATION_STATE_LABELS } from '@rocketflare/kit-contracts/integrations'
import { EmptyState, SectionPanel, SkeletonRows } from '@rocketflare/kit-ui/components/shared'
import { useAdminIntegrationCounts } from '@rocketflare/kit-ui/hooks/useIntegrations'
import { useOrgWords } from '@rocketflare/kit-ui/kit-ui'

const STATES = ['healthy', 'degraded', 'needs_reconnect', 'error', 'disconnected'] as const

export default function AdminIntegrations() {
  const { data, isLoading } = useAdminIntegrationCounts()
  const words = useOrgWords()
  return (
    <SectionPanel
      flush
      title="Integrations"
      description={`How many connections are working, across every ${words.organisation}. Counts only.`}
    >
      {isLoading || !data ? (
        <div className="px-5 pb-5">
          <SkeletonRows rows={3} />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={LinkIcon} message="No integrations in this app" />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Integration</th>
                <th className="text-right">{words.Organisations}</th>
                {STATES.map(s => (
                  <th key={s} className="text-right">
                    {INTEGRATION_STATE_LABELS[s]}
                    {s === 'error' ? ' (other)' : ''}
                  </th>
                ))}
                <th className="text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map(item => (
                <tr key={item.integrationId}>
                  <td className="font-medium">
                    {item.title}
                    <span className="block text-xs text-muted font-normal">
                      {item.integrationId}
                    </span>
                  </td>
                  <td className="text-right tabular-nums">{item.organisations}</td>
                  {STATES.map(s => (
                    <td key={s} className="text-right tabular-nums">
                      {item.counts[s]}
                    </td>
                  ))}
                  <td className="text-right tabular-nums">{item.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionPanel>
  )
}
