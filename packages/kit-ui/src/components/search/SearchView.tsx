/**
 * The search page's body: one box, then what it found. The URL is the state: `q`, `tab` and the
 * filters (`SearchFilters`, `knowledge-search.ts`), each written with `replace`, so a result page can
 * be shared and typing does not fill the history.
 *
 * All: documents beside the record the words name, with its facts, then everything else found by name.
 * The other tabs are one kind each, offered only where the reader could be answered. The filters
 * narrow documents only. Three reads, each with its own place, so a slow one holds up no other.
 */
import {
  ChatBubbleLeftRightIcon,
  ExclamationTriangleIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline'
import {
  SEARCH_MAX_LIMIT,
  type SearchRequest,
  searchRequestSchema,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { entityPath, type FactHitGroup } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { SEARCH_GROUP_MAX, SEARCH_KIND, type SearchGroup } from '@rocketflare/kit-contracts/search'
import { type ReactNode, useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ApiError } from '../../api/api-client'
import { useDocumentFacets } from '../../hooks/useDocuments'
import { useEntityCard, useMentionedFacts } from '../../hooks/useKnowledge'
import { useNavGuard } from '../../hooks/useNavGuard'
import {
  SEARCH_MIN_QUERY,
  useDocumentMatches,
  useSearchNames,
} from '../../hooks/useSearchEverything'
import { KNOWLEDGE_FACTS_GUARD } from '../../navigation/feature-guards'
import { KNOWLEDGE_GUARD, SETTINGS_GUARD } from '../../navigation/kit-nav'
import {
  activeFilterCount,
  groupHits,
  searchRequestInput,
  searchStateFromParams,
  tooCommonMessage,
} from '../documents/knowledge-search'
import { EmptyState, SearchInput, SectionPanel, SkeletonRows } from '../shared'
import { DocumentMatches } from './DocumentMatches'
import { rankDestinations } from './destinations'
import { RecordFacts } from './RecordFacts'
import { FILTER_PARAMS, SearchFilters } from './SearchFilters'
import { askInChatPath, findNote, kindIcon, listWords, Marked } from './search-parts'
import { entityOfHref, isRecordKind, SEARCH_TABS, type SearchTab, searchTabs } from './search-view'
import { isSearchShortcut } from './shortcut'
import { useDestinations } from './useDestinations'

const TYPING_PAUSE_MS = 400
/** In the All tab. */
const DOCUMENTS_SHOWN = 6
const PER_KIND = 5
const FACTS_SHOWN = 8
const GO_TO_SHOWN = 4

/** What each tab asks by name. All and Records ask every kind, for a unit's own are among them. */
const TAB_KINDS: Partial<Record<SearchTab, readonly string[]>> = {
  facts: [SEARCH_KIND.fact],
  people: [SEARCH_KIND.person],
}

export function SearchView() {
  const [params, setParams] = useSearchParams()
  const canAccess = useNavGuard()
  // An old link's `?source=` is dropped: nothing here would show it, or clear it.
  const state = { ...searchStateFromParams(params), sources: [] }
  const typed = state.query.trim()
  const query = typed.length >= SEARCH_MIN_QUERY ? typed : ''
  // An app may leave the knowledge base out: its routes are then not there to answer.
  const facets = useDocumentFacets()
  const reads = {
    documents: canAccess(KNOWLEDGE_GUARD) && !isNotThere(facets.error),
    facts: canAccess(KNOWLEDGE_FACTS_GUARD),
    people: canAccess(SETTINGS_GUARD),
  }
  const wanted = params.get('tab') as SearchTab | null
  const update = (edit: (next: URLSearchParams) => void) =>
    setParams(
      now => {
        const next = new URLSearchParams(now)
        edit(next)
        return next
      },
      { replace: true }
    )

  // A tab this reader is not offered asks as All does, which is what they are shown.
  const offered = searchTabs(reads)
  const asking: SearchTab =
    wanted && (offered.includes(wanted) || wanted === 'records') ? wanted : 'all'
  const names = useSearchNames({
    q: query,
    ...(TAB_KINDS[asking] && { kinds: TAB_KINDS[asking] }),
    limit: asking === 'all' ? PER_KIND : SEARCH_GROUP_MAX,
    enabled: asking !== 'documents',
  })
  const groups = names.data?.groups ?? []
  const tabs = searchTabs({ ...reads, groups })
  const tab = tabs.includes(asking) || (asking === 'records' && names.isPending) ? asking : 'all'

  const mentioned = useMentionedFacts(query, reads.facts && tab !== 'people')
  const records = mentioned.data?.entities ?? []
  const about = useAbout(state.about, records, groups)

  const parsed = query
    ? searchRequestSchema.safeParse({
        ...searchRequestInput(state, query),
        limit: SEARCH_MAX_LIMIT,
      })
    : null
  const request: SearchRequest | null =
    parsed?.success && reads.documents && (tab === 'all' || tab === 'documents')
      ? parsed.data
      : null
  const documents = useDocumentMatches(request)

  const filters = activeFilterCount(state)
  const clearFilters = () =>
    update(next => {
      for (const name of FILTER_PARAMS) next.delete(name)
    })
  const toTab = (next: SearchTab) =>
    update(p => {
      if (next === 'all') p.delete('tab')
      else p.set('tab', next)
    })

  const { pages, commands, mayAsk } = useDestinations()
  const goTo = rankDestinations(query, [...pages, ...commands], GO_TO_SHOWN)

  const askButton = mayAsk && query && (
    <Link to={askInChatPath(query)} className="btn btn-sm gap-1.5 pointer-coarse:min-h-11">
      <ChatBubbleLeftRightIcon className="w-4 h-4" aria-hidden="true" />
      Ask in chat
    </Link>
  )
  const clearButton = filters > 0 && (
    <button type="button" className="btn btn-sm pointer-coarse:min-h-11" onClick={clearFilters}>
      Clear filters
    </button>
  )

  const known = records.filter(r => r.facts.length > 0)
  const [card] = known
  // The documents have their own search here, and a record shown as a card is not listed again.
  const others = groups
    .filter(g => g.kind !== SEARCH_KIND.document)
    .filter(g => g.kind !== SEARCH_KIND.fact || !card)
    .map(g => ({
      ...g,
      items: card ? g.items.filter(i => i.href !== hrefOf(card)) : g.items,
    }))
    .filter(g => g.items.length > 0)
  const silent = (names.data?.unanswered ?? []).filter(
    label => !(reads.documents && label === 'Documents')
  )
  const namesQuiet = names.isError
    ? 'Names could not be searched.'
    : silent.length > 0
      ? `${listWords(silent)} did not answer.`
      : null
  const quiet = namesQuiet && (
    <p role="status" className="text-sm text-muted">
      {namesQuiet}
    </p>
  )

  const documentsPanel = (max?: number) => (
    <DocumentsPanel
      search={documents}
      query={query}
      invalid={parsed?.success === false}
      max={max}
      onAll={max ? () => toTab('documents') : undefined}
      clear={clearButton}
    />
  )

  const all = () => {
    const nothing =
      (!reads.documents || documents.data?.hits.length === 0) &&
      names.isSuccess &&
      silent.length === 0 &&
      !(reads.facts && mentioned.isPending) &&
      !card &&
      others.length === 0 &&
      goTo.length === 0
    if (nothing)
      return (
        <Nothing
          query={query}
          why={documents.data?.lexical === 'no_terms' ? tooCommonMessage(query) : null}
          filtered={filters > 0}
          action={clearButton || askButton}
        />
      )
    const aside = (
      <div className="min-w-0 space-y-4">
        {card && <RecordFacts group={card} max={FACTS_SHOWN} />}
        {others.map(group => (
          <Finds
            key={group.kind}
            group={group}
            query={query}
            onAll={group.items.length >= PER_KIND - 1 ? allOf(group.kind, tabs, toTab) : undefined}
          />
        ))}
        {names.isPending && !card && (
          <SectionPanel>
            <SkeletonRows rows={3} />
          </SectionPanel>
        )}
        {goTo.length > 0 && (
          <Finds
            group={{
              kind: 'page',
              label: 'Go to',
              items: goTo.map(d => ({
                id: d.id,
                title: d.label,
                detail: null,
                href: d.to,
                ...(d.detail && { label: d.detail }),
              })),
            }}
            query={query}
          />
        )}
        {quiet}
      </div>
    )
    if (!reads.documents) return aside
    // Nothing beside the documents: they take the width.
    if (!names.isPending && !card && others.length === 0 && goTo.length === 0)
      return (
        <div className="space-y-4">
          {documentsPanel(DOCUMENTS_SHOWN)}
          {quiet}
        </div>
      )
    return (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_21.25rem]">
        {documentsPanel(DOCUMENTS_SHOWN)}
        {aside}
      </div>
    )
  }

  /** A tab of names: its rows, and what to say with none. */
  const only = (shown: readonly SearchGroup[], label: string, before?: ReactNode) => {
    if (names.isPending && !before)
      return (
        <SectionPanel>
          <SkeletonRows rows={5} />
        </SectionPanel>
      )
    const rows = shown.filter(g => g.items.length > 0)
    return (
      <div className="space-y-4">
        {before}
        {rows.map(group => (
          <Finds key={group.kind} group={group} query={query} />
        ))}
        {quiet}
        {names.isSuccess && rows.length === 0 && !before && !quiet && (
          <SectionPanel>
            <EmptyState
              icon={MagnifyingGlassIcon}
              size="sm"
              message={`No ${label} match “${query}”`}
              action={
                <button
                  type="button"
                  className="btn btn-sm pointer-coarse:min-h-11"
                  onClick={() => toTab('all')}
                >
                  Show all results
                </button>
              }
            />
          </SectionPanel>
        )}
      </div>
    )
  }

  const results = () => {
    switch (tab) {
      case 'documents':
        return documentsPanel()
      case 'facts': {
        const shown = new Set(known.map(hrefOf))
        return only(
          groups
            .filter(g => g.kind === SEARCH_KIND.fact)
            .map(g => ({ ...g, items: g.items.filter(i => !shown.has(i.href)) })),
          'facts',
          known.length > 0 && (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {known.map(group => (
                <RecordFacts key={hrefOf(group)} group={group} />
              ))}
            </div>
          )
        )
      }
      case 'records':
        return only(
          groups.filter(g => isRecordKind(g.kind)),
          'records'
        )
      case 'people':
        return only(
          groups.filter(g => g.kind === SEARCH_KIND.person),
          'people'
        )
      default:
        return all()
    }
  }

  return (
    <div>
      <SearchBox value={state.query} onChange={q => update(p => setOrDelete(p, 'q', q))} />
      <div className="mt-3 mb-4 flex flex-wrap items-center justify-between gap-x-4 border-b border-[color:var(--border-default)]">
        <div role="tablist" aria-label="Kinds of result" className="tabs tabs-border -mb-px">
          {tabs.map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`tab px-3 pointer-coarse:min-h-11 ${tab === id ? 'tab-active font-semibold' : ''}`}
              onClick={() => toTab(id)}
            >
              {SEARCH_TABS[id]}
            </button>
          ))}
        </div>
        {reads.documents && query && (tab === 'all' || tab === 'documents') && (
          <div className="py-1.5">
            <SearchFilters state={state} about={about} update={update} />
          </div>
        )}
      </div>
      <div role="tabpanel" aria-label={SEARCH_TABS[tab]}>
        {query ? (
          results()
        ) : (
          <EmptyState
            icon={MagnifyingGlassIcon}
            message="Search everything you can open"
            description={
              typed ? 'Type at least two characters.' : 'Type a name, a few words or a question.'
            }
          />
        )}
      </div>
    </div>
  )
}

const isNotThere = (error: unknown) => error instanceof ApiError && error.status === 404

const hrefOf = (group: FactHitGroup) => entityPath(group.entity.type, group.entity.id)

const setOrDelete = (params: URLSearchParams, name: string, value: string) => {
  if (value) params.set(name, value)
  else params.delete(name)
}

const TAB_OF_KIND: Record<string, SearchTab> = {
  [SEARCH_KIND.fact]: 'facts',
  [SEARCH_KIND.person]: 'people',
}

/** What "All" beside a list opens: its own tab, where this reader has one. */
function allOf(kind: string, tabs: readonly SearchTab[], toTab: (tab: SearchTab) => void) {
  const tab = TAB_OF_KIND[kind] ?? (isRecordKind(kind) ? 'records' : undefined)
  return tab && tabs.includes(tab) ? () => toTab(tab) : undefined
}

/**
 * The record "About …" is for: the one the URL names, else the first the search found. Its name comes
 * from what was found, or from its page when a link names one these words do not.
 */
function useAbout(
  chosen: { type: string; id: string } | undefined,
  records: readonly FactHitGroup[],
  groups: readonly SearchGroup[]
) {
  const found = [
    ...records.map(r => ({ type: r.entity.type, id: r.entity.id, name: r.entity.name })),
    ...groups
      .filter(g => g.kind === SEARCH_KIND.record)
      .flatMap(g => g.items)
      .flatMap(item => {
        const entity = entityOfHref(item.href)
        return entity ? [{ ...entity, name: item.title }] : []
      }),
  ]
  const same = chosen && found.find(f => f.type === chosen.type && f.id === chosen.id)
  const page = useEntityCard(chosen?.type, chosen?.id, Boolean(chosen && !same))
  if (!chosen) return found[0] ?? null
  return same ?? { ...chosen, name: page.data?.entity.name ?? null }
}

/** The page's own box. It takes the shortcut here, where the top bar shows none. */
function SearchBox({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!inputRef.current?.value) inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e)) return
      e.preventDefault()
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <search>
      <form
        onSubmit={e => {
          e.preventDefault()
          // Leaving the box reports what it holds at once; Enter should not cost the place in it.
          inputRef.current?.blur()
          inputRef.current?.focus()
        }}
      >
        <SearchInput
          inputRef={inputRef}
          value={value}
          onChange={onChange}
          debounceMs={TYPING_PAUSE_MS}
          placeholder="Search or ask"
          aria-label="Search everything"
          className="[&_.input]:h-11 [&_input]:text-base"
        />
      </form>
    </search>
  )
}

function DocumentsPanel({
  search,
  query,
  invalid,
  max,
  onAll,
  clear,
}: {
  search: ReturnType<typeof useDocumentMatches>
  query: string
  /** The link's filters make no request. */
  invalid: boolean
  max?: number
  onAll?: () => void
  clear: ReactNode
}) {
  const { data } = search
  if (invalid)
    return (
      <SectionPanel>
        <EmptyState
          icon={ExclamationTriangleIcon}
          size="sm"
          message="These filters do not go together"
          action={clear}
        />
      </SectionPanel>
    )
  if (search.isError)
    return (
      <SectionPanel>
        <EmptyState
          icon={ExclamationTriangleIcon}
          size="sm"
          message="Documents could not be searched"
          action={
            <button
              type="button"
              className="btn btn-sm pointer-coarse:min-h-11"
              onClick={() => void search.refetch()}
            >
              Try again
            </button>
          }
        />
      </SectionPanel>
    )
  if (!data)
    return (
      <SectionPanel title="Documents">
        <SkeletonRows rows={6} />
      </SectionPanel>
    )
  if (data.hits.length === 0)
    return (
      <SectionPanel>
        <EmptyState
          icon={MagnifyingGlassIcon}
          size="sm"
          message={`No documents match “${query}”`}
          description={
            data.lexical === 'no_terms'
              ? tooCommonMessage(query)
              : clear
                ? 'The filters may be hiding them.'
                : undefined
          }
          action={clear}
        />
      </SectionPanel>
    )
  const count = groupHits(data.hits).length
  return (
    <SectionPanel
      flush
      title="Documents"
      actions={
        onAll && max && count > max ? (
          <PanelButton onClick={onAll}>All document matches</PanelButton>
        ) : (
          <span className="text-sm text-secondary tabular-nums">
            {count} {count === 1 ? 'document' : 'documents'}
          </span>
        )
      }
    >
      <DocumentMatches
        hits={data.hits}
        documents={data.documents ?? []}
        query={data.query}
        {...(max && { max })}
      />
    </SectionPanel>
  )
}

/** One kind of thing found by name. */
function Finds({ group, query, onAll }: { group: SearchGroup; query: string; onAll?: () => void }) {
  const Icon = kindIcon(group.kind)
  return (
    <SectionPanel
      flush
      title={group.label}
      actions={onAll && <PanelButton onClick={onAll}>All</PanelButton>}
    >
      <ul className="divide-y divide-[color:var(--border-subtle)]" aria-label={group.label}>
        {group.items.map(item => {
          const note = findNote(group.kind, item)
          return (
            <li key={item.id}>
              <Link
                to={item.href}
                className="flex items-center gap-3 px-5 py-2 text-sm hover:bg-[color:var(--surface-hover)] pointer-coarse:min-h-11"
              >
                <Icon className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    <Marked text={item.title} query={query} />
                  </span>
                  {item.detail && (
                    <span className="block truncate text-xs text-secondary">{item.detail}</span>
                  )}
                </span>
                {note && <span className="shrink-0 text-xs text-muted">{note}</span>}
              </Link>
            </li>
          )
        })}
      </ul>
    </SectionPanel>
  )
}

function PanelButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      className="touch-target link link-primary link-hover text-sm font-medium"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function Nothing({
  query,
  why,
  filtered,
  action,
}: {
  query: string
  why: string | null
  filtered: boolean
  action: ReactNode
}) {
  return (
    <SectionPanel>
      <EmptyState
        icon={MagnifyingGlassIcon}
        message={`Nothing matches “${query}”`}
        description={
          why ?? (filtered ? 'The filters may be hiding documents.' : 'Try fewer or other words.')
        }
        action={action || undefined}
      />
    </SectionPanel>
  )
}
