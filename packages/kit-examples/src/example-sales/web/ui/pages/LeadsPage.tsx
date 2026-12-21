/**
 * `/example-sales` — the pipeline. A funnel strip (where leads drop out), then the board (a column
 * per stage) or, with `?view=table`, the same leads as a table. `?new=1` (the nav's "New lead")
 * opens the form to add one. Moving a card saves its stage at once and rolls back if the save
 * fails; other people's boards follow through the leads nudge.
 */

import { BriefcaseIcon, PlusIcon } from '@heroicons/react/24/outline'
import {
  EXAMPLE_LEAD_NAME_MAX,
  EXAMPLE_LEAD_SUBJECT,
} from '@rocketflare/kit-examples/example-sales/shared'
import {
  EmptyState,
  FieldError,
  PageHeader,
  SectionPanel,
  SectionPanelSkeleton,
  SkeletonRows,
  usePermissions,
} from '@rocketflare/kit-sdk/ui-kit'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { boardColumns } from '../board'
import { FunnelStrip } from '../components/FunnelStrip'
import { LeadBoard } from '../components/LeadBoard'
import { LeadBoardSkeleton } from '../components/LeadBoardSkeleton'
import { LeadsTable } from '../components/LeadsTable'
import { useNewLeadForm } from '../hooks/useLeadForm'
import { useCreateLead, useLeadFunnel, useLeadList, useMoveLead } from '../hooks/useLeads'

const TABLE_PAGE_SIZE = 25

export default function LeadsPage() {
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'table' ? 'table' : 'board'
  const adding = params.has('new')
  const { can } = usePermissions()
  const canCreate = can('create', EXAMPLE_LEAD_SUBJECT)
  const funnel = useLeadFunnel()

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value === null) next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leads"
        description={
          view === 'board'
            ? 'The sales pipeline. Drag a card to another stage, or use its Move menu.'
            : 'The sales pipeline, one row per lead. Open a lead to change it.'
        }
        actions={
          <>
            <div className="join" role="group" aria-label="View">
              {(['board', 'table'] as const).map(v => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  className={`btn btn-sm join-item pointer-coarse:min-h-11 ${view === v ? 'btn-primary' : ''}`}
                  onClick={() => setParam('view', v === 'board' ? null : v)}
                >
                  {v === 'board' ? 'Board' : 'Table'}
                </button>
              ))}
            </div>
            {canCreate && !adding && (
              <button
                type="button"
                className="btn btn-sm pointer-coarse:min-h-11"
                onClick={() => setParam('new', '1')}
              >
                <PlusIcon className="h-4 w-4" aria-hidden="true" />
                New lead
              </button>
            )}
          </>
        }
      />

      {adding && canCreate && <NewLeadPanel onClose={() => setParam('new', null)} />}

      {funnel.data ? (
        <FunnelStrip funnel={funnel.data} />
      ) : funnel.isError ? null : (
        <SectionPanelSkeleton rows={1} />
      )}

      {view === 'board' ? (
        <Board />
      ) : (
        <Table page={Number(params.get('page')) || 1} onPage={p => setParam('page', String(p))} />
      )}
    </div>
  )
}

function Board() {
  const leads = useLeadList()
  const { can } = usePermissions()
  const { move, announcement } = useMoveLead()
  if (leads.isLoading) return <LeadBoardSkeleton />
  if (leads.isError || !leads.data) return <LoadError />
  if (leads.data.items.length === 0) return <NoLeads />
  return (
    <>
      <LeadBoard
        columns={boardColumns(leads.data.items)}
        onMove={move}
        canMove={can('update', EXAMPLE_LEAD_SUBJECT)}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  )
}

function Table({ page, onPage }: { page: number; onPage: (page: number) => void }) {
  const leads = useLeadList(page, TABLE_PAGE_SIZE)
  return (
    <SectionPanel flush>
      {leads.isLoading ? (
        <div className="p-5">
          <SkeletonRows rows={6} />
        </div>
      ) : leads.isError || !leads.data ? (
        <LoadError />
      ) : leads.data.items.length === 0 ? (
        <NoLeads />
      ) : (
        <LeadsTable list={leads.data} onPageChange={onPage} />
      )}
    </SectionPanel>
  )
}

function NoLeads() {
  return (
    <EmptyState
      icon={BriefcaseIcon}
      message="No leads yet"
      description="Add one with New lead, or run pnpm seed --demo for a pipeline to try."
    />
  )
}

function LoadError() {
  return (
    <EmptyState
      icon={BriefcaseIcon}
      message="The pipeline could not be loaded"
      description="Reload the page to try again."
    />
  )
}

function NewLeadPanel({ onClose }: { onClose: () => void }) {
  const form = useNewLeadForm()
  const create = useCreateLead()
  const [added, setAdded] = useState('')
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const body = form.submit()
    if (!body) return
    create.mutate(body, {
      onSuccess: lead => {
        form.reset()
        setAdded(`Added ${lead.name} to New.`)
      },
    })
  }
  return (
    <SectionPanel
      title="New lead"
      description="It starts in New, owned by you."
      actions={
        <button
          type="button"
          className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          onClick={onClose}
        >
          Close
        </button>
      }
    >
      <form className="flex flex-wrap items-start gap-3" onSubmit={submit} noValidate>
        <label className="min-w-48 flex-1 text-sm">
          <span className="mb-1 block text-secondary">Name</span>
          <input
            className="input input-bordered input-sm w-full pointer-coarse:min-h-11"
            // biome-ignore lint/a11y/noAutofocus: the reader pressed "New lead" to get here
            autoFocus
            value={form.draft.name}
            maxLength={EXAMPLE_LEAD_NAME_MAX}
            aria-invalid={form.errors.name ? true : undefined}
            aria-describedby={form.errors.name ? 'new-lead-name-error' : undefined}
            onChange={e => form.set('name', e.target.value)}
          />
          <FieldError id="new-lead-name-error" message={form.errors.name} />
        </label>
        <label className="min-w-48 flex-1 text-sm">
          <span className="mb-1 block text-secondary">Company</span>
          <input
            className="input input-bordered input-sm w-full pointer-coarse:min-h-11"
            value={form.draft.company}
            maxLength={EXAMPLE_LEAD_NAME_MAX}
            aria-invalid={form.errors.company ? true : undefined}
            onChange={e => form.set('company', e.target.value)}
          />
          <FieldError message={form.errors.company} />
        </label>
        <button
          type="submit"
          className="btn btn-sm btn-primary mt-6 pointer-coarse:min-h-11"
          disabled={create.isPending}
        >
          Add lead
        </button>
      </form>
      <p role="status" className="mt-2 text-sm text-secondary">
        {added}
      </p>
    </SectionPanel>
  )
}
