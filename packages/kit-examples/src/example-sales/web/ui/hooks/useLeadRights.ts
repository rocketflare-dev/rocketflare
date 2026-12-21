/**
 * What the reader may do to one lead, mirrored from the server's rules so the page offers only
 * what would succeed (the server decides): edit, move, assign and qualify with `update` on leads;
 * delete as the lead's owner (with `update`) or with `delete` (the organisation's owner and admins).
 */

import { EXAMPLE_LEAD_SUBJECT } from '@rocketflare/kit-examples/example-sales/shared'
import { useAuth, usePermissions } from '@rocketflare/kit-sdk/ui-kit'

export interface LeadRights {
  edit: boolean
  remove: boolean
}

export function leadRights(input: {
  canUpdate: boolean
  canDelete: boolean
  userId: string | undefined
  ownerUserId: string | null
}): LeadRights {
  const owns = input.userId !== undefined && input.ownerUserId === input.userId
  return { edit: input.canUpdate, remove: input.canDelete || (input.canUpdate && owns) }
}

export function useLeadRights(ownerUserId: string | null): LeadRights {
  const { can } = usePermissions()
  const { user } = useAuth()
  return leadRights({
    canUpdate: can('update', EXAMPLE_LEAD_SUBJECT),
    canDelete: can('delete', EXAMPLE_LEAD_SUBJECT),
    userId: user?.id,
    ownerUserId,
  })
}
