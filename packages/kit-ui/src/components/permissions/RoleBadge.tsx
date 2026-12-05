/**
 * Membership role chip: the label and tone the app's role contracts give (`useContracts().roles`),
 * so a role the app added reads as it declared. A role the app no longer declares shows its key.
 * Classes come from a finite map, so every one is in the source the stylesheet scans.
 */
import { type RoleTone, roleIn } from '@rocketflare/kit-contracts/registry/roles'
import { useContracts } from '../../kit-ui'

const TONE_CLASS: Record<RoleTone, string> = {
  primary: 'badge-primary',
  secondary: 'badge-secondary',
  accent: 'badge-accent',
  info: 'badge-info',
  warning: 'badge-warning',
  ghost: 'badge-ghost',
}

export function RoleBadge({ role, className = '' }: { role: string; className?: string }) {
  const contract = roleIn(useContracts().roles, role)
  return (
    <span className={`badge badge-sm ${TONE_CLASS[contract?.tone ?? 'ghost']} ${className}`}>
      {contract?.label ?? role}
    </span>
  )
}
