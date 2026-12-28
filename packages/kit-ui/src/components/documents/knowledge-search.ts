/**
 * The Search page's pure parts about documents (`components/search/`): what the URL asks for and the
 * request it means, the filter options from the facets, the words for a too-common query, and
 * hits grouped under their document.
 */
import {
  type Document,
  type DocumentCard as DocumentCardData,
  type DocumentFacetValue,
  documentCardFromDocument,
  documentPath,
  documentSourceLabel,
  documentTypeLabel,
  type SearchHit,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { format, subDays, subMonths } from 'date-fns'

/** What the URL asks for, before validation. */
export interface SearchUrlState {
  query: string
  documentId: string
  /** The kit's page sets none: an upload's source is its file name, so they are no list to pick from. */
  sources: string[]
  contentTypes: string[]
  /** The days the documents were ADDED. */
  from: string
  to: string
  /** How recently they were WRITTEN: a {@link WRITTEN_WITHIN} key. */
  written?: WrittenWithin
  /** Only documents that say something about this entity. */
  about?: { type: string; id: string }
}

/** The choices of the "written" filter. */
export const WRITTEN_WITHIN = {
  '30d': { label: 'Last 30 days', days: 30 },
  '3m': { label: 'Last 3 months', months: 3 },
  '1y': { label: 'Last year', months: 12 },
} as const satisfies Record<string, { label: string; days?: number; months?: number }>
export type WrittenWithin = keyof typeof WRITTEN_WITHIN

const isWrittenWithin = (v: string | null): v is WrittenWithin =>
  v !== null && Object.hasOwn(WRITTEN_WITHIN, v)

/** The first day of a window that ends today, as `YYYY-MM-DD` in the reader's own time zone. */
export function writtenSince(within: WrittenWithin, today = new Date()): string {
  const { days = 0, months = 0 }: { days?: number; months?: number } = WRITTEN_WITHIN[within]
  return format(subDays(subMonths(today, months), days), 'yyyy-MM-dd')
}

/** `?about=<type>:<id>`; the id is the last part, for a type may hold a colon. */
export const aboutParam = (about: { type: string; id: string }) => `${about.type}:${about.id}`

function aboutFromParam(value: string | null): SearchUrlState['about'] {
  const at = value?.lastIndexOf(':') ?? -1
  if (!value || at < 1 || at === value.length - 1) return undefined
  return { type: value.slice(0, at), id: value.slice(at + 1) }
}

export function searchStateFromParams(params: URLSearchParams): SearchUrlState {
  const written = params.get('written')
  const about = aboutFromParam(params.get('about'))
  return {
    ...(isWrittenWithin(written) && { written }),
    ...(about && { about }),
    query: params.get('q') ?? '',
    documentId: params.get('documentId') ?? '',
    sources: params.getAll('source').filter(Boolean),
    contentTypes: params.getAll('type').filter(Boolean),
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
  }
}

/** The request body the URL state means — absent parts omitted, so a plain search stays plain. */
export function searchRequestInput(state: SearchUrlState, query = state.query) {
  const filters = {
    ...(state.sources.length ? { sources: state.sources } : {}),
    ...(state.contentTypes.length ? { contentTypes: state.contentTypes } : {}),
    ...(state.from ? { createdFrom: state.from } : {}),
    ...(state.to ? { createdTo: state.to } : {}),
    ...(state.written ? { writtenFrom: writtenSince(state.written) } : {}),
    ...(state.about ? { about: state.about } : {}),
  }
  return {
    query,
    ...(state.documentId ? { documentId: state.documentId } : {}),
    ...(Object.keys(filters).length ? { filters } : {}),
  }
}

/** How many filters are set (the document counts as one). */
export function activeFilterCount(state: SearchUrlState): number {
  return (
    (state.documentId ? 1 : 0) +
    state.sources.length +
    state.contentTypes.length +
    (state.from ? 1 : 0) +
    (state.to ? 1 : 0) +
    (state.written ? 1 : 0) +
    (state.about ? 1 : 0)
  )
}

export interface FilterOption {
  key: string
  label: string
  /** The URL values this option stands for (one label may cover several media types). */
  values: string[]
  /** Documents carrying it; null for a value only the URL names. */
  count: number | null
}

/**
 * One option per source the reader can see, plus any the URL holds that the facets do not list.
 *
 * @deprecated No replacement: one option per file name does not scale, so the Search page offers none.
 */
export function sourceOptions(facets: DocumentFacetValue[], selected: string[]): FilterOption[] {
  const out: FilterOption[] = facets.map(f => ({
    key: f.value,
    label: documentSourceLabel(f.value),
    values: [f.value],
    count: f.count,
  }))
  for (const value of selected)
    if (!facets.some(f => f.value === value))
      out.push({ key: value, label: documentSourceLabel(value), values: [value], count: null })
  return out
}

/** Media types grouped under the label a person reads ("Excel" is two of them). */
export function typeOptions(facets: DocumentFacetValue[], selected: string[]): FilterOption[] {
  const byLabel = new Map<string, FilterOption>()
  const add = (value: string, count: number | null) => {
    const label = documentTypeLabel(value)
    const option = byLabel.get(label) ?? { key: label, label, values: [], count: null }
    if (!option.values.includes(value)) option.values.push(value)
    if (count !== null) option.count = (option.count ?? 0) + count
    byLabel.set(label, option)
  }
  for (const f of facets) add(f.value, f.count)
  for (const value of selected) if (!facets.some(f => f.value === value)) add(value, null)
  return [...byLabel.values()]
}

/**
 * Why a search with only stopwords found nothing — the server said so (`lexical: 'no_terms'`), so
 * there is no word list here. One word, or several, phrased to match.
 */
export function tooCommonMessage(query: string): string {
  const words = query.trim().split(/\s+/).filter(Boolean)
  return words.length === 1
    ? `“${query.trim()}” is too common a word to search for on its own — try a more specific word.`
    : `Every word in “${query.trim()}” is too common to search for on its own — try a more specific word.`
}

export interface HitGroup {
  documentId: string
  title: string
  documentPassages: number
  hits: SearchHit[]
}

/** Hits in fused order, grouped under the document they came from (first appearance wins). */
export function groupHits(hits: SearchHit[]): HitGroup[] {
  const groups = new Map<string, HitGroup>()
  for (const hit of hits) {
    const group = groups.get(hit.documentId) ?? {
      documentId: hit.documentId,
      title: hit.title,
      documentPassages: hit.documentPassages,
      hits: [],
    }
    group.hits.push(hit)
    groups.set(hit.documentId, group)
  }
  return [...groups.values()]
}

/**
 * The card for a group, from the document the search answered with it. Without one (an older server)
 * it has what the hit itself carries, which is enough to render and to link.
 *
 * @deprecated No replacement: the Search page shows a document as one row, not a card.
 */
export function cardFor(group: HitGroup, doc: Document | undefined): DocumentCardData {
  if (doc) return documentCardFromDocument(doc)
  return {
    id: group.documentId,
    title: group.title,
    typeLabel: null,
    contentType: 'text/plain',
    status: 'indexed',
    excerpt: null,
    passages: group.documentPassages,
    sizeBytes: null,
    fileId: null,
    href: documentPath(group.documentId),
  }
}
