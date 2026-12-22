/**
 * The count beside My connections in the account menu: how many of the reader's own accounts are
 * still to connect (the same read as Home's "Connect your accounts"). Nothing when there are none.
 */
import { useOutstandingConnections } from '../../hooks/useHomeConnections'

export function OutstandingConnectionsBadge() {
  const { total } = useOutstandingConnections()
  if (total === 0) return null
  return (
    <span
      className="badge badge-primary badge-sm ml-auto tabular-nums"
      role="status"
      aria-label={total === 1 ? '1 account to connect' : `${total} accounts to connect`}
    >
      {total}
    </span>
  )
}
