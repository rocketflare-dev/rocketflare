/**
 * What narrows the documents of a search: when they were written, their format, and the record the
 * search named. No list of documents or sources: there may be thousands. What only an old link sets
 * (the day added, one document) shows as a chip that clears it.
 */
import { XMarkIcon } from '@heroicons/react/24/outline'
import { useDocument, useDocumentFacets } from '../../hooks/useDocuments'
import {
  aboutParam,
  type SearchUrlState,
  typeOptions,
  WRITTEN_WITHIN,
} from '../documents/knowledge-search'
import { dayLabel } from './search-parts'

/** The URL parameters a filter owns. */
export const FILTER_PARAMS = ['written', 'type', 'about', 'documentId', 'from', 'to'] as const

export function SearchFilters({
  state,
  about,
  update,
}: {
  state: SearchUrlState
  /** The record to offer "About …" for, and its name where it is known. */
  about: { type: string; id: string; name: string | null } | null
  update: (edit: (next: URLSearchParams) => void) => void
}) {
  const formats = typeOptions(useDocumentFacets().data?.contentTypes ?? [], state.contentTypes)
  const picked = formats.filter(f => f.values.some(v => state.contentTypes.includes(v)))
  // A link may name several; the list picks one.
  const format = picked.length > 1 ? 'several' : (picked[0]?.key ?? '')
  const set = (name: string, values: readonly string[]) =>
    update(next => {
      next.delete(name)
      for (const value of values) next.append(name, value)
    })
  const select = (on: boolean) =>
    `select select-sm w-auto max-w-44 pointer-coarse:min-h-11 ${on ? 'border-primary font-medium' : ''}`
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {state.documentId && (
        <OnlyDocument id={state.documentId} onClear={() => set('documentId', [])} />
      )}
      {(state.from || state.to) && (
        <Chip
          label={addedLabel(state.from, state.to)}
          clear="Clear the date added"
          onClear={() =>
            update(next => {
              next.delete('from')
              next.delete('to')
            })
          }
        />
      )}
      {about && (
        <button
          type="button"
          className={`btn btn-sm max-w-60 border-[color:var(--border-control)] pointer-coarse:min-h-11 ${state.about ? 'btn-active font-medium' : 'bg-[color:var(--surface-panel)] font-normal'}`}
          aria-pressed={Boolean(state.about)}
          onClick={() => set('about', state.about ? [] : [aboutParam(about)])}
        >
          <span className="truncate">About {about.name ?? 'this record'}</span>
          {state.about && <XMarkIcon className="w-4 h-4 shrink-0" aria-hidden="true" />}
        </button>
      )}
      <select
        aria-label="Written"
        className={select(Boolean(state.written))}
        value={state.written ?? ''}
        onChange={e => set('written', e.target.value ? [e.target.value] : [])}
      >
        <option value="">Any date</option>
        {Object.entries(WRITTEN_WITHIN).map(([value, { label }]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {(formats.length > 1 || format) && (
        <select
          aria-label="Format"
          className={select(Boolean(format))}
          value={format}
          onChange={e => set('type', formats.find(f => f.key === e.target.value)?.values ?? [])}
        >
          <option value="">Any format</option>
          {format === 'several' && (
            <option value="several">{picked.map(f => f.label).join(', ')}</option>
          )}
          {formats.map(f => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/** Its title, or the bare fact when the reader may not open it: the search answers nothing either. */
function OnlyDocument({ id, onClear }: { id: string; onClear: () => void }) {
  const title = useDocument(id).data?.title
  return (
    <Chip
      label={title ? `Only in ${title}` : 'Only in one document'}
      clear="Search all documents"
      onClear={onClear}
    />
  )
}

function Chip({ label, clear, onClear }: { label: string; clear: string; onClear: () => void }) {
  return (
    <button
      type="button"
      className="btn btn-sm btn-active max-w-72 font-medium pointer-coarse:min-h-11"
      aria-label={`${label}. ${clear}`}
      title={clear}
      onClick={onClear}
    >
      <span className="truncate">{label}</span>
      <XMarkIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
    </button>
  )
}

function addedLabel(from: string, to: string): string {
  const day = (value: string) => {
    const date = new Date(`${value}T00:00:00Z`)
    return Number.isNaN(date.getTime()) ? value : dayLabel(date)
  }
  if (from && to) return `Added ${day(from)} to ${day(to)}`
  return from ? `Added since ${day(from)}` : `Added up to ${day(to)}`
}
