/**
 * A staging entity that might be a row we already know: its candidates, each with Merge
 * ("these are the same" — a domain candidate makes it a promote), and one Keep separate ("not the
 * same"). Shown on the entity page and in the review list. Same rules as `FactDoubt`: only the
 * item's reviewer or a manager acts; no success toast; a 409 is `alert-info`.
 */
import { ArrowsPointingInIcon } from '@heroicons/react/24/outline'
import {
  entityPath,
  type KnowledgeEntity,
  type PossibleMatchCandidate,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { Link } from 'react-router'
import { isStaleItem, useKeepEntitySeparate, useMergeEntity } from '../../hooks/useKnowledge'
import { FACT_BUTTON, useCanSettle } from './FactParts'

export interface PossibleMatchProps {
  entity: KnowledgeEntity
  candidates: readonly PossibleMatchCandidate[]
  reviewerUserId: string | null
}

export function PossibleMatch({ entity, candidates, reviewerUserId }: PossibleMatchProps) {
  const canSettle = useCanSettle()(reviewerUserId)
  const merge = useMergeEntity()
  const keep = useKeepEntitySeparate()
  const busy =
    (merge.isPending && merge.variables?.entityId === entity.id) ||
    (keep.isPending && keep.variables?.entityId === entity.id)
  const stale =
    (merge.isError && isStaleItem(merge.error) && merge.error) ||
    (keep.isError && isStaleItem(keep.error) && keep.error)

  return (
    <div className="@container" data-possible-match={entity.id}>
      <ul
        aria-label="Might be the same as"
        className="divide-y divide-[color:var(--border-subtle)]"
      >
        {candidates.map(c => (
          <li
            key={`${c.kind}:${c.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 py-1 text-sm first:pt-0 @2xl:grid-cols-[minmax(0,1fr)_9rem_6rem_6.5rem]"
          >
            <span className="min-w-0 break-words font-medium @max-2xl:col-start-1">
              {c.kind === 'staging' ? (
                <Link to={entityPath(entity.type, c.id)} className="link link-primary">
                  {c.label}
                </Link>
              ) : (
                c.label
              )}
            </span>
            <span className="text-secondary @max-2xl:col-start-1 @max-2xl:text-xs">
              {c.kind === 'domain' ? 'Existing record' : 'From documents'}
            </span>
            <span className="text-secondary tabular-nums @max-2xl:col-start-1 @max-2xl:text-xs">
              {Math.round(c.score * 100)}% alike
            </span>
            {canSettle && (
              <button
                type="button"
                className={`${FACT_BUTTON} btn-outline justify-self-end @max-2xl:col-start-2 @max-2xl:row-start-1 @max-2xl:row-span-3`}
                disabled={busy}
                aria-label={`Merge ${entity.name} into ${c.label}`}
                onClick={() =>
                  merge.mutate({
                    entityId: entity.id,
                    into:
                      c.kind === 'domain'
                        ? { kind: 'domain', id: c.id }
                        : { kind: 'staging', id: c.id },
                  })
                }
              >
                <ArrowsPointingInIcon className="w-4 h-4" />
                Merge
              </button>
            )}
          </li>
        ))}
      </ul>
      {canSettle ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-[color:var(--border-subtle)] pt-1">
          <span className="text-sm text-secondary">None of these?</span>
          <button
            type="button"
            className={`${FACT_BUTTON} btn-ghost`}
            disabled={busy}
            onClick={() => keep.mutate({ entityId: entity.id })}
          >
            Keep separate
          </button>
        </div>
      ) : (
        <p className="text-xs text-muted mt-1">
          Waiting for the person who added its document to decide.
        </p>
      )}
      {stale && (
        <p role="status" className="alert alert-info text-xs mt-2 py-1.5">
          {stale.message} — showing it as it stands now.
        </p>
      )}
    </div>
  )
}
