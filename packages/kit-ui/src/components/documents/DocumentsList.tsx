/**
 * The knowledge base's documents, findable among hundreds: search, who added it, type, what needs
 * attention and the order, over a page of `DocumentsTable`, with the work under way across every
 * page above it. The URL is the state (`documents-view.ts`), so Back brings the same list back.
 */
import { BookOpenIcon } from '@heroicons/react/24/outline'
import {
  type Document,
  type DocumentFacets,
  type DocumentSort,
  NO_DOCUMENT_OWNER,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useAuth } from '../../hooks/useAuth'
import {
  documentsProgressOf,
  useDeleteDocument,
  useDocumentFacets,
  useDocuments,
  useRetryDocument,
} from '../../hooks/useDocuments'
import { useSetDocumentVisibility } from '../../hooks/useGroups'
import { usePermissions } from '../../hooks/usePermissions'
import { useShareableGroups } from '../../hooks/useShareableGroups'
import { instanceOf } from '../permissions/AbilityContext'
import {
  ConfirmModal,
  EmptyState,
  PaginationControls,
  SearchInput,
  SectionPanel,
  SkeletonRows,
  VisibilityModal,
} from '../shared'
import { DocumentsProgress } from './DocumentProgress'
import { DocumentsTable } from './DocumentsTable'
import {
  DEFAULT_SORT,
  type DOCUMENTS_VIEW_PARAMS,
  type DocumentsView,
  documentsFilters,
  documentTypeChoices,
  readDocumentsView,
  showsFor,
} from './documents-view'

const PARAM: Record<keyof DocumentsView, (typeof DOCUMENTS_VIEW_PARAMS)[number]> = {
  q: 'dq',
  by: 'dby',
  type: 'dtype',
  show: 'dshow',
  sort: 'dsort',
  page: 'dpage',
}

const NO_LIST: NonNullable<DocumentFacets['list']> = { owners: [], unowned: 0, contentTypes: [] }

export function DocumentsList({ facts }: { facts: boolean }) {
  const { tenant } = useAuth()
  const { can } = usePermissions()
  const available = useShareableGroups()
  const setVisibility = useSetDocumentVisibility()
  const remove = useDeleteDocument()
  const retry = useRetryDocument()
  const [deleting, setDeleting] = useState<Document | null>(null)
  const [sharing, setSharing] = useState<Document | null>(null)

  const [params, setParams] = useSearchParams()
  const view = readDocumentsView(params, facts)
  /** Another filter or order starts at the first page again. */
  const change = (next: Partial<DocumentsView>) =>
    setParams(
      p => {
        const out = new URLSearchParams(p)
        for (const [key, value] of Object.entries({ page: 1, ...next })) {
          const name = PARAM[key as keyof DocumentsView]
          if (!value || value === 1 || value === DEFAULT_SORT) out.delete(name)
          else out.set(name, String(value))
        }
        return out
      },
      { replace: true }
    )
  const clear = () => change({ q: '', by: '', type: '', show: '' })

  const choices = useDocumentFacets().data?.list ?? NO_LIST
  const documents = useDocuments(documentsFilters(view, choices.contentTypes))
  const rows = documents.data?.items ?? []
  const pagination = documents.data?.pagination
  const total = pagination?.total ?? 0
  const filtered = Boolean(view.q || view.by || view.type || view.show)

  // The last documents of a page can go (deleted, or no longer what is filtered for).
  const pastEnd = rows.length === 0 && total > 0 && !documents.isPlaceholderData
  const lastPage = pagination?.totalPages ?? 1
  // biome-ignore lint/correctness/useExhaustiveDependencies: `change` is new every render
  useEffect(() => {
    if (pastEnd) change({ page: lastPage })
  }, [pastEnd, lastPage])

  // The rules the routes apply, on THIS document: a control appears where its call succeeds.
  const canUpdate = (doc: Document) => can('update', instanceOf('Document', doc))
  const canDelete = (doc: Document) => can('delete', instanceOf('Document', doc))

  return (
    <SectionPanel flush>
      <Toolbar
        view={view}
        facts={facts}
        choices={choices}
        total={documents.data ? total : null}
        onChange={change}
        onClear={filtered ? clear : undefined}
      />
      <DocumentsProgress
        progress={documentsProgressOf(documents.data)}
        onShow={show => change({ q: '', by: '', type: '', show })}
      />
      {documents.isLoading || pastEnd ? (
        <div className="px-5 pt-2 pb-5">
          <SkeletonRows rows={12} />
        </div>
      ) : documents.isError && !documents.data ? (
        <p className="px-5 pt-2 pb-5 text-sm text-error" role="alert">
          Documents could not be loaded.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={BookOpenIcon}
          message={filtered ? 'No documents match' : 'No documents yet'}
          description={
            filtered
              ? undefined
              : can('create', 'Document')
                ? 'Paste text or upload a file, then ask about it in Search or Chat.'
                : 'Once there are some, you can ask about them in Search or Chat.'
          }
          action={
            filtered ? (
              <button type="button" className="btn btn-sm" onClick={clear}>
                Show all documents
              </button>
            ) : undefined
          }
        />
      ) : (
        <DocumentsTable
          rows={rows}
          sort={view.sort}
          onSort={sort => change({ sort })}
          canUpdate={canUpdate}
          canDelete={canDelete}
          retrying={retry.isPending ? retry.variables : undefined}
          onRetry={doc => retry.mutate(doc.id)}
          onShare={setSharing}
          onDelete={setDeleting}
        />
      )}
      {pagination && (
        <div className="px-5 pb-5">
          <PaginationControls
            pagination={pagination}
            onPageChange={page => change({ page })}
            isLoading={documents.isPlaceholderData}
          />
        </div>
      )}

      <ConfirmModal
        isOpen={deleting !== null}
        title="Delete document"
        message={`Delete "${deleting?.title ?? ''}"? Its passages leave the search index for good.`}
        confirmText="Delete"
        confirmButtonClass="btn-error"
        isLoading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })
        }}
      />
      <VisibilityModal
        open={sharing !== null}
        onClose={() => setSharing(null)}
        name={sharing?.title ?? ''}
        visibility={sharing?.visibility ?? 'tenant'}
        groups={sharing?.groups ?? []}
        available={available}
        tenantName={tenant?.name}
        isSaving={setVisibility.isPending}
        onSave={next => {
          if (!sharing) return
          setVisibility.mutate({ id: sharing.id, ...next }, { onSuccess: () => setSharing(null) })
        }}
      />
    </SectionPanel>
  )
}

const SORT_LABELS: Record<DocumentSort, string> = {
  '-createdAt': 'Newest first',
  createdAt: 'Oldest first',
  title: 'Title, A to Z',
  '-title': 'Title, Z to A',
}

function Toolbar({
  view,
  facts,
  choices,
  total,
  onChange,
  onClear,
}: {
  view: DocumentsView
  facts: boolean
  choices: NonNullable<DocumentFacets['list']>
  /** Null until it is known. */
  total: number | null
  onChange: (next: Partial<DocumentsView>) => void
  onClear?: () => void
}) {
  const people = [
    ...choices.owners.map(o => ({ value: o.id, label: `${o.name} (${o.count})` })),
    ...(choices.unowned > 0
      ? [{ value: NO_DOCUMENT_OWNER, label: `Agents and other sources (${choices.unowned})` }]
      : []),
  ]
  const types = documentTypeChoices(choices.contentTypes).map(t => ({
    value: t.label,
    label: `${t.label} (${t.count})`,
  }))
  return (
    <div className="grid grid-cols-2 items-center gap-2 px-5 pt-4 pb-3 sm:flex sm:flex-wrap">
      <SearchInput
        value={view.q}
        onChange={q => onChange({ q })}
        placeholder="Search titles and file names"
        aria-label="Search documents"
        size="sm"
        className="col-span-2 sm:w-52 xl:w-72"
      />
      <Choice
        label="Added by"
        any="Added by anyone"
        value={view.by}
        options={people}
        onChange={by => onChange({ by })}
      />
      <Choice
        label="Type"
        any="Any type"
        value={view.type}
        options={types}
        onChange={type => onChange({ type })}
      />
      <Choice
        label="Show"
        any="Everything"
        value={view.show}
        options={showsFor(facts)}
        onChange={show => onChange({ show: show as DocumentsView['show'] })}
      />
      {/* The column headers order the table; a stacked row has none. */}
      <select
        aria-label="Order"
        className="select select-sm w-full pointer-coarse:min-h-11 sm:hidden"
        value={view.sort}
        onChange={e => onChange({ sort: e.target.value as DocumentSort })}
      >
        {Object.entries(SORT_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {onClear && (
        <button
          type="button"
          className="btn btn-ghost btn-sm justify-self-start pointer-coarse:min-h-11"
          onClick={onClear}
        >
          Clear
        </button>
      )}
      {total !== null && total > 0 && (
        <p className="ml-auto text-sm text-secondary tabular-nums max-sm:col-start-2">
          {total.toLocaleString()} {total === 1 ? 'document' : 'documents'}
        </p>
      )}
    </div>
  )
}

/** One filter, left out while there is nothing to choose between. */
function Choice({
  label,
  any,
  value,
  options,
  onChange,
}: {
  label: string
  any: string
  value: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  if (options.length < 2 && !value) return null
  const known = !value || options.some(o => o.value === value)
  return (
    <select
      aria-label={label}
      className={`select select-sm w-full pointer-coarse:min-h-11 sm:w-auto sm:max-w-52 ${value ? 'border-primary' : ''}`}
      value={value}
      onChange={e => onChange(e.target.value)}
    >
      <option value="">{any}</option>
      {options.map(o => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {/* A link can name what the list no longer has. */}
      {!known && <option value={value}>{label === 'Added by' ? 'Someone else' : value}</option>}
    </select>
  )
}
