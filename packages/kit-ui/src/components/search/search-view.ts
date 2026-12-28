/** The search page's pure parts: which tabs a reader has, and the piece of a passage a row shows. */
import { SEARCH_KIND, type SearchGroup } from '@rocketflare/kit-contracts/search'
import { highlightMatches, stripMarkdown } from '../documents/highlight'

export const SEARCH_TABS = {
  all: 'All',
  documents: 'Documents',
  facts: 'Facts',
  records: 'Records',
  people: 'People',
} as const
export type SearchTab = keyof typeof SEARCH_TABS

/** The kinds the kit answers under a tab or a heading of their own; any other is a unit's record. */
const NOT_RECORDS: readonly string[] = Object.values(SEARCH_KIND).filter(
  kind => kind !== SEARCH_KIND.record
)
export const isRecordKind = (kind: string): boolean => !NOT_RECORDS.includes(kind)

/** The tabs whose kind can be answered for this reader. */
export function searchTabs(may: {
  documents: boolean
  facts: boolean
  people: boolean
  /** What the search found, for the records only a unit knows of. */
  groups?: readonly SearchGroup[]
}): SearchTab[] {
  return [
    'all',
    ...(may.documents ? (['documents'] as const) : []),
    ...(may.facts ? (['facts'] as const) : []),
    ...(may.facts || may.groups?.some(g => isRecordKind(g.kind)) ? (['records'] as const) : []),
    ...(may.people ? (['people'] as const) : []),
  ]
}

const LEAD = 70

/**
 * A passage as plain text, starting just before the first word that matched, so the two lines a row
 * shows hold the match.
 */
export function aroundMatch(passage: string, query: string): string {
  const text = stripMarkdown(passage).replace(/\s+/g, ' ').trim()
  const [first, second] = highlightMatches(text, query)
  const at = first && !first.match && second ? first.text.length : 0
  if (at <= LEAD) return text
  const from = text.indexOf(' ', at - LEAD) + 1
  return from > 0 && from <= at ? `…${text.slice(from)}` : text
}

/** `/knowledge/entities/<type>/<id>` read back: a found record says which entity it is by its link. */
export function entityOfHref(href: string): { type: string; id: string } | null {
  const match = /^\/knowledge\/entities\/([^/?#]+)\/([^/?#]+)/.exec(href)
  if (!match?.[1] || !match[2]) return null
  try {
    return { type: decodeURIComponent(match[1]), id: decodeURIComponent(match[2]) }
  } catch {
    return null
  }
}
