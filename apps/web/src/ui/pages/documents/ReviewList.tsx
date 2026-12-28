/**
 * The Knowledge page's "To review" view (`/documents?view=review`, D43): the open review items —
 * facts that are unconfirmed or whose sources disagree, and entities that might be one we already
 * know — addressed to me, or to everyone for a manager ("Only mine" narrows it). Not a queue
 * product: a filtered list, each item settled in place and linking to its entity page. Shown only
 * behind `KNOWLEDGE_FACTS_GUARD`; refreshed by the `['knowledge']` nudge, never polled.
 */
import { CheckBadgeIcon } from '@heroicons/react/24/outline'
import type { KnowledgeReviewItem } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { ReviewItem } from '@rocketflare/kit-ui/components/knowledge/ReviewItem'
import {
  EmptyState,
  PaginationControls,
  SectionPanel,
  SkeletonRows,
} from '@rocketflare/kit-ui/components/shared'
import { type ReviewFilters, useReviewItems } from '@rocketflare/kit-ui/hooks/useKnowledge'
import { usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
import { useState } from 'react'

export function ReviewList() {
  const { can } = usePermissions()
  const manager = can('manage', 'KnowledgeFact')
  const [page, setPage] = useState(1)
  const [kind, setKind] = useState<ReviewFilters['kind']>('')
  const [mine, setMine] = useState(false)
  const list = useReviewItems({ page, kind, mine: manager && mine ? true : undefined })
  const items = withoutRepeatedConflicts(list.data?.items ?? [])

  const filtered = kind !== '' || mine
  const showAll = () => {
    setKind('')
    setMine(false)
    setPage(1)
  }

  return (
    <SectionPanel flush>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[color:var(--border-subtle)] px-5 py-3">
        <label htmlFor="review-kind" className="sr-only">
          Kind
        </label>
        <select
          id="review-kind"
          className="select select-sm w-auto pointer-coarse:min-h-11"
          value={kind}
          onChange={e => {
            setKind(e.target.value as ReviewFilters['kind'])
            setPage(1)
          }}
        >
          <option value="">Everything</option>
          <option value="fact">Facts</option>
          <option value="possibleMatch">Possible matches</option>
        </select>
        {manager && (
          <label className="flex items-center gap-2 text-sm cursor-pointer pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={mine}
              onChange={e => {
                setMine(e.target.checked)
                setPage(1)
              }}
            />
            Only mine
          </label>
        )}
      </div>
      {list.isLoading ? (
        <div className="p-5">
          <SkeletonRows rows={6} />
        </div>
      ) : list.isError ? (
        <p className="p-5 text-sm text-error" role="alert">
          The review list could not be loaded.
        </p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={CheckBadgeIcon}
          message={filtered ? 'Nothing here to review' : 'Nothing to review'}
          description={
            filtered
              ? undefined
              : 'A fact that looks doubtful, or two documents that disagree, will wait here for you.'
          }
          action={
            filtered ? (
              <button type="button" className="btn btn-sm" onClick={showAll}>
                Show everything
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="divide-y divide-[color:var(--border-default)]" aria-label="Review items">
            {items.map(item => (
              <ReviewItem key={item.kind === 'fact' ? item.fact.id : item.entity.id} item={item} />
            ))}
          </ul>
          {list.data && (
            <div className="px-5 pb-5">
              <PaginationControls
                pagination={list.data.pagination}
                onPageChange={setPage}
                isLoading={list.isFetching}
              />
            </div>
          )}
        </>
      )}
    </SectionPanel>
  )
}

/**
 * Each side of a conflict is its own open item (the API counts facts), but the first side's item
 * already shows every other side with its own actions — so a later item whose fact is one of
 * those is dropped from the page rather than showing the same disagreement twice.
 */
export function withoutRepeatedConflicts(items: readonly KnowledgeReviewItem[]) {
  const shown = new Set<string>()
  const out: KnowledgeReviewItem[] = []
  for (const item of items) {
    if (item.kind === 'fact') {
      if (shown.has(item.fact.id)) continue
      shown.add(item.fact.id)
      for (const other of item.conflicts) shown.add(other.id)
    }
    out.push(item)
  }
  return out
}
