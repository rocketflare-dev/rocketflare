/**
 * Counts the SideNav renders beside an item.
 *
 * The nav (`KIT_NAV` items in the app's `ui/nav.ts`) stays plain data consumed by the pure, tested
 * `filterNavConfig` — making it a hook would put a React dependency inside the one piece of navigation that is currently data.
 * So a `NavItem` declares a `badgeKey` and this resolves it, once, in `SideNav`.
 *
 * Two kinds of key. The kit's own two (`agentsAwaiting`, `knowledgeReview`), and every key a unit
 * or the app declares a source for (`navBadges`, merged by the assembly: `useKitUi().navBadges`).
 * A source is data — a GET path, a cache key and how to read the count — so a unit's main-bundle
 * entry carries no request code. Neither kind polls: a count is refreshed by the realtime nudge
 * that invalidates its key's root, like every other query, and when a lost socket opens again.
 *
 * Each entry is gated on its guard (the item's own guard for the kit's two), so a member never
 * fires a request for a count they would not be shown, and on the nav naming its key somewhere
 * (`navBadgeKeys`: nested children and drill panels and templates included), so a count no item
 * shows is never asked for.
 */
import { useQueries } from '@tanstack/react-query'
import { api } from '../api/api-client'
import { useKitUi } from '../kit-ui'
import { KNOWLEDGE_FACTS_GUARD } from '../navigation/feature-guards'
import type { NavConfig } from '../navigation/nav-config'
import { navBadgeKeys } from '../navigation/nav-tree'
import { useAwaitingInterruptCount } from './useAgents'
import { useMyReviewCount } from './useKnowledgeReviewCount'
import type { NavGuard } from './useNavGuard'
import { useNavGuard } from './useNavGuard'

/** The kit's own badge keys. Any other `NavItem.badgeKey` names a declared `NavBadgeSource`. */
export type NavBadgeKey = 'agentsAwaiting' | 'knowledgeReview'

const BADGE_GUARDS: Record<NavBadgeKey, NavGuard> = {
  agentsAwaiting: { action: 'read', subject: 'AgentRun' },
  // On the Knowledge item, but behind the knowledge-facts flag as well as its permission: a
  // tenant without the flag never asks (the route would 404).
  knowledgeReview: KNOWLEDGE_FACTS_GUARD,
}

export type NavBadges = Partial<Record<string, number>>

/** Badge keys whose answer had no `pagination.total`, reported once per page load. */
const misread = new Set<string>()

/**
 * The count a paginated answer carries (`pagination.total`). An answer without one is a source
 * whose route answers another shape (`{ count }`) and names no `count` reader: its badge would
 * stay blank with no sign, so it is reported on the console, once per key, naming the fix.
 */
function paginatedTotal(key: string, path: string) {
  return (body: unknown): number | undefined => {
    const total = (body as { pagination?: { total?: unknown } } | null)?.pagination?.total
    if (typeof total === 'number') return total
    if (!misread.has(key)) {
      misread.add(key)
      console.error(
        `nav badge '${key}': GET ${path} answered no \`pagination.total\`, so the badge shows ` +
          'nothing. A count route answering another shape names its reader on the source: ' +
          '`count: body => countSchema.parse(body).count`.'
      )
    }
    return undefined
  }
}

/** The counts `nav` names (the assembly's nav by default: `SideNav` passes the one it renders). */
export function useNavBadges(nav?: NavConfig): NavBadges {
  const canAccess = useNavGuard()
  const kitUi = useKitUi()
  const named = navBadgeKeys(nav ?? kitUi.nav)
  const sources = Object.entries(kitUi.navBadges)
  const awaiting = useAwaitingInterruptCount(
    named.has('agentsAwaiting') && canAccess(BADGE_GUARDS.agentsAwaiting)
  )
  const review = useMyReviewCount(
    named.has('knowledgeReview') && canAccess(BADGE_GUARDS.knowledgeReview)
  )
  const declared = useQueries({
    queries: sources.map(([key, source]) => ({
      queryKey: [...source.queryKey],
      queryFn: () => api.get<unknown>(source.path),
      enabled: named.has(key) && canAccess(source.guard),
      select: source.count ?? paginatedTotal(key, source.path),
      meta: { refetchOnSocketOpen: true },
    })),
  })
  const badges: NavBadges = {}
  // Zero is not a badge — an empty inbox should look like an empty inbox, not like a nought.
  if ((awaiting.data ?? 0) > 0) badges.agentsAwaiting = awaiting.data
  if ((review.data ?? 0) > 0) badges.knowledgeReview = review.data
  sources.forEach(([key], i) => {
    const value = declared[i]?.data
    if (typeof value === 'number' && value > 0) badges[key] = value
  })
  return badges
}
