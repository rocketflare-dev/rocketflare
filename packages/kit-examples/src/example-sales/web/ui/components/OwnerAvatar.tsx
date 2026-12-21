/** A lead's owner as the kit's avatar (initials when there is no picture), or "In the pool". */

import type { LeadListItem } from '@rocketflare/kit-examples/example-sales/shared'
import { Avatar } from '@rocketflare/kit-sdk/ui-kit'

export function OwnerAvatar({
  owner,
  withName = false,
}: {
  owner: LeadListItem['owner']
  withName?: boolean
}) {
  if (!owner) return <span className="text-xs text-muted">In the pool</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-2" title={owner.name}>
      <Avatar person={owner} size="sm" />
      {withName ? (
        <span className="truncate text-sm">{owner.name}</span>
      ) : (
        <span className="sr-only">Owner: {owner.name}</span>
      )}
    </span>
  )
}
