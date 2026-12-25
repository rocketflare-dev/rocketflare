/**
 * `/example-sales/:id` — one lead, as a page: its details (edited in place), its owner and whether
 * HR has them away, the qualify agent run live from here, its history, and a chat about the lead at
 * the side, whose changes reach the page as anyone else's do (the leads' nudge); while its assistant
 * works, nothing is saved from here (`useChatPanel().busy`). Delete sits behind a
 * confirmation, offered to the lead's owner and to admins.
 */

import { BriefcaseIcon, TrashIcon } from '@heroicons/react/24/outline'
import {
  EXAMPLE_SALES_LEAD_CHAT,
  type LeadDetail,
} from '@rocketflare/kit-examples/example-sales/shared'
import { ChatPanel, useChatPanel } from '@rocketflare/kit-sdk/ui-chat'
import {
  ConfirmModal,
  EmptyState,
  PageHeader,
  SectionPanelSkeleton,
} from '@rocketflare/kit-sdk/ui-kit'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { LeadActivityPanel } from '../components/LeadActivityPanel'
import { LeadDetailsPanel } from '../components/LeadDetailsPanel'
import { LeadOwnerPanel } from '../components/LeadOwnerPanel'
import { LeadQualifyPanel } from '../components/LeadQualifyPanel'
import { StageBadge } from '../components/StageBadge'
import { useLeadRights } from '../hooks/useLeadRights'
import { useDeleteLead, useLead, useQualifyLead } from '../hooks/useLeads'

export default function LeadPage() {
  const { id = '' } = useParams<{ id: string }>()
  const lead = useLead(id)
  const crumbs = [{ label: 'Leads', to: '/example-sales' }]

  if (lead.isLoading) {
    return (
      <div className="max-w-6xl space-y-4">
        <PageHeader breadcrumbs={[...crumbs, { label: 'Lead' }]} title="Lead" />
        <SectionPanelSkeleton rows={4} />
        <SectionPanelSkeleton rows={2} />
      </div>
    )
  }
  if (lead.isError || !lead.data) {
    return (
      <div className="max-w-6xl">
        <PageHeader breadcrumbs={[...crumbs, { label: 'Lead' }]} title="Lead" />
        <EmptyState
          icon={BriefcaseIcon}
          message="This lead could not be loaded"
          description="It may have been deleted, or belong to another organisation."
          action={
            <Link to="/example-sales" className="btn btn-sm">
              Back to leads
            </Link>
          }
        />
      </div>
    )
  }
  return <LeadWorkspace lead={lead.data} crumbs={crumbs} />
}

function LeadWorkspace({
  lead,
  crumbs,
}: {
  lead: LeadDetail
  crumbs: { label: string; to: string }[]
}) {
  const rights = useLeadRights(lead.ownerUserId)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const qualify = useQualifyLead()
  const remove = useDeleteLead()
  const [confirming, setConfirming] = useState(false)
  const runId = params.get('run')
  const chat = useChatPanel(EXAMPLE_SALES_LEAD_CHAT)

  const startQualify = () =>
    qualify.mutate(lead.id, {
      onSuccess: ({ runId: next }) => {
        const p = new URLSearchParams(params)
        p.set('run', next)
        setParams(p, { replace: true })
      },
    })

  return (
    <div className="max-w-6xl">
      <PageHeader
        breadcrumbs={[...crumbs, { label: lead.name }]}
        title={lead.name}
        description={lead.company || 'No company'}
        badge={<StageBadge stage={lead.stage} />}
        actions={
          <>
            <ChatPanel
              context={{ kind: EXAMPLE_SALES_LEAD_CHAT, ref: { leadId: lead.id } }}
              placement="side"
              label="Ask about this lead"
            />
            {rights.remove && (
              <button
                type="button"
                className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
                onClick={() => setConfirming(true)}
              >
                <TrashIcon className="h-4 w-4" aria-hidden="true" />
                Delete
              </button>
            )}
          </>
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <LeadDetailsPanel lead={lead} canEdit={rights.edit} held={chat.busy} />
          <LeadQualifyPanel
            runId={runId}
            canQualify={rights.edit}
            starting={qualify.isPending}
            onQualify={startQualify}
          />
          <LeadActivityPanel leadId={lead.id} />
        </div>
        <LeadOwnerPanel lead={lead} canAssign={rights.edit} />
      </div>
      <ConfirmModal
        isOpen={confirming}
        title={`Delete ${lead.name}?`}
        message="The lead and its place in the pipeline go for good. Its history stays in the organisation’s activity log."
        confirmText="Delete lead"
        confirmButtonClass="btn-error"
        isLoading={remove.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          remove.mutate(lead.id, {
            onSuccess: () => navigate('/example-sales', { replace: true }),
            onSettled: () => setConfirming(false),
          })
        }
      />
    </div>
  )
}
