import {
  DOCUMENT_UPLOAD_ACCEPT,
  uploadDocumentFieldsSchema,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { MAX_UPLOAD_BYTES } from '@rocketflare/kit-contracts/files'
import type { ResourceVisibility } from '@rocketflare/kit-contracts/org/groups'
import { format } from 'date-fns'
import { type FormEvent, useRef, useState } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { useUploadDocument, validateDocumentUpload } from '../../hooks/useDocuments'
import { useShareableGroups } from '../../hooks/useShareableGroups'
import { AccessPicker, FieldError, fieldErrorFor } from '../shared'
import { showToast } from '../shared/Toast'

type Issue = { path: PropertyKey[]; message: string }

const MAX_UPLOAD_MB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))

/** The day the file was last changed; empty for today, which is also what a download says. */
function fileDay(file: File): string {
  const day = (at: Date | number) => format(at, 'yyyy-MM-dd')
  return day(file.lastModified) < day(new Date()) ? day(file.lastModified) : ''
}

/**
 * Upload a document. The file is checked against the shared allowlist/limit before any
 * request; the server's 415/413 remain the backstop. Text types come back `indexed`; PDF/Office/
 * HTML come back `pending` and the table polls until the `document.convert` job lands.
 */
export function UploadDocumentForm() {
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
  const [writtenOn, setWrittenOn] = useState('')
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
    setWrittenOn(message ? '' : fileDay(picked))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!file) return setProblem('Choose a file first')
    const parsed = uploadDocumentFieldsSchema.safeParse({
      title: title.trim() ? title : undefined,
      source: source.trim() ? source : undefined,
      writtenOn: writtenOn || undefined,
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
          setWrittenOn('')
          setAccess({ visibility: 'tenant', groupIds: [] })
        },
      }
    )
  }

  return (
    <form
      id="upload-form"
      onSubmit={submit}
      className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
      noValidate
    >
      <div className="space-y-4">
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
        <div>
          <label htmlFor="upload-written" className="label text-sm font-medium">
            Written <span className="text-muted font-normal">(optional)</span>
          </label>
          <input
            id="upload-written"
            type="date"
            className="input input-sm w-full"
            value={writtenOn}
            onChange={e => setWrittenOn(e.target.value)}
            disabled={upload.isPending}
            aria-describedby="upload-written-hint"
            aria-invalid={fieldErrorFor(issues, 'writtenOn') ? true : undefined}
          />
          <p id="upload-written-hint" className="mt-1 text-xs text-muted">
            Taken from the file where it has a date. Facts are dated by it; empty means today.
          </p>
          <FieldError message={fieldErrorFor(issues, 'writtenOn')} />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <AccessPicker
          idPrefix="upload"
          visibility={access.visibility}
          groupIds={access.groupIds}
          available={available}
          tenantName={tenant?.name}
          onChange={setAccess}
          disabled={upload.isPending}
        />
        <div className="mt-auto flex flex-wrap items-center justify-end gap-3">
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
      </div>
    </form>
  )
}
