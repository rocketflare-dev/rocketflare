/** Membership role chip. Classes come from a finite prop → safelisted in styles/kit.css. */
import { type MembershipRole, roleLabel } from '@rocketflare/shared/tenants'

const ROLE_CLASS: Record<MembershipRole, string> = {
  owner: 'badge-primary',
  admin: 'badge-secondary',
  member: 'badge-ghost',
  support: 'badge-warning',
}

export function RoleBadge({ role, className = '' }: { role: MembershipRole; className?: string }) {
  return (
    <span className={`badge badge-sm ${ROLE_CLASS[role]} ${className}`}>{roleLabel(role)}</span>
  )
}
