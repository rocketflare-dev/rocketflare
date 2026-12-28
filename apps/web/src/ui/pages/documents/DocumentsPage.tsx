/**
 * `/documents`: the tenant knowledge base. The documents, searched, filtered and paged
 * (`DocumentsList`, its state in the URL), under a header whose Paste text and Upload file open that
 * form above the list (`?tab=text|file`, so a link can open it): paste text → `POST
 * /api/ai/documents/ingest`, or a file (type/size checked client-side with the shared allowlist) →
 * the `documents` upload target (straight to storage). With knowledge facts on,
 * `?view=review|facts` are the page's other two views. Search is its own page, `/search`.
 */

import { ArrowUpTrayIcon, PencilSquareIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { DocumentsList } from '@rocketflare/kit-ui/components/documents/DocumentsList'
import { DocumentsMaintenance } from '@rocketflare/kit-ui/components/documents/DocumentsMaintenance'
import { DOCUMENTS_VIEW_PARAMS } from '@rocketflare/kit-ui/components/documents/documents-view'
import { IngestTextForm } from '@rocketflare/kit-ui/components/documents/IngestTextForm'
import { UploadDocumentForm } from '@rocketflare/kit-ui/components/documents/UploadDocumentForm'
import { PageHeader, SectionPanel } from '@rocketflare/kit-ui/components/shared'
import { useMyReviewCount } from '@rocketflare/kit-ui/hooks/useKnowledge'
import { useNavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import { KNOWLEDGE_FACTS_GUARD } from '@rocketflare/kit-ui/navigation/feature-guards'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { FACTS_VIEW_PARAMS, FactsBrowser } from './FactsBrowser'
import { ReviewList } from './ReviewList'

/** The add forms, by their `?tab=` value. */
const ADD_FORMS = {
  text: {
    title: 'Paste text',
    icon: PencilSquareIcon,
    form: <IngestTextForm />,
  },
  file: {
    title: 'Upload file',
    icon: ArrowUpTrayIcon,
    form: <UploadDocumentForm />,
  },
} as const
type AddForm = keyof typeof ADD_FORMS

const DESCRIPTIONS: Record<KnowledgeView, string> = {
  documents: 'Documents that people and agents here can search and read.',
  review: 'Facts that need a person to check them.',
  facts: 'What your documents say, by who or what it is about.',
}

export default function DocumentsPage() {
  const canAccess = useNavGuard()
  const facts = canAccess(KNOWLEDGE_FACTS_GUARD)
  const [params, setParams] = useSearchParams()
  const requested = params.get('view')
  const view: KnowledgeView =
    facts && (requested === 'review' || requested === 'facts') ? requested : 'documents'
  const tab = params.get('tab')
  const adding: AddForm | null = tab === 'text' || tab === 'file' ? tab : null
  const setAdding = (next: AddForm | null) =>
    setParams(
      p => {
        const out = new URLSearchParams(p)
        if (next) out.set('tab', next)
        else out.delete('tab')
        return out
      },
      { replace: true }
    )
  const addButton = (id: AddForm, className: string) => {
    const { title, icon: Icon } = ADD_FORMS[id]
    return (
      <button
        type="button"
        className={`btn btn-sm gap-1.5 pointer-coarse:min-h-11 ${className}`}
        aria-expanded={adding === id}
        onClick={() => setAdding(id)}
      >
        <Icon className="w-4 h-4" />
        {title}
      </button>
    )
  }

  return (
    <div>
      <PageHeader
        title="Knowledge"
        description={DESCRIPTIONS[view]}
        actions={
          view === 'documents' ? (
            <>
              {addButton('text', '')}
              {addButton('file', 'btn-primary')}
            </>
          ) : undefined
        }
      />
      {facts && (
        <ViewSwitch
          view={view}
          onChange={next =>
            setParams(
              p => {
                const out = new URLSearchParams(p)
                // A view's own state does not follow it into another view.
                for (const name of [...FACTS_VIEW_PARAMS, ...DOCUMENTS_VIEW_PARAMS, 'tab'])
                  out.delete(name)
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
        <div className="space-y-6">
          {adding && (
            <SectionPanel
              title={ADD_FORMS[adding].title}
              actions={
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-square -my-1 pointer-coarse:size-11 pointer-coarse:-my-2.5"
                  aria-label="Close"
                  onClick={() => setAdding(null)}
                >
                  <XMarkIcon className="w-5 h-5" />
                </button>
              }
            >
              {ADD_FORMS[adding].form}
            </SectionPanel>
          )}
          <DocumentsMaintenance />
          <DocumentsList facts={facts} />
        </div>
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
      className={`tab gap-2 ${view === id ? 'tab-active font-semibold' : ''}`}
      onClick={() => onChange(id)}
    >
      {label}
      {extra}
    </button>
  )
  return (
    <div
      role="tablist"
      aria-label="Knowledge view"
      className="tabs tabs-border mb-6 border-b border-[color:var(--border-default)]"
    >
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
