/**
 * Paste text into the knowledge base: title, text counted against `INGEST_TEXT_MAX_CHARS`,
 * optional source and who can see it, validated with `ingestTextRequestSchema`. What the add did
 * shows beside the button (toasts are for errors only); the form clears on success.
 */
import {
  INGEST_TEXT_MAX_CHARS,
  ingestTextRequestSchema,
} from '@rocketflare/kit-contracts/ai/embeddings'
import type { ResourceVisibility } from '@rocketflare/kit-contracts/org/groups'
import { type FormEvent, useState } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { useIngestText } from '../../hooks/useDocuments'
import { useShareableGroups } from '../../hooks/useShareableGroups'
import { AccessPicker, FieldError, fieldErrorFor } from '../shared'

type Issue = { path: PropertyKey[]; message: string }

export function IngestTextForm() {
  const ingest = useIngestText()
  const { tenant } = useAuth()
  const available = useShareableGroups()
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [writtenOn, setWrittenOn] = useState('')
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
      writtenOn: writtenOn || undefined,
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
        setWrittenOn('')
        setAccess({ visibility: 'tenant', groupIds: [] })
      },
    })
  }

  return (
    <form
      id="ingest-form"
      onSubmit={submit}
      className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
      noValidate
    >
      <div className="space-y-3">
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
            rows={11}
            value={text}
            onChange={e => setText(e.target.value)}
            disabled={ingest.isPending}
            aria-invalid={over || fieldErrorFor(issues, 'text') ? true : undefined}
          />
          <FieldError message={fieldErrorFor(issues, 'text')} />
        </div>
      </div>
      <div className="flex flex-col gap-4">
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
        <div>
          <label htmlFor="doc-written" className="label text-sm font-medium">
            Written <span className="text-muted font-normal">(optional)</span>
          </label>
          <input
            id="doc-written"
            type="date"
            className="input input-sm w-full"
            value={writtenOn}
            onChange={e => setWrittenOn(e.target.value)}
            disabled={ingest.isPending}
            aria-describedby="doc-written-hint"
            aria-invalid={fieldErrorFor(issues, 'writtenOn') ? true : undefined}
          />
          <p id="doc-written-hint" className="mt-1 text-xs text-muted">
            Facts are dated by it; empty means today.
          </p>
          <FieldError message={fieldErrorFor(issues, 'writtenOn')} />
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
        <div className="mt-auto flex flex-wrap items-center justify-end gap-3">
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
      </div>
    </form>
  )
}
