import { useGroups, useMyGroups } from '@/ui/hooks/useGroups'
import { usePermissions } from '@/ui/hooks/usePermissions'

/**
 * The groups this person may share with: every group in the tenant for an admin, their own
 * for a member — exactly what `resolveRequestedVisibility` will accept from them, so the picker
 * cannot offer something the save would refuse.
 */
export function useShareableGroups() {
  const { can } = usePermissions()
  const isAdmin = can('manage', 'Group')
  const all = useGroups(undefined, isAdmin)
  const mine = useMyGroups()
  return isAdmin ? (all.data?.items ?? []) : (mine.data?.items ?? [])
}
