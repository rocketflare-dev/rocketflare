/**
 * What the index still owes the documents: a re-embed after the model changed, a context for those
 * indexed before it was on. Above the documents list; nothing while both are paid.
 */
import { ArrowPathIcon, InformationCircleIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { useState } from 'react'
import {
  useContextualizeDocuments,
  useDocumentFacets,
  useReembedDocuments,
} from '../../hooks/useDocuments'
import { usePermissions } from '../../hooks/usePermissions'

export function DocumentsMaintenance() {
  // Set once this reader starts the work; the counts are asked for again until they reach nothing.
  const [reindexing, setReindexing] = useState(false)
  const [contextualizing, setContextualizing] = useState(false)
  const facets = useDocumentFacets({ reindexing, contextualizing })
  return (
    <>
      <StaleEmbeddingsNotice
        stale={facets.data?.staleEmbeddings ?? 0}
        reindexing={reindexing}
        onStarted={enqueued => setReindexing(enqueued)}
      />
      <ContextBackfillNotice
        missing={facets.data?.withoutContext ?? 0}
        contextualizing={contextualizing}
        onStarted={() => setContextualizing(true)}
      />
    </>
  )
}

/**
 * Documents embedded by another model than today's are invisible to meaning-based search until
 * re-embedded. Anyone sees the count (`/facets`, their visible documents); a reader who may
 * `manage Document` gets "Re-index now" (`POST /reembed`), and then the count falls as the facets
 * poll. No success toast — the notice counting down, then going away, is the answer.
 */
function StaleEmbeddingsNotice({
  stale,
  reindexing,
  onStarted,
}: {
  stale: number
  reindexing: boolean
  onStarted: (enqueued: boolean) => void
}) {
  const { can } = usePermissions()
  const reembed = useReembedDocuments()
  if (stale === 0) return null
  const documents = stale === 1 ? '1 document was' : `${stale} documents were`
  return (
    <div role="status" className="alert alert-info alert-soft text-sm">
      <InformationCircleIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
      <span>
        {documents} indexed with a different model, so meaning-based search can't find{' '}
        {stale === 1 ? 'it' : 'them'} yet.
        {reindexing
          ? ' Re-indexing…'
          : !can('manage', 'Document') && ' An admin can re-index them.'}
      </span>
      {can('manage', 'Document') && (
        <button
          type="button"
          className="btn btn-sm gap-1.5"
          disabled={reindexing || reembed.isPending}
          onClick={() => reembed.mutate(undefined, { onSuccess: r => onStarted(r.enqueued) })}
        >
          <ArrowPathIcon
            className={`w-4 h-4 ${reindexing || reembed.isPending ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {reindexing ? 'Re-indexing' : 'Re-index now'}
        </button>
      )}
    </div>
  )
}

/**
 * Documents indexed before the `knowledge-context` flag was on (or before a backfill) have no
 * contextual prefix, so search finds their passages less well. Only a reader who may
 * `manage Document` is told — search still works for everyone — with "Add context"
 * (`POST /contextualize`, repeated while documents remain). The count falls as the facets poll;
 * no success toast.
 */
function ContextBackfillNotice({
  missing,
  contextualizing,
  onStarted,
}: {
  missing: number
  contextualizing: boolean
  onStarted: () => void
}) {
  const { can } = usePermissions()
  const backfill = useContextualizeDocuments()
  if (missing === 0 || !can('manage', 'Document')) return null
  const busy = contextualizing || backfill.isPending
  return (
    <div role="status" className="alert alert-info alert-soft text-sm">
      <SparklesIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
      <span>
        {missing === 1 ? '1 document has' : `${missing} documents have`} no search context yet, so
        search finds {missing === 1 ? 'its' : 'their'} passages less well.
        {busy && ' Adding context…'}
      </span>
      <button
        type="button"
        className="btn btn-sm gap-1.5"
        disabled={busy}
        onClick={() => backfill.mutate(undefined, { onSuccess: () => onStarted() })}
      >
        <SparklesIcon className={`w-4 h-4 ${busy ? 'animate-pulse' : ''}`} aria-hidden="true" />
        {busy ? 'Adding context' : 'Add context'}
      </button>
    </div>
  )
}
