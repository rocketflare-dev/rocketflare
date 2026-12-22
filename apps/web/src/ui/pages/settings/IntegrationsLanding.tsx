/**
 * `/settings/integrations`, the address Home and emails use: it opens the first integration the
 * reader may manage (`useManageableIntegrations`, the same order as the sidebar), keeping what the sign-in
 * redirect carried; with none, it says so in plain words.
 */
import { LinkIcon } from '@heroicons/react/24/outline'
import { EmptyState, PageHeader } from '@rocketflare/kit-ui/components/shared'
import { LoadingIndicator } from '@rocketflare/kit-ui/components/shell/LoadingIndicator'
import { useManageableIntegrations } from '@rocketflare/kit-ui/hooks/useManageableIntegrations'
import { Navigate, useLocation } from 'react-router'
import { INTEGRATIONS_SETTINGS_GUARD, integrationSettingsPath } from '../integrations-guards'

export default function IntegrationsLanding() {
  const { search } = useLocation()
  const { integrations, isLoading } = useManageableIntegrations(INTEGRATIONS_SETTINGS_GUARD)
  const first = integrations[0]
  if (isLoading) return <LoadingIndicator fullPage />
  if (first) {
    return (
      <Navigate to={`${integrationSettingsPath(first.item.integration.id)}${search}`} replace />
    )
  }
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
