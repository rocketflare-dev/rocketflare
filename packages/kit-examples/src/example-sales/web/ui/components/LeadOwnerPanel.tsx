/**
 * Who owns the lead, and whether HR has them away today. The availability line is `example-hr`'s
 * answer, read by this domain's server through HR's `public.ts` (the `dependsOn` edge), so HR's
 * own rule on who may read leave applies; when HR cannot say, the line says so. Reassigning asks
 * HR again: a person on leave today is refused, and the error says why.
 */

import type { LeadDetail } from '@rocketflare/kit-examples/example-sales/shared'
import { SectionPanel, useAuth } from '@rocketflare/kit-sdk/ui-kit'
import { useAssignLead, useLeadOwners } from '../hooks/useLeads'
import { OwnerAvatar } from './OwnerAvatar'

function availability(lead: LeadDetail): { text: string; status: string } | null {
  if (!lead.owner) return null
  if (lead.ownerOnLeave === null)
    return { text: 'HR can’t say whether they’re away', status: 'idle' }
  return lead.ownerOnLeave
    ? { text: 'On leave today, per HR', status: 'awaiting-review' }
    : { text: 'At work today, per HR', status: 'active' }
}

export function LeadOwnerPanel({ lead, canAssign }: { lead: LeadDetail; canAssign: boolean }) {
  const { user } = useAuth()
  const assign = useAssignLead()
  const owners = useLeadOwners(canAssign)
  const away = availability(lead)
  const to = (ownerUserId: string | null) => assign.mutate({ id: lead.id, ownerUserId })
  return (
    <SectionPanel title="Owner">
      <div className="space-y-2">
        <OwnerAvatar owner={lead.owner} withName />
        {away && (
          <p>
            <span className="status-badge" data-status={away.status}>
              {away.text}
            </span>
          </p>
        )}
      </div>
      {canAssign && (
        <div className="mt-4 space-y-3 border-t border-[color:var(--border-subtle)] pt-4">
          {owners.data && (
            <label className="block text-sm">
              <span className="mb-1 block text-secondary">Give it to</span>
              <select
                className="select select-bordered select-sm w-full pointer-coarse:min-h-11"
                value={lead.ownerUserId ?? ''}
                disabled={assign.isPending}
                onChange={e => to(e.target.value || null)}
              >
                <option value="">Nobody (the pool)</option>
                {owners.data.items.map(member => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {user && lead.ownerUserId !== user.id && (
              <button
                type="button"
                className="btn btn-sm pointer-coarse:min-h-11"
                disabled={assign.isPending}
                onClick={() => to(user.id)}
              >
                Assign to me
              </button>
            )}
            {lead.ownerUserId && (
              <button
                type="button"
                className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
                disabled={assign.isPending}
                onClick={() => to(null)}
              >
                Back to the pool
              </button>
            )}
          </div>
        </div>
      )}
    </SectionPanel>
  )
}
