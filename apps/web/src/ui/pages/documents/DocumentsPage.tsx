/**
 * `/documents`: the tenant knowledge base. Two URL tabs (`?tab=text|file`, `URLTabs` like
 * Settings) below the list — paste text (title, text counted against `INGEST_TEXT_MAX_CHARS`, optional source) →
 * `POST /api/ai/documents/ingest`, or upload a file (type/size checked client-side with the shared
 * allowlist, optional title and source) → the `documents` upload target (straight to storage) — either answers 201,
 * `indexed` at once for small texts or `pending` until the queue lands (conversion + indexing for
 * PDF/Office/HTML) — the list polls while any row is pending. The paginated documents table comes
 * FIRST (title with its type, source in words, status with the failure reason on hover, passages,
 * when it was added, a link to the viewer at `/documents/:id`, download link for uploaded
 * originals, delete after confirm — own rows for everyone, any row for `delete Document`), the add
 * tabs below it; below `sm` each row stacks (title, status, when, actions). Hybrid search is its
 * own page, `/search`.
 */

import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowUpTrayIcon,
  BookOpenIcon,
  LockClosedIcon,
  LockOpenIcon,
  PencilSquareIcon,
  TrashIcon,
} from '@heroicons/react/24/outline'
import {
  type Document,
  type DocumentStatus,
  documentPath,
  documentSourceLabel,
  documentTypeLabel,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { filePath } from '@rocketflare/kit-contracts/files'
import { IngestTextForm } from '@rocketflare/kit-ui/components/documents/IngestTextForm'
import { UploadDocumentForm } from '@rocketflare/kit-ui/components/documents/UploadDocumentForm'
import { instanceOf } from '@rocketflare/kit-ui/components/permissions/AbilityContext'
import {
  AccessBadge,
  ConfirmModal,
  EmptyState,
  PageHeader,
  PaginationControls,
  SectionPanel,
  SkeletonRows,
  type TabConfig,
  URLTabs,
  VisibilityModal,
} from '@rocketflare/kit-ui/components/shared'
import { formatDateTime, timeAgoShort } from '@rocketflare/kit-ui/display/format'
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import {
  useDeleteDocument,
  useDocuments,
  useRetryDocument,
} from '@rocketflare/kit-ui/hooks/useDocuments'
import { useSetDocumentVisibility } from '@rocketflare/kit-ui/hooks/useGroups'
import { useMyReviewCount } from '@rocketflare/kit-ui/hooks/useKnowledge'
import { useNavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import { usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
import { useShareableGroups } from '@rocketflare/kit-ui/hooks/useShareableGroups'
import { KNOWLEDGE_FACTS_GUARD } from '@rocketflare/kit-ui/navigation/feature-guards'
import {
  STACK_BODY,
  STACK_CELL,
  STACK_END,
  STACK_HEAD,
  STACK_HIDE,
  STACK_LEAD,
  STACK_ROW,
  STACK_TABLE,
} from '@rocketflare/kit-ui/styles/stacked-table'
import { type ReactNode, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { FACTS_VIEW_PARAMS, FactsBrowser } from './FactsBrowser'
import { ReviewList } from './ReviewList'

const STATUS_LABELS: Record<DocumentStatus, string> = {
  pending: 'Indexing',
  indexed: 'Indexed',
  failed: 'Failed',
}

/** `.status-badge` tones from styles/kit.css: pending → info, indexed → success, failed → error. */
const STATUS_TONE: Record<DocumentStatus, string> = {
  pending: 'pending',
  indexed: 'completed',
  failed: 'failed',
}

export default function DocumentsPage() {
  const tabs: TabConfig[] = [
    {
      id: 'text',
      label: 'Paste text',
      icon: <PencilSquareIcon className="w-4 h-4" />,
      content: (
        <SectionPanel title="Paste text" description="Paste text to make it searchable.">
          <IngestTextForm />
        </SectionPanel>
      ),
    },
    {
      id: 'file',
      label: 'Upload file',
      icon: <ArrowUpTrayIcon className="w-4 h-4" />,
      content: (
        <SectionPanel
          title="Upload a document"
          description="PDF, Office, HTML, Markdown and text files are converted and indexed."
        >
          <UploadDocumentForm />
        </SectionPanel>
      ),
    },
  ]
  const canAccess = useNavGuard()
  const facts = canAccess(KNOWLEDGE_FACTS_GUARD)
  const [params, setParams] = useSearchParams()
  const requested = params.get('view')
  const view: KnowledgeView =
    facts && (requested === 'review' || requested === 'facts') ? requested : 'documents'
  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Knowledge"
        description="Documents this workspace can search. Anything indexed here can be found on the Search page, and every agent can search and read it too."
      />
      {facts && (
        <ViewSwitch
          view={view}
          onChange={next =>
            setParams(
              p => {
                const out = new URLSearchParams(p)
                // A view's own filters do not follow it into another view.
                for (const name of FACTS_VIEW_PARAMS) out.delete(name)
                if (next === 'documents') out.delete('view')
                else out.set('view', next)
                return out
              },
              { replace: true }
            )
          }
        />
      )}
      {view === 'review' ? (
        <ReviewList />
      ) : view === 'facts' ? (
        <FactsBrowser />
      ) : (
        <>
          <div className="mb-6">
            <DocumentsTable />
          </div>
          <URLTabs tabs={tabs} defaultTab="text" />
        </>
      )}
    </div>
  )
}

type KnowledgeView = 'documents' | 'review' | 'facts'

/**
 * Documents | To review | Facts — only with knowledge facts on (D43). The count is MY open items,
 * the same query as the nav badge, so the two never disagree. Facts is a browse view of every
 * entity with facts; reviewing stays inline on each fact.
 */
function ViewSwitch({
  view,
  onChange,
}: {
  view: KnowledgeView
  onChange: (view: KnowledgeView) => void
}) {
  const count = useMyReviewCount().data ?? 0
  const tab = (id: KnowledgeView, label: string, extra?: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === id}
      className={`tab gap-1.5 ${view === id ? 'tab-active' : ''}`}
      onClick={() => onChange(id)}
    >
      {label}
      {extra}
    </button>
  )
  return (
    <div role="tablist" aria-label="Knowledge view" className="tabs tabs-border mb-4">
      {tab('documents', 'Documents')}
      {tab(
        'review',
        'To review',
        count > 0 && <span className="badge badge-warning badge-sm tabular-nums">{count}</span>
      )}
      {tab('facts', 'Facts')}
    </div>
  )
}

/**
 * Where a document came from, in words: pasted text, an uploaded file, an agent by name. The blank
 * source of the Paste form is stored as `upload`, so a row without a file there was pasted.
 */
function sourceLabel(doc: Document): string {
  if (!doc.source) return '—'
  if (doc.source === 'upload') return doc.fileId ? 'Uploaded file' : 'Pasted'
  return documentSourceLabel(doc.source)
}

function DocumentsTable() {
  const { tenant } = useAuth()
  const { can } = usePermissions()
  const available = useShareableGroups()
  const setVisibility = useSetDocumentVisibility()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<DocumentStatus | ''>('')
  const documents = useDocuments({ page, status })
  const remove = useDeleteDocument()
  const retry = useRetryDocument()
  const [deleting, setDeleting] = useState<Document | null>(null)
  const [sharing, setSharing] = useState<Document | null>(null)
  const rows = documents.data?.items ?? []

  // The same rules the routes apply, on THIS document: the control appears where the call succeeds.
  const canDelete = (doc: Document) => can('delete', instanceOf('Document', doc))
  const canShare = (doc: Document) => can('update', instanceOf('Document', doc))

  return (
    <SectionPanel
      flush
      title="Documents"
      actions={
        <>
          <label htmlFor="docs-status" className="sr-only">
            Status
          </label>
          <select
            id="docs-status"
            className="select select-sm w-auto"
            value={status}
            onChange={e => {
              setStatus(e.target.value as DocumentStatus | '')
              setPage(1)
            }}
          >
            <option value="">Any status</option>
            <option value="pending">Indexing</option>
            <option value="indexed">Indexed</option>
            <option value="failed">Failed</option>
          </select>
        </>
      }
    >
      {documents.isLoading ? (
        <div className="p-4">
          <SkeletonRows rows={3} />
        </div>
      ) : documents.isError ? (
        <p className="p-4 text-sm text-error" role="alert">
          Documents could not be loaded.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={BookOpenIcon}
          size="sm"
          message="No documents yet"
          description="Paste text or upload a file above, or run the Summarize agent with “index” on."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className={`data-table ${STACK_TABLE}`} aria-label="Documents">
            <thead className={STACK_HEAD}>
              <tr>
                <th>Title</th>
                <th>Source</th>
                <th>Status</th>
                <th className="text-right">Passages</th>
                <th>Added</th>
                <th className="text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className={STACK_BODY}>
              {rows.map(doc => (
                <tr key={doc.id} className={STACK_ROW}>
                  <td className={STACK_LEAD}>
                    {/* Pending and failed rows link too: the viewer is where their state is
                        explained, and a PDF is readable before its text has converted. */}
                    <Link to={documentPath(doc.id)} className="link link-primary font-medium">
                      {doc.title}
                    </Link>
                    <div className="flex items-center gap-2 text-xs text-muted">
                      {documentTypeLabel(doc.contentType)}
                      <AccessBadge visibility={doc.visibility} groups={doc.groups} />
                    </div>
                  </td>
                  <td className={`text-secondary ${STACK_HIDE}`}>{sourceLabel(doc)}</td>
                  <td className={STACK_CELL}>
                    <span
                      className="status-badge"
                      data-status={STATUS_TONE[doc.status]}
                      title={doc.status === 'failed' ? (doc.error ?? undefined) : undefined}
                    >
                      {STATUS_LABELS[doc.status]}
                    </span>
                  </td>
                  <td className={`text-right tabular-nums text-secondary ${STACK_HIDE}`}>
                    {doc.chunkCount}
                  </td>
                  <td
                    className={`whitespace-nowrap text-secondary max-sm:text-sm ${STACK_CELL}`}
                    title={formatDateTime(doc.createdAt)}
                  >
                    {timeAgoShort(doc.createdAt)}
                  </td>
                  <td className={`text-right whitespace-nowrap ${STACK_END}`}>
                    {doc.status === 'failed' && canShare(doc) && (
                      // Owner or `manage Document` — the route's rule, same as visibility.
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        aria-label={`Retry ${doc.title}`}
                        title="Index this document again"
                        disabled={retry.isPending && retry.variables === doc.id}
                        onClick={() => retry.mutate(doc.id)}
                      >
                        <ArrowPathIcon className="w-4 h-4" />
                        Retry
                      </button>
                    )}
                    {canShare(doc) && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs btn-square"
                        aria-label={`Who can see ${doc.title}`}
                        title={
                          doc.visibility === 'tenant'
                            ? 'Visible to everyone — change who can see this'
                            : 'Restricted — change who can see this'
                        }
                        onClick={() => setSharing(doc)}
                      >
                        {/* The OPEN padlock is the default, so "restricted" is the state that
                            stands out rather than the one you have to read a word to notice. */}
                        {doc.visibility === 'tenant' ? (
                          <LockOpenIcon className="w-4 h-4" />
                        ) : (
                          <LockClosedIcon className="w-4 h-4 text-warning" />
                        )}
                      </button>
                    )}
                    {doc.fileId && (
                      <a
                        className="btn btn-ghost btn-xs btn-square"
                        href={filePath(doc.fileId)}
                        download
                        aria-label={`Download ${doc.title}`}
                        title="Download the original file"
                      >
                        <ArrowDownTrayIcon className="w-4 h-4" />
                      </a>
                    )}
                    {canDelete(doc) && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs btn-square text-error"
                        aria-label={`Delete ${doc.title}`}
                        onClick={() => setDeleting(doc)}
                      >
                        <TrashIcon className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {documents.data && (
        <div className="px-5 pb-5">
          <PaginationControls
            pagination={documents.data.pagination}
            onPageChange={setPage}
            isLoading={documents.isFetching}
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
