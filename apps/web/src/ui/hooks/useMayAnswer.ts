/**
 * Whether the signed-in person may answer a run's ask, by the agent's approver policy: under
 * `approvers: 'admin'` only an administrator (`manage TenantMember`: owner, admin, support, global
 * admin); otherwise anyone who can see the run (the server narrows it to the requester and the
 * administrators). Mirrored client-side so the action panel can show one sentence instead of a
 * form; the SERVER decides — a member under `approvers: 'admin'` gets a 403 either way.
 */
import type { AgentApprovers } from '@rocketflare/shared/ai/interrupts'
import { usePermissions } from '@/ui/hooks/usePermissions'

/** Pure: the approver policy against what the person holds. */
export function mayAnswer(approvers: AgentApprovers, isAdminLevel: boolean): boolean {
  return approvers === 'admin' ? isAdminLevel : true
}

export function useMayAnswer(approvers: AgentApprovers): boolean {
  const { isAdminLevel } = usePermissions()
  return mayAnswer(approvers, isAdminLevel())
}
