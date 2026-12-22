/**
 * Settings → Integrations → one integration: its card (status, the one button that fixes it, who can
 * connect, the details) and, when the unit that declares it has settings of its own, those below.
 * The sidebar lists one item per integration (`useManageableIntegrations`); the cards, their words and what
 * a person may do are the kit's (`components/integrations`), over the role matrix; this is its frame.
 */
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import type { ReactNode } from 'react'
import { integrationSettingsPath } from '../integrations-guards'

export default function IntegrationPage({
  integrationId,
  children,
}: {
  integrationId: string
  /** The declaring unit's own settings tab content, shown under the card. */
  children?: ReactNode
}) {
  return (
    <div className="space-y-8">
      <IntegrationCards
        scope="org"
        only={integrationId}
        returnTo={integrationSettingsPath(integrationId)}
      />
      {children}
    </div>
  )
}
