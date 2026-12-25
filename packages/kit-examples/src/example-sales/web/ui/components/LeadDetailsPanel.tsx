/**
 * A lead's details: read, then edited in place (name, company, notes and stage), checked with the
 * server's own schema before it is sent, a `FieldError` under each field. Saved through the same
 * `PATCH` the board uses; the panel returns to reading once it is saved.
 */

import {
  EXAMPLE_LEAD_NAME_MAX,
  EXAMPLE_LEAD_NOTES_MAX,
  LEAD_STAGE_LABELS,
  LEAD_STAGES,
  type LeadDetail,
  leadStageSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import { FieldError, SectionPanel } from '@rocketflare/kit-sdk/ui-kit'
import { useState } from 'react'
import { useEditLeadForm } from '../hooks/useLeadForm'
import { useUpdateLead } from '../hooks/useLeads'

export function LeadDetailsPanel({
  lead,
  canEdit,
  held,
}: {
  lead: LeadDetail
  canEdit: boolean
  /** The chat's assistant is at work on this lead: nothing is saved over what it does. */
  held: boolean
}) {
  const [editing, setEditing] = useState(false)
  return (
    <SectionPanel
      title="Details"
      actions={
        canEdit &&
        !editing && (
          <button
            type="button"
            className="btn btn-sm pointer-coarse:min-h-11"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        )
      }
    >
      {editing ? (
        <LeadEditForm lead={lead} held={held} onDone={() => setEditing(false)} />
      ) : (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-[8rem_1fr]">
          <dt className="text-muted">Company</dt>
          <dd>{lead.company || <span className="text-muted">No company</span>}</dd>
          <dt className="text-muted">Stage</dt>
          <dd>{LEAD_STAGE_LABELS[lead.stage]}</dd>
          <dt className="text-muted">Qualify score</dt>
          <dd className="tabular-nums">
            {lead.score ?? <span className="text-muted">Not scored yet</span>}
          </dd>
          <dt className="text-muted">Notes</dt>
          <dd className="max-w-prose whitespace-pre-wrap">
            {lead.notes || <span className="text-muted">No notes</span>}
          </dd>
        </dl>
      )}
    </SectionPanel>
  )
}

function LeadEditForm({
  lead,
  held,
  onDone,
}: {
  lead: LeadDetail
  held: boolean
  onDone: () => void
}) {
  const form = useEditLeadForm(lead)
  const update = useUpdateLead()
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (held) return
    if (!form.dirty) return onDone()
    const changes = form.submit()
    if (!changes) return
    update.mutate({ id: lead.id, changes, from: lead.stage }, { onSuccess: onDone })
  }
  const field = 'input input-bordered input-sm w-full pointer-coarse:min-h-11'
  return (
    <form className="grid max-w-2xl gap-4" onSubmit={submit} noValidate>
      <label className="text-sm">
        <span className="mb-1 block text-secondary">Name</span>
        <input
          className={field}
          value={form.draft.name}
          maxLength={EXAMPLE_LEAD_NAME_MAX}
          aria-invalid={form.errors.name ? true : undefined}
          onChange={e => form.set('name', e.target.value)}
        />
        <FieldError message={form.errors.name} />
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-secondary">Company</span>
        <input
          className={field}
          value={form.draft.company}
          maxLength={EXAMPLE_LEAD_NAME_MAX}
          aria-invalid={form.errors.company ? true : undefined}
          onChange={e => form.set('company', e.target.value)}
        />
        <FieldError message={form.errors.company} />
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-secondary">Stage</span>
        <select
          className="select select-bordered select-sm w-full pointer-coarse:min-h-11"
          value={form.draft.stage}
          onChange={e => form.set('stage', leadStageSchema.parse(e.target.value))}
        >
          {LEAD_STAGES.map(stage => (
            <option key={stage} value={stage}>
              {LEAD_STAGE_LABELS[stage]}
            </option>
          ))}
        </select>
        <FieldError message={form.errors.stage} />
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-secondary">Notes</span>
        <textarea
          className="textarea textarea-bordered w-full text-sm"
          rows={5}
          value={form.draft.notes}
          maxLength={EXAMPLE_LEAD_NOTES_MAX}
          aria-invalid={form.errors.notes ? true : undefined}
          onChange={e => form.set('notes', e.target.value)}
        />
        <FieldError message={form.errors.notes} />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          className="btn btn-sm btn-primary pointer-coarse:min-h-11"
          disabled={held || update.isPending}
        >
          Save
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          onClick={() => {
            form.reset()
            onDone()
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
