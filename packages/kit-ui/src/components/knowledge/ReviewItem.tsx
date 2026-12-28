/**
 * One open review item as the review list renders it: a FACT (with every visible other side
 * of its conflict, each with its own source and "Use this one", so a disagreement is settled
 * where both sides can be read) or a POSSIBLE MATCH. Each links to its entity's page.
 */
import { entityPath, type KnowledgeReviewItem } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { FactItem, factLabel } from './FactParts'
import { PossibleMatch } from './PossibleMatch'

export function ReviewItem({ item }: { item: KnowledgeReviewItem }) {
  if (item.kind === 'possibleMatch') {
    return (
      <Item id={item.entity.id} entity={item.entity} reason="Possible match">
        <PossibleMatch
          entity={item.entity}
          candidates={item.candidates}
          reviewerUserId={item.reviewerUserId}
        />
      </Item>
    )
  }
  const { fact, entity, conflicts } = item
  if (conflicts.length === 0)
    return (
      <Item
        id={fact.id}
        entity={entity}
        about={factLabel(fact)}
        reason="Not sure it was read right"
      >
        <FactItem fact={fact} />
      </Item>
    )
  return (
    <Item id={fact.id} entity={entity} about={factLabel(fact)} reason="Sources disagree">
      <div className="grid gap-x-8 gap-y-4 xl:grid-cols-2">
        {[fact, ...conflicts].map((side, _, sides) => (
          <FactItem key={side.id} fact={side} others={sides} />
        ))}
      </div>
    </Item>
  )
}

/** What the item is about, linked to its page, and why it needs a person; the choice beside it. */
function Item({
  id,
  entity,
  about,
  reason,
  children,
}: {
  id: string
  entity: { type: string; id: string; name: string }
  about?: string
  reason: string
  children: ReactNode
}) {
  return (
    <li
      className="grid gap-x-8 gap-y-2 px-5 py-3 lg:grid-cols-[13rem_minmax(0,1fr)]"
      data-review-item={id}
    >
      <div className="min-w-0">
        <h2 className="text-sm font-semibold break-words">
          <Link to={entityPath(entity.type, entity.id)} className="link link-hover">
            {entity.name}
          </Link>
        </h2>
        {about && <p className="text-sm text-secondary break-words">{about}</p>}
        <span className="status-badge mt-1" data-status="awaiting-review">
          {reason}
        </span>
      </div>
      <div className="min-w-0">{children}</div>
    </li>
  )
}
