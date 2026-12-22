/**
 * Settings → Integrations: one card per integration the organisation can connect, each with its
 * status and the one button that fixes it. The cards, their words and what a person may do are the
 * kit's (`components/integrations`), over the role matrix; this tab is its frame.
 */
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { INTEGRATIONS_SETTINGS_PATH } from '../integrations-guards'

export default function IntegrationsSettings() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-secondary">
        Connect the services your team uses. Each card shows whether it is working, and what to do
        when it is not.
      </p>
      <IntegrationCards scope="org" returnTo={INTEGRATIONS_SETTINGS_PATH} />
    </div>
  )
}
