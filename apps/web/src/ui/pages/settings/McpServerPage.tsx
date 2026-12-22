/**
 * Settings → AI tool connections → one connection: its card (its logo, name and host, the status,
 * the one button that fixes it, each tool's choice of Always allow, Needs approval or Off, the
 * details), and what the sign-in redirect
 * said when it brought the person back. The card and its words are the kit's
 * (`components/integrations`); this is its frame.
 */
import {
  Outcome,
  useRedirectOutcome,
} from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { McpServerCard } from '@rocketflare/kit-ui/components/integrations/McpServerCard'
import { useIntegrationMcpServers } from '@rocketflare/kit-ui/hooks/useMcpServers'
import { mcpServerSettingsPath } from '../integrations-guards'

export default function McpServerPage({ serverId, slug }: { serverId: string; slug: string }) {
  const { outcome, dismiss } = useRedirectOutcome()
  const servers = useIntegrationMcpServers()
  const title = servers.data?.items.find(s => s.id === serverId)?.title ?? 'The account'
  return (
    <div className="space-y-4">
      <Outcome
        connectedName={outcome.connected ? title : null}
        error={outcome.error}
        onDismiss={dismiss}
      />
      <ul className="space-y-3">
        <McpServerCard serverId={serverId} scope="org" returnTo={mcpServerSettingsPath(slug)} />
      </ul>
    </div>
  )
}
