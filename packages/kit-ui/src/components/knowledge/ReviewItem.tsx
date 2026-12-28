/**
 * One open review item as the review list renders it: a FACT, settled with the form its own page has
 * (`FactChange.tsx`), every visible side of a disagreement with its source; or a POSSIBLE MATCH. Each
 * links to its entity's page.
 */
import {
  entityPath,
  type Fact,
  type FactField,
  type KnowledgeReviewItem,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { FACT_WAITING, FactActions, FactForm } from './FactChange'
import { FactEvidence, FactValue, factLabel, useCanSettle } from './FactParts'
import { valuesOf } from './fact-rows'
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
  const { fact, entity, conflicts, field } = item
  const doubtful = conflicts.length === 0
  return (
    <Item
      id={fact.id}
      entity={entity}
      about={factLabel(fact)}
      reason={doubtful ? 'Not sure it was read right' : 'Sources disagree'}
    >
      {doubtful ? (
        <Unsure fact={fact} field={field} />
      ) : (
        <Disagreement sides={[fact, ...conflicts]} field={field} />
      )}
    </Item>
  )
}

/** One value read without confidence: right, or change it. */
function Unsure({ fact, field }: { fact: Fact; field: FactField | undefined }) {
  const canSettle = useCanSettle()
  const [changing, setChanging] = useState(false)
  return (
    <div data-fact={fact.id}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold break-words">
            <FactValue fact={fact} />
          </p>
          <FactEvidence fact={fact} brief />
        </div>
        {canSettle(fact.reviewerUserId)
          ? !changing && <FactActions facts={[fact]} onChange={() => setChanging(true)} />
          : waiting}
      </div>
      {changing && (
        <div className="mt-3">
          <FactForm
            values={valuesOf([fact])}
            disagree={false}
            field={field}
            onDone={() => setChanging(false)}
          />
        </div>
      )}
    </div>
  )
}

function Disagreement({ sides, field }: { sides: readonly Fact[]; field: FactField | undefined }) {
  const canSettle = useCanSettle()
  const values = valuesOf(sides)
  if (sides.every(f => canSettle(f.reviewerUserId)))
    return <FactForm values={values} disagree field={field} />
  return (
    <div className="space-y-2">
      {values.map(value => (
        <div key={value.facts[0]?.id}>
          <p className="font-semibold break-words">{value.text}</p>
          {value.facts.map(fact => (
            <FactEvidence key={fact.id} fact={fact} brief />
          ))}
        </div>
      ))}
      {waiting}
    </div>
  )
}

const waiting = <p className="text-xs text-muted">{FACT_WAITING}</p>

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
