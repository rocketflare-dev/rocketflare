/**
 * The lead forms' state and rules: a draft of the fields, checked with the SAME zod schema the
 * server validates with (`createLeadSchema`, `updateLeadSchema`), so a field error shows before a
 * request is sent and the server's 400 is only a backstop. Pure halves (`changedFields`,
 * `fieldErrors`) are exported for tests.
 */

import {
  createLeadSchema,
  type Lead,
  type LeadStage,
  type UpdateLead,
  updateLeadSchema,
} from '@rocketflare/kit-examples/example-sales/shared'
import { useState } from 'react'
import type { z } from 'zod'

export interface LeadDraft {
  name: string
  company: string
  notes: string
  stage: LeadStage
}

export type LeadField = keyof LeadDraft
export type FieldErrors = Partial<Record<LeadField, string>>

/** The first message per field of a failed parse. */
export function fieldErrors(error: z.ZodError | undefined): FieldErrors {
  const out: FieldErrors = {}
  for (const issue of error?.issues ?? []) {
    const field = issue.path[0] as LeadField | undefined
    if (field && out[field] === undefined) out[field] = issue.message
  }
  return out
}

/** Only what the person changed, compared trimmed: the PATCH body. */
export function changedFields(lead: Pick<Lead, LeadField>, draft: LeadDraft): UpdateLead {
  const changes: UpdateLead = {}
  for (const field of ['name', 'company', 'notes'] as const) {
    if (draft[field].trim() !== lead[field]) changes[field] = draft[field]
  }
  if (draft.stage !== lead.stage) changes.stage = draft.stage
  return changes
}

const draftOf = (lead: Pick<Lead, LeadField>): LeadDraft => ({
  name: lead.name,
  company: lead.company,
  notes: lead.notes,
  stage: lead.stage,
})

/** The new-lead form: name and company, cleared after each lead is added. */
export function useNewLeadForm() {
  const [draft, setDraft] = useState({ name: '', company: '' })
  const [errors, setErrors] = useState<FieldErrors>({})
  return {
    draft,
    errors,
    set: (field: 'name' | 'company', value: string) => {
      setDraft(d => ({ ...d, [field]: value }))
      setErrors(e => ({ ...e, [field]: undefined }))
    },
    /** The body to post, or null (and the errors shown) when it does not parse. */
    submit: () => {
      const parsed = createLeadSchema.safeParse(draft)
      setErrors(fieldErrors(parsed.error))
      return parsed.success ? parsed.data : null
    },
    reset: () => setDraft({ name: '', company: '' }),
  }
}

/** The lead page's edit form over one lead: what changed, validated, or why it cannot be saved. */
export function useEditLeadForm(lead: Pick<Lead, LeadField>) {
  const [draft, setDraft] = useState<LeadDraft>(() => draftOf(lead))
  const [errors, setErrors] = useState<FieldErrors>({})
  const changes = changedFields(lead, draft)
  return {
    draft,
    errors,
    dirty: Object.keys(changes).length > 0,
    set: <F extends LeadField>(field: F, value: LeadDraft[F]) => {
      setDraft(d => ({ ...d, [field]: value }))
      setErrors(e => ({ ...e, [field]: undefined }))
    },
    /** The PATCH body, or null (and the errors shown) when nothing changed or it does not parse. */
    submit: (): UpdateLead | null => {
      const parsed = updateLeadSchema.safeParse(changes)
      setErrors(fieldErrors(parsed.error))
      return parsed.success ? parsed.data : null
    },
    reset: () => {
      setDraft(draftOf(lead))
      setErrors({})
    },
  }
}
