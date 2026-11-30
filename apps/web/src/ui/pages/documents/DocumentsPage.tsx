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
  DOCUMENT_UPLOAD_ACCEPT,
  type Document,
  type DocumentStatus,
  documentPath,
  documentSourceLabel,
  documentTypeLabel,
  INGEST_TEXT_MAX_CHARS,
  ingestTextRequestSchema,
  uploadDocumentFieldsSchema,
} from '@rocketflare/shared/ai/embeddings'
import { filePath, MAX_UPLOAD_BYTES } from '@rocketflare/shared/files'
import type { ResourceVisibility } from '@rocketflare/shared/groups'
import { type FormEvent, type ReactNode, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  AccessBadge,
  AccessPicker,
  ConfirmModal,
  EmptyState,
  FieldError,
  fieldErrorFor,
  PageHeader,
  PaginationControls,
  SectionPanel,
  SkeletonRows,
  type TabConfig,
  URLTabs,
  VisibilityModal,
} from '@/ui/components/shared'
import { useAuth } from '@/ui/hooks/useAuth'
import {
  useDeleteDocument,
  useDocuments,
  useIngestText,
  useRetryDocument,
  useUploadDocument,
  validateDocumentUpload,
} from '@/ui/hooks/useDocuments'
import { useGroups, useMyGroups, useSetDocumentVisibility } from '@/ui/hooks/useGroups'
import { useMyReviewCount } from '@/ui/hooks/useKnowledge'
import { useNavGuard } from '@/ui/hooks/useNavGuard'
import { usePermissions } from '@/ui/hooks/usePermissions'
import { showToast } from '@/ui/lib/api-client'
import { KNOWLEDGE_FACTS_GUARD } from '@/ui/lib/feature-guards'
import { formatDateTime, timeAgoShort } from '@/ui/lib/format'
import {
  STACK_BODY,
  STACK_CELL,
  STACK_END,
  STACK_HEAD,
  STACK_HIDE,
  STACK_LEAD,
  STACK_ROW,
  STACK_TABLE,
} from '@/ui/lib/stacked-table'
import { FACTS_VIEW_PARAMS, FactsBrowser } from './FactsBrowser'
import { ReviewList } from './ReviewList'

type Issue = { path: PropertyKey[]; message: string }

const STATUS_LABELS: Record<DocumentStatus, string> = {
  pending: 'Indexing',
  indexed: 'Indexed',
  failed: 'Failed',
}

/** `.status-badge` tones from index.css: pending → info, indexed → success, failed → error. */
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
          <IngestForm />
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
          <UploadForm />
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
 * The groups this person may share with: every group in the tenant for an admin, their own
 * for a member — exactly what `resolveRequestedVisibility` will accept from them, so the picker
 * cannot offer something the save would refuse.
 */
function useShareableGroups() {
  const { can } = usePermissions()
  const isAdmin = can('manage', 'Group')
  const all = useGroups(undefined, isAdmin)
  const mine = useMyGroups()
  return isAdmin ? (all.data?.items ?? []) : (mine.data?.items ?? [])
}

function IngestForm() {
  const ingest = useIngestText()
  const { tenant } = useAuth()
  const available = useShareableGroups()
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [access, setAccess] = useState<{ visibility: ResourceVisibility; groupIds: string[] }>({
    visibility: 'tenant',
    groupIds: [],
  })
  const [issues, setIssues] = useState<Issue[] | undefined>()
  const over = text.length > INGEST_TEXT_MAX_CHARS
  // What the last add did, beside the button: toasts are for errors only
  const [notice, setNotice] = useState<string | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = ingestTextRequestSchema.safeParse({
      title,
      text,
      source: source.trim() ? source : undefined,
      visibility: access.visibility,
      groupIds: access.groupIds,
    })
    if (!parsed.success) return setIssues(parsed.error.issues)
    setIssues(undefined)
    setNotice(null)
    ingest.mutate(parsed.data, {
      onSuccess: doc => {
        setNotice(
          doc.deduplicated
            ? `"${doc.title}" is already in the knowledge base`
            : doc.status === 'indexed'
              ? `"${doc.title}" indexed (${doc.chunkCount} passages)`
              : `"${doc.title}" queued for indexing`
        )
        setTitle('')
        setText('')
        setSource('')
        setAccess({ visibility: 'tenant', groupIds: [] })
      },
    })
  }

  return (
    <form id="ingest-form" onSubmit={submit} className="space-y-3" noValidate>
      <div>
        <label htmlFor="doc-title" className="label text-sm font-medium">
          Title
        </label>
        <input
          id="doc-title"
          className="input input-sm w-full"
          value={title}
          maxLength={200}
          onChange={e => setTitle(e.target.value)}
          disabled={ingest.isPending}
          aria-invalid={fieldErrorFor(issues, 'title') ? true : undefined}
        />
        <FieldError message={fieldErrorFor(issues, 'title')} />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="doc-text" className="label text-sm font-medium">
            Text
          </label>
          <span
            className={`text-xs tabular-nums ${over ? 'text-error' : 'text-muted'}`}
            aria-live="polite"
          >
            {text.length.toLocaleString()} / {INGEST_TEXT_MAX_CHARS.toLocaleString()}
          </span>
        </div>
        <textarea
          id="doc-text"
          className={`textarea w-full text-sm leading-relaxed ${over ? 'textarea-error' : ''}`}
          rows={8}
          value={text}
          onChange={e => setText(e.target.value)}
          disabled={ingest.isPending}
          aria-invalid={over || fieldErrorFor(issues, 'text') ? true : undefined}
        />
        <FieldError message={fieldErrorFor(issues, 'text')} />
      </div>
      <div>
        <label htmlFor="doc-source" className="label text-sm font-medium">
          Source <span className="text-muted font-normal">(optional)</span>
        </label>
        <input
          id="doc-source"
          className="input input-sm w-full"
          placeholder="upload, a URL, a system name…"
          value={source}
          maxLength={200}
          onChange={e => setSource(e.target.value)}
          disabled={ingest.isPending}
        />
        <FieldError message={fieldErrorFor(issues, 'source')} />
      </div>
      <AccessPicker
        idPrefix="ingest"
        visibility={access.visibility}
        groupIds={access.groupIds}
        available={available}
        tenantName={tenant?.name}
        onChange={setAccess}
        disabled={ingest.isPending}
      />
      <div className="flex items-center justify-end gap-3">
        {notice && (
          <p role="status" className="text-sm text-muted">
            {notice}
          </p>
        )}
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={ingest.isPending || over}
        >
          {ingest.isPending ? 'Adding…' : 'Add document'}
        </button>
      </div>
    </form>
  )
}

const MAX_UPLOAD_MB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))

/**
 * Upload a document. The file is checked against the shared allowlist/limit before any
 * request; the server's 415/413 remain the backstop. Text types come back `indexed`; PDF/Office/
 * HTML come back `pending` and the table polls until the `document.convert` job lands.
 */
function UploadForm() {
  const upload = useUploadDocument()
  const { tenant } = useAuth()
  const available = useShareableGroups()
  const [access, setAccess] = useState<{ visibility: ResourceVisibility; groupIds: string[] }>({
    visibility: 'tenant',
    groupIds: [],
  })
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [source, setSource] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [issues, setIssues] = useState<Issue[] | undefined>()

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] ?? null
    e.target.value = ''
    if (!picked) return
    const message = validateDocumentUpload(picked)
    setProblem(message)
    setFile(message ? null : picked)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!file) return setProblem('Choose a file first')
    const parsed = uploadDocumentFieldsSchema.safeParse({
      title: title.trim() ? title : undefined,
      source: source.trim() ? source : undefined,
      visibility: access.visibility,
      groupIds: access.groupIds,
    })
    if (!parsed.success) return setIssues(parsed.error.issues)
    setIssues(undefined)
    setNotice(null)
    upload.mutate(
      { file, ...parsed.data },
      {
        onSuccess: doc => {
          if (doc.status === 'failed') showToast(`"${doc.title}" could not be indexed`, 'error')
          else
            setNotice(
              doc.deduplicated
                ? `"${doc.title}" is already in the knowledge base`
                : doc.status === 'indexed'
                  ? `"${doc.title}" indexed (${doc.chunkCount} passages)`
                  : `"${doc.title}" queued for conversion and indexing`
            )
          setFile(null)
          setTitle('')
          setSource('')
          setAccess({ visibility: 'tenant', groupIds: [] })
        },
      }
    )
  }

  return (
    <form id="upload-form" onSubmit={submit} className="space-y-3" noValidate>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            id="doc-file"
            type="file"
            accept={DOCUMENT_UPLOAD_ACCEPT}
            className="hidden"
            aria-label="Upload document"
            onChange={onPick}
            disabled={upload.isPending}
          />
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={upload.isPending}
            onClick={() => inputRef.current?.click()}
          >
            Choose file
          </button>
          <span className="text-sm truncate max-w-xs" aria-live="polite">
            {file ? file.name : <span className="text-muted">No file chosen</span>}
          </span>
        </div>
        <p className="text-xs text-muted mt-1">
          PDF, Word, Excel, OpenDocument, HTML, XML, CSV, JSON, Markdown or text, up to{' '}
          {MAX_UPLOAD_MB} MB.
        </p>
        <FieldError message={problem ?? undefined} />
      </div>
      <div>
        <label htmlFor="upload-title" className="label text-sm font-medium">
          Title{' '}
          <span className="text-muted font-normal">(optional — defaults to the filename)</span>
        </label>
        <input
          id="upload-title"
          className="input input-sm w-full"
          value={title}
          maxLength={200}
          onChange={e => setTitle(e.target.value)}
          disabled={upload.isPending}
          aria-invalid={fieldErrorFor(issues, 'title') ? true : undefined}
        />
        <FieldError message={fieldErrorFor(issues, 'title')} />
      </div>
      <div>
        <label htmlFor="upload-source" className="label text-sm font-medium">
          Source <span className="text-muted font-normal">(optional)</span>
        </label>
        <input
          id="upload-source"
          className="input input-sm w-full"
          placeholder="a URL, a system name…"
          value={source}
          maxLength={200}
          onChange={e => setSource(e.target.value)}
          disabled={upload.isPending}
        />
        <FieldError message={fieldErrorFor(issues, 'source')} />
      </div>
      <AccessPicker
        idPrefix="upload"
        visibility={access.visibility}
        groupIds={access.groupIds}
        available={available}
        tenantName={tenant?.name}
        onChange={setAccess}
        disabled={upload.isPending}
      />
      <div className="flex items-center justify-end gap-3">
        {notice && (
          <p role="status" className="text-sm text-muted">
            {notice}
          </p>
        )}
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={upload.isPending || !file}
        >
          {upload.isPending ? 'Uploading…' : 'Upload document'}
        </button>
      </div>
    </form>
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
  const { user, tenant } = useAuth()
  const { can } = usePermissions()
  const available = useShareableGroups()
  const setVisibility = useSetDocumentVisibility()
  const canDeleteAny = can('delete', 'Document')
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<DocumentStatus | ''>('')
  const documents = useDocuments({ page, status })
  const remove = useDeleteDocument()
  const retry = useRetryDocument()
  const [deleting, setDeleting] = useState<Document | null>(null)
  const [sharing, setSharing] = useState<Document | null>(null)
  const rows = documents.data?.items ?? []

  const canDelete = (doc: Document) => canDeleteAny || doc.ownerUserId === user?.id
  // The same rule the route applies, so the control only appears where the save would succeed.
  const canManageDocuments = can('manage', 'Document')
  const canShare = (doc: Document) => canManageDocuments || doc.ownerUserId === user?.id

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
