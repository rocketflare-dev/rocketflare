/**
 * `/settings/integrations`, the address Home and emails use: it opens the first integration the
 * reader may manage (`useManageableIntegrations`, the same order as the sidebar), keeping what the sign-in
 * redirect carried; with none it opens AI tool connections, where an admin adds one, or says there
 * is nothing in plain words.
 */
import { LinkIcon } from '@heroicons/react/24/outline'
import { EmptyState, PageHeader } from '@rocketflare/kit-ui/components/shared'
import { LoadingIndicator } from '@rocketflare/kit-ui/components/shell/LoadingIndicator'
import { useManageableIntegrations } from '@rocketflare/kit-ui/hooks/useManageableIntegrations'
import { useManageableMcpServers } from '@rocketflare/kit-ui/hooks/useManageableMcpServers'
import { Navigate, useLocation } from 'react-router'
import {
  INTEGRATIONS_SETTINGS_GUARD,
  integrationSettingsPath,
  MCP_OVERVIEW_TAB,
} from '../integrations-guards'

export default function IntegrationsLanding() {
  const { search } = useLocation()
  const { integrations, isLoading } = useManageableIntegrations(INTEGRATIONS_SETTINGS_GUARD)
  const mcp = useManageableMcpServers()
  const first = integrations[0]
  if (isLoading || mcp.isLoading) return <LoadingIndicator fullPage />
  if (first) {
    return (
      <Navigate to={`${integrationSettingsPath(first.item.integration.id)}${search}`} replace />
    )
  }
  // With no integration of its own to open, an admin lands where AI tool connections are added.
  if (mcp.open)
    return (
      <Navigate
        to={`/settings?tab=${MCP_OVERVIEW_TAB}${search ? `&${search.slice(1)}` : ''}`}
        replace
      />
    )
  return (
    <div className="max-w-6xl">
      <PageHeader title="Integrations" description="Connect the services your team uses." />
      <EmptyState
        icon={LinkIcon}
        message="Nothing to connect yet"
        description="There are no integrations you can manage here."
      />
    </div>
  )
}
