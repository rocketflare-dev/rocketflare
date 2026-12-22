/**
 * The integrations the reader may manage, one per item in the settings sidebar. Who gets an item is
 * the app's `guard` (the feature flag plus the role matrix) and then the matrix asked about THAT
 * integration (`manage Integration`), never a role name. The list is in the overview's order, so
 * "the first integration" is the first item. The overview is read only when the guard passes.
 */
import type { IntegrationOverviewItem } from '@rocketflare/kit-contracts/integrations'
import { instanceOf } from '../components/permissions/AbilityContext'
import { cardStatus, needsAttention, ownerOf } from '../display/integrations'
import { useIntegrationOverview } from './useIntegrations'
import { type NavGuard, useNavGuard } from './useNavGuard'
import { usePermissions } from './usePermissions'

export interface ManageableIntegration {
  item: IntegrationOverviewItem
  /** Its state is one a person should look at: needs attention, reconnect needed or an error. */
  attention: boolean
}

export function useManageableIntegrations(guard: NavGuard): {
  integrations: ManageableIntegration[]
  isLoading: boolean
} {
  const canAccess = useNavGuard()
  const { can } = usePermissions()
  const open = canAccess(guard)
  const { data, isLoading } = useIntegrationOverview(open)
  if (!open || !data) return { integrations: [], isLoading: open && isLoading }
  return {
    isLoading: false,
    integrations: data.items
      .filter(item =>
        can('manage', instanceOf('Integration', { integrationId: item.integration.id }))
      )
      .map(item => ({ item, attention: needsAttention(cardStatus(ownerOf(item, 'org'))) })),
  }
}
