/**
 * One record a search named, with what its documents say about it: a value a line. Where they
 * disagree every side stands, each with its words, its document and its day: this never picks one.
 */
import { documentPath } from '@rocketflare/kit-contracts/ai/embeddings'
import { entityPath, type FactHitGroup } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { Link } from 'react-router'
import { factLabel, factValueLabel } from '../knowledge/FactParts'
import { SectionPanel } from '../shared'
import { dayLabel } from './search-parts'

type Fact = FactHitGroup['facts'][number]

export function RecordFacts({
  group,
  max = Number.POSITIVE_INFINITY,
}: {
  group: FactHitGroup
  /** Show this many kinds of fact; the rest are on its page. */
  max?: number
}) {
  const { entity } = group
  const href = entityPath(entity.type, entity.id)
  const keys = new Map<string, Fact[]>()
  for (const fact of group.facts) keys.set(fact.key, [...(keys.get(fact.key) ?? []), fact])
  const shown = [...keys.values()].slice(0, max)
  const more = keys.size - shown.length
  return (
    <SectionPanel
      flush
      className="pb-3"
      title={
        <>
          {entity.name}{' '}
          {entity.typeLabel && (
            <span className="ml-0.5 text-xs font-normal text-muted">{entity.typeLabel}</span>
          )}
        </>
      }
      actions={<PanelLink to={href}>Open</PanelLink>}
    >
      <dl className="space-y-2 px-5 text-sm">
        {shown.map(facts => (
          <FactRow key={facts[0]?.key} facts={facts} />
        ))}
      </dl>
      {more > 0 && (
        <p className="px-5 pt-2 text-xs">
          <Link to={href} className="touch-target link">
            {more} more on its page
          </Link>
        </p>
      )}
    </SectionPanel>
  )
}

function FactRow({ facts }: { facts: Fact[] }) {
  const [first] = facts
  if (!first) return null
  const label = factLabel({ key: first.key, value: first.value })
  if (!facts.some(f => f.state === 'conflicting')) {
    // Several documents saying one thing say it once.
    const values = [...new Map(facts.map(f => [f.valueText, f])).values()]
    return (
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-secondary">{label}</dt>
        <dd className="min-w-0 break-words text-right font-medium">
          {values.map((fact, i) => (
            <span key={fact.factId}>
              {i > 0 && ', '}
              <Value fact={fact} />
            </span>
          ))}
        </dd>
      </div>
    )
  }
  return (
    <div>
      <dt className="flex flex-wrap items-center justify-between gap-2 text-secondary">
        {label}
        <span className="status-badge" data-status="awaiting-review">
          Documents disagree
        </span>
      </dt>
      {sides(facts).map(({ fact, others }) => (
        <dd key={fact.factId} className="mt-1.5">
          <div className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 break-words font-medium">
              <Value fact={fact} />
            </span>
            <span className="shrink-0 text-xs text-muted">{dayLabel(fact.observedAt)}</span>
          </div>
          <p className="break-words text-xs text-secondary">
            “{fact.quote}”{' '}
            <Link
              to={documentPath(fact.documentId, { q: fact.quote })}
              className="text-muted hover:underline"
            >
              {fact.documentTitle}
            </Link>
            {others > 0 && (
              <span className="text-muted">
                {' '}
                and {others} more {others === 1 ? 'document' : 'documents'}
              </span>
            )}
          </p>
        </dd>
      ))}
    </div>
  )
}

/** One side a value, by the newest document that says it, and how many others do. */
function sides(facts: readonly Fact[]): { fact: Fact; others: number }[] {
  const values = new Map<string, Fact[]>()
  for (const fact of facts)
    values.set(fact.valueText, [...(values.get(fact.valueText) ?? []), fact])
  return [...values.values()].flatMap(said => {
    const [newest] = [...said].sort((a, b) => b.observedAt.getTime() - a.observedAt.getTime())
    const documents = new Set(said.map(f => f.documentId)).size
    return newest ? [{ fact: newest, others: documents - 1 }] : []
  })
}

function Value({ fact }: { fact: Fact }) {
  if (!fact.names) return <>{factValueLabel({ ...fact, value: fact.value })}</>
  return (
    <Link to={entityPath(fact.names.type, fact.names.id)} className="hover:underline">
      {fact.names.name}
    </Link>
  )
}

/** The one link at the head of a panel. */
export function PanelLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="touch-target link link-primary link-hover text-sm font-medium">
      {children}
    </Link>
  )
}
