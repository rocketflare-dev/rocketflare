/** The documents a search found: one row each, at its best passage, the others opening in place. */
import {
  type Document,
  documentPath,
  documentTypeLabel,
  type SearchHit,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { useState } from 'react'
import { Link } from 'react-router'
import { groupHits, type HitGroup } from '../documents/knowledge-search'
import { sourceTypeIcon } from '../shared'
import { dayLabel, Marked } from './search-parts'
import { aroundMatch } from './search-view'

/** The exact passage: `chunk` is for a text cut again since, `q` for the viewer to mark. */
const passagePath = (hit: SearchHit, query: string) =>
  documentPath(hit.documentId, { offset: hit.charOffset, chunk: hit.chunkId, q: query })

export function DocumentMatches({
  hits,
  documents,
  query,
  max,
}: {
  hits: SearchHit[]
  documents: readonly Document[]
  query: string
  /** Show this many documents; all of them when absent. */
  max?: number
}) {
  return (
    <ol className="divide-y divide-[color:var(--border-subtle)]" aria-label="Documents">
      {groupHits(hits)
        .slice(0, max)
        .map(group => (
          <DocumentRow
            key={group.documentId}
            group={group}
            doc={documents.find(d => d.id === group.documentId)}
            query={query}
          />
        ))}
    </ol>
  )
}

function DocumentRow({
  group,
  doc,
  query,
}: {
  group: HitGroup
  doc: Document | undefined
  query: string
}) {
  const [open, setOpen] = useState(false)
  const [best, ...others] = group.hits
  if (!best) return null
  const format = doc ? documentTypeLabel(doc.contentType) : null
  const Icon = sourceTypeIcon(format)
  const note = [format, doc?.writtenAt && dayLabel(doc.writtenAt)].filter(Boolean).join(', ')
  return (
    <li>
      <div className="relative grid grid-cols-[1.125rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-5 py-2.5 text-sm hover:bg-[color:var(--surface-hover)] sm:grid-cols-[1.125rem_minmax(0,1fr)_auto]">
        <Icon className="mt-0.5 w-4.5 h-4.5 text-muted" aria-hidden="true" />
        <div className="min-w-0 break-words">
          <Link
            to={passagePath(best, query)}
            className="font-semibold after:absolute after:inset-0 after:content-['']"
          >
            <Marked text={group.title} query={query} />
          </Link>
          <Section path={best.headingPath} className="ml-2 max-sm:ml-0 max-sm:block" />
        </div>
        {note && (
          <span className="text-xs leading-5 text-muted whitespace-nowrap max-sm:col-start-2 max-sm:row-start-3">
            {note}
          </span>
        )}
        <Passage hit={best} query={query} className="col-start-2 sm:col-end-4" />
      </div>
      {others.length > 0 && (
        <div className="pb-2 pl-[calc(1.25rem+1.125rem+0.75rem)] pr-5">
          <button
            type="button"
            className="btn btn-ghost btn-xs -ml-2 font-normal text-secondary pointer-coarse:min-h-11"
            aria-expanded={open}
            onClick={() => setOpen(o => !o)}
          >
            {open
              ? 'Show fewer passages'
              : `${others.length} more ${others.length === 1 ? 'passage' : 'passages'} in this document`}
          </button>
          {open && (
            <ol className="mt-1 space-y-2.5 pb-1.5 text-sm" aria-label={`More from ${group.title}`}>
              {others.map(hit => (
                <li key={hit.chunkId}>
                  <Link to={passagePath(hit, query)} className="block hover:underline">
                    <Section path={hit.headingPath} className="block" />
                    <Passage hit={hit} query={query} />
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </li>
  )
}

function Section({ path, className }: { path: string | null; className: string }) {
  if (!path) return null
  return <span className={`text-xs text-muted ${className}`}>{path}</span>
}

function Passage({
  hit,
  query,
  className = '',
}: {
  hit: SearchHit
  query: string
  className?: string
}) {
  return (
    <span
      className={`line-clamp-3 max-w-[92ch] break-words leading-relaxed text-secondary sm:line-clamp-2 ${className}`}
    >
      <Marked text={aroundMatch(hit.text, query)} query={query} />
    </span>
  )
}
