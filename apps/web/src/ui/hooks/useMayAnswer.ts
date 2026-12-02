/**
 * Whether the signed-in person may answer a run's ask, by the agent's approver policy: under
 * `approvers: 'admin'` only an administrator (`manage TenantMember`: owner, admin, support, global
 * admin); otherwise whoever may act on the run. Their OWN run is asked of the session's rules
 * (`update` on the run: the matrix may withhold it); a run they can see but did not start reached
 * them as an administrator or an assignee, whom the server lets answer. Mirrored client-side so the
 * action panel can show one sentence instead of a form; the SERVER decides — a member under
 * `approvers: 'admin'` gets a 403 either way.
 */
import type { AgentApprovers } from '@rocketflare/shared/ai/interrupts'
import { instanceOf } from '@/ui/components/permissions/AbilityContext'
import { useAuth } from '@/ui/hooks/useAuth'
import { usePermissions } from '@/ui/hooks/usePermissions'

/** Pure: the approver policy against what the person holds. */
export function mayAnswer(
  approvers: AgentApprovers,
  isAdminLevel: boolean,
  mayActOnOwnRun = true
): boolean {
  return approvers === 'admin' ? isAdminLevel : mayActOnOwnRun
}

/** The run, as far as the rules read it. */
type RunFields = { agentKey: string; requestedByUserId: string | null; domain?: string }

export function useMayAnswer(approvers: AgentApprovers, run: RunFields): boolean {
  const { isAdminLevel, can } = usePermissions()
  const { user } = useAuth()
  const own = run.requestedByUserId !== null && run.requestedByUserId === user?.id
  return mayAnswer(
    approvers,
    isAdminLevel(),
    !own || can('update', instanceOf('AgentRun', { ...run, domain: run.domain ?? 'core' }))
  )
}
