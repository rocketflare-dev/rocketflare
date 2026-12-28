/**
 * `GET /api/search`: the things a few words name, from every unit that keeps some. Each unit
 * declares its own lists (`searchLists`); they are asked at the same time, each with its own time
 * limit, and one that fails or is slow is named in `unanswered` while the rest is still an answer.
 *
 * Nothing here ranks one kind against another: the reader sees them under their own headings, each
 * list best first. Documents by meaning, with passages and filters, are the knowledge unit's own
 * search; its list here is the few a palette shows.
 */
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import {
  type SearchEverythingQuery,
  type SearchEverythingResponse,
  type SearchFind,
  type SearchGroup,
  searchFindSchema,
} from '@rocketflare/kit-contracts/search'
import type { AppConfig } from '../config/registry'
import type { Database } from '../db/client'
import type { AuthContext } from '../http/types'
import type { Logger } from '../observability/logger'
import { type AccessScope, accessScopeOf } from '../permissions/internal/access-sql'
import type { Defer, Platform } from '../platform/types'
import { type CoreUnit, isGovernedUnit } from '../units/units'

/** How long one list may take before the answer goes without it. */
export const SEARCH_LIST_TIMEOUT_MS = 2_000

/** What a list is handed: whose search it is, and what it may read with. */
export interface SearchContext {
  readonly db: Database
  readonly cfg: AppConfig
  readonly platform: Pick<Platform, 'ai'>
  readonly auth: AuthContext
  /** The only organisation a list may read. */
  readonly tenantId: string
  readonly userId: string
  /** Which restricted rows the reader may see. */
  readonly scope: AccessScope
  readonly units: readonly CoreUnit[]
  readonly defer: Defer
}

export interface SearchListInput {
  /** What was typed, trimmed. */
  readonly q: string
  /** Answer at most this many, best first. */
  readonly limit: number
  /** Aborted when the time is up: pass it to a `fetch`. */
  readonly signal: AbortSignal
}

/**
 * One kind of thing a unit can find by name.
 *
 * `find` filters by `ctx.tenantId` and by what the reader may see: a hidden row must leave nothing,
 * not even a gap. Escape what it puts in a pattern (`containsPattern`).
 */
export interface SearchList {
  /** The kit's own word, or `<unit id>.<name>`. */
  readonly kind: string
  /** The heading over what it finds ("Tickets"). */
  readonly label: string
  /** Lower comes first; the kit's are 10 to 60. */
  readonly order: number
  /** Who is offered the list at all; anyone when absent. */
  readonly guard?: { readonly action: Actions; readonly subject: Subjects }
  /** The flag it is behind. */
  readonly feature?: string
  find(ctx: SearchContext, input: SearchListInput): Promise<readonly SearchFind[]>
}

export class InvalidSearchListError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidSearchListError'
  }
}

/** Every unit's lists in order. Refuses two of one kind, and a unit's kind that is not its own. */
export function searchListsOf(
  units: readonly CoreUnit[]
): readonly { unit: CoreUnit; list: SearchList }[] {
  const out = new Map<string, { unit: CoreUnit; list: SearchList }>()
  for (const unit of units) {
    for (const list of unit.searchLists ?? []) {
      if (isGovernedUnit(unit) && !list.kind.startsWith(`${unit.id}.`)) {
        throw new InvalidSearchListError(
          `The unit '${unit.id}' declares the search list '${list.kind}': name it '${unit.id}.<name>'`
        )
      }
      const other = out.get(list.kind)
      if (other) {
        throw new InvalidSearchListError(
          `Two search lists are called '${list.kind}': the units '${other.unit.id}' and '${unit.id}'`
        )
      }
      out.set(list.kind, { unit, list })
    }
  }
  return [...out.values()].sort((a, b) => a.list.order - b.list.order)
}

/** May this reader be offered it: the unit's own door, the flag, then the permission. */
function offeredTo(auth: AuthContext, unit: CoreUnit, list: SearchList): boolean {
  if (isGovernedUnit(unit) && !auth.domains.includes(unit.id)) return false
  if (list.feature && !auth.features.includes(list.feature)) return false
  return !list.guard || auth.ability.can(list.guard.action, list.guard.subject)
}

export interface SearchDeps extends Omit<SearchContext, 'tenantId' | 'userId' | 'scope'> {
  readonly tenantId: string
  readonly logger: Pick<Logger, 'warn'>
  /** {@link SEARCH_LIST_TIMEOUT_MS} when absent. */
  readonly timeoutMs?: number
}

export async function searchEverything(
  deps: SearchDeps,
  query: SearchEverythingQuery
): Promise<SearchEverythingResponse> {
  const { auth, units, logger, tenantId, timeoutMs = SEARCH_LIST_TIMEOUT_MS } = deps
  const ctx: SearchContext = {
    db: deps.db,
    cfg: deps.cfg,
    platform: deps.platform,
    auth,
    tenantId,
    userId: auth.user.id,
    scope: accessScopeOf(auth),
    units,
    defer: deps.defer,
  }
  const asked = searchListsOf(units).filter(
    ({ unit, list }) =>
      (!query.kinds?.length || query.kinds.includes(list.kind)) && offeredTo(auth, unit, list)
  )
  const answers = await Promise.all(
    asked.map(async ({ list }): Promise<{ label: string; group?: SearchGroup }> => {
      try {
        const found = await inTime(timeoutMs, signal =>
          list.find(ctx, { q: query.q, limit: query.limit, signal })
        )
        const items = found.slice(0, query.limit).map(item => searchFindSchema.parse(item))
        return { label: list.label, group: { kind: list.kind, label: list.label, items } }
      } catch (err) {
        // Its label is all the reader is told; what was typed is not logged.
        logger.warn({ err, tenantId, kind: list.kind }, 'search: a list did not answer')
        return { label: list.label }
      }
    })
  )
  return {
    query: query.q,
    groups: answers.flatMap(a => (a.group?.items.length ? [a.group] : [])),
    unanswered: answers.flatMap(a => (a.group ? [] : [a.label])),
  }
}

async function inTime<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`no answer in ${ms} ms`))
    }, ms)
  })
  try {
    return await Promise.race([run(controller.signal), late])
  } finally {
    clearTimeout(timer)
  }
}
