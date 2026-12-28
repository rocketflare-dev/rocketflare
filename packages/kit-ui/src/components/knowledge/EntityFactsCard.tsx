/**
 * The compact card a chat answer shows per knowledge-facts entity its tools touched —
 * `lookup_facts`, or `search_knowledge`'s facts block: the name and type, one line per fact with its
 * values (a mark only where one needs a person), and a link to the entity page. Built from the turn's
 * `CUSTOM kit.entity` events while streaming, and from the persisted `toolCalls` by the same pure
 * mapper (`entityCardsFromToolCalls`) afterwards. Markdown-free. An inset, not a panel: it sits
 * inside the answer's bubble (and above Search results), and a panel there would be a nested card.
 */
import { CheckCircleIcon, CubeIcon } from '@heroicons/react/24/outline'
import type { ChatEntityCard } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { Link } from 'react-router'
import { FactStateBadge, factLabel, factValueLabel, isOpenFact } from './FactParts'

type CardFact = ChatEntityCard['facts'][number]

export function EntityFactsCard({ card }: { card: ChatEntityCard }) {
  const keys = new Map<string, CardFact[]>()
  for (const f of card.facts) keys.set(f.key, [...(keys.get(f.key) ?? []), f])
  return (
    <article className="surface-inset p-3" data-entity={card.entity.id}>
      <div className="flex flex-wrap items-center gap-2">
        <CubeIcon className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
        <Link to={card.href} className="link link-primary font-medium truncate">
          {card.entity.name}
        </Link>
        <span className="text-xs text-muted">{card.entity.typeLabel ?? card.entity.type}</span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {[...keys.values()].map(facts => (
          <FactLine key={facts[0]?.key} facts={facts} />
        ))}
      </dl>
      {card.moreFacts > 0 && (
        <Link to={card.href} className="text-xs link mt-1.5 inline-block">
          {card.moreFacts} more on its page
        </Link>
      )}
    </article>
  )
}

function FactLine({ facts }: { facts: CardFact[] }) {
  const [first] = facts
  if (!first) return null
  const open = facts.find(f => isOpenFact(f.state))
  return (
    <>
      <dt className="text-secondary">{factLabel({ key: first.key, value: first.value })}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {facts.map((f, i) => (
          <span
            key={f.factId}
            className={`break-words ${i === 0 || isOpenFact(f.state) ? 'font-medium' : 'text-muted'}`}
          >
            {factValueLabel({ ...f, value: f.value })}
            {f.confirmed && (
              <>
                <CheckCircleIcon className="ml-1 inline w-4 h-4 text-success" aria-hidden="true" />
                <span className="sr-only"> confirmed</span>
              </>
            )}
          </span>
        ))}
        {open && <FactStateBadge state={open.state} />}
      </dd>
    </>
  )
}
