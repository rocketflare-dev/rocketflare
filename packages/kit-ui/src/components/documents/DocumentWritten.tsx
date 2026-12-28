import type { Document } from '@rocketflare/kit-contracts/ai/embeddings'
import { useEffect, useState } from 'react'
import { formatDate } from '../../display/format'
import { useSetDocumentWritten } from '../../hooks/useDocuments'
import { usePermissions } from '../../hooks/usePermissions'
import { instanceOf } from '../permissions/AbilityContext'

/** When it was written, which dates the facts read from it; its owner or an admin may correct it. */
export function DocumentWritten({ doc }: { doc: Document }) {
  const { can } = usePermissions()
  const save = useSetDocumentWritten()
  const stored = doc.writtenAt?.toISOString().slice(0, 10) ?? ''
  const [day, setDay] = useState(stored)
  useEffect(() => setDay(stored), [stored])
  if (!stored) return null
  // The stored day at local midnight: a UTC one reads as the day before in the Americas.
  if (!can('update', instanceOf('Document', doc)))
    return (
      <div>
        <dt className="text-xs text-muted">Written</dt>
        <dd>{formatDate(new Date(`${stored}T00:00:00`))}</dd>
      </div>
    )
  return (
    <div>
      <dt className="text-xs text-muted">
        <label htmlFor="document-written">Written</label>
      </dt>
      <dd>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={e => {
            e.preventDefault()
            if (day) save.mutate({ id: doc.id, writtenOn: day })
          }}
        >
          <input
            id="document-written"
            type="date"
            className="input input-sm w-40 pointer-coarse:min-h-11"
            value={day}
            onChange={e => setDay(e.target.value)}
          />
          {day !== stored && (
            <button
              type="submit"
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
              disabled={!day || save.isPending}
            >
              Save
            </button>
          )}
        </form>
        <p className="mt-1 text-xs text-muted">Facts from this document are dated by it.</p>
      </dd>
    </div>
  )
}
