/**
 * The documents list's state, as the URL holds it: what each parameter means, and the request it
 * asks for. Pure, so `DocumentsList` holds none of it.
 */
import {
  DOCUMENT_SORTS,
  DOCUMENT_UPLOAD_TYPES,
  type DocumentFacetValue,
  type DocumentSort,
  documentTypeLabel,
} from '@rocketflare/kit-contracts/ai/embeddings'
import type { DocumentsFilters } from '../../hooks/useDocuments'

/** The URL params the list owns, named apart from the Knowledge page's other views'. */
export const DOCUMENTS_VIEW_PARAMS = ['dq', 'dby', 'dtype', 'dshow', 'dsort', 'dpage'] as const

export const DOCUMENTS_PAGE_SIZE = 50

/** What the Show choice narrows the list to; the last three only while facts are on. */
export const DOCUMENT_SHOWS = [
  { value: 'failed', label: 'Failed', filter: { status: 'failed' } },
  { value: 'indexing', label: 'Indexing', filter: { status: 'pending' } },
  { value: 'review', label: 'Facts to review', facts: true, filter: { facts: 'review' } },
  {
    value: 'unread',
    label: 'Facts need reading',
    facts: true,
    filter: { facts: 'unread' },
  },
  { value: 'reading', label: 'Reading facts', facts: true, filter: { facts: 'waiting' } },
] as const satisfies readonly {
  value: string
  label: string
  facts?: true
  filter: Pick<DocumentsFilters, 'status' | 'facts'>
}[]
export type DocumentShow = (typeof DOCUMENT_SHOWS)[number]['value']

export const DEFAULT_SORT: DocumentSort = '-createdAt'

export interface DocumentsView {
  q: string
  /** A person's id, `NO_DOCUMENT_OWNER`, or everyone. */
  by: string
  /** A type as it is labelled: several media types may share one. */
  type: string
  show: DocumentShow | ''
  sort: DocumentSort
  page: number
}

/** The shows on offer. */
export const showsFor = (facts: boolean) => DOCUMENT_SHOWS.filter(s => facts || !('facts' in s))

export function readDocumentsView(params: URLSearchParams, facts: boolean): DocumentsView {
  const show = params.get('dshow')
  const sort = params.get('dsort')
  return {
    q: params.get('dq') ?? '',
    by: params.get('dby') ?? '',
    type: params.get('dtype') ?? '',
    show: showsFor(facts).find(s => s.value === show)?.value ?? '',
    sort: DOCUMENT_SORTS.find(s => s === sort) ?? DEFAULT_SORT,
    page: Math.max(1, Math.floor(Number(params.get('dpage') ?? 1)) || 1),
  }
}

/** The types there are, one entry a label, most documents first. */
export function documentTypeChoices(contentTypes: readonly DocumentFacetValue[]) {
  const counts = new Map<string, number>()
  for (const { value, count } of contentTypes) {
    const label = documentTypeLabel(value)
    counts.set(label, (counts.get(label) ?? 0) + count)
  }
  return [...counts]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/** Every media type read as `label`: the ones the kit knows, and any other a document has. */
function mediaTypesOf(label: string, contentTypes: readonly DocumentFacetValue[]): string[] {
  const all = new Set([...Object.keys(DOCUMENT_UPLOAD_TYPES), ...contentTypes.map(t => t.value)])
  return [...all].filter(type => documentTypeLabel(type) === label)
}

export function documentsFilters(
  view: DocumentsView,
  contentTypes: readonly DocumentFacetValue[]
): DocumentsFilters {
  return {
    page: view.page,
    pageSize: DOCUMENTS_PAGE_SIZE,
    q: view.q,
    owners: view.by ? [view.by] : undefined,
    types: view.type ? mediaTypesOf(view.type, contentTypes) : undefined,
    sort: view.sort,
    ...DOCUMENT_SHOWS.find(s => s.value === view.show)?.filter,
  }
}
