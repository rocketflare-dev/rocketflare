/**
 * One thing with everything it is joined to: itself in the middle, what it names on the left, what
 * names it on the right, grouped by the word that joins them ("Manager of", 18). Each opens its own
 * page, which shows the same, so what we know is walked one step at a time; `trailOf` is the way
 * back. Without room it is one column of groups: the page's title and its
 * facts already say what the thing is.
 */
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import {
  type ConnectionGroup,
  type EntityCard,
  type EntityConnections as EntityConnectionsData,
  entityPath,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { Link } from 'react-router'
import { SectionPanel, ShowMore } from '../shared'
import { factKeyLabel, factLabel, factValueLabel } from './FactParts'
import { factRow, type KeyGroup } from './fact-rows'

export interface TrailStep {
  label: string
  to: string
}

const MAX_TRAIL = 4
const MAX_FACTS = 5

/** The things the reader came through, from the router's `location.state`. */
export function trailOf(state: unknown): TrailStep[] {
  const trail = (state as { trail?: unknown } | null)?.trail
  return Array.isArray(trail)
    ? trail.filter((s): s is TrailStep => typeof s?.label === 'string' && typeof s?.to === 'string')
    : []
}

export function EntityConnections({
  entity,
  facts,
  connections,
  trail = [],
}: {
  entity: EntityCard['entity']
  facts: readonly KeyGroup[]
  connections: EntityConnectionsData
  trail?: readonly TrailStep[]
}) {
  const names = connections.groups.filter(g => g.direction === 'out')
  const namedBy = connections.groups.filter(g => g.direction === 'in')
  if (connections.groups.length === 0) return null
  const here = { label: entity.name, to: entityPath(entity.type, entity.id) }
  const onward = [...trail.filter(s => s.to !== here.to), here].slice(-MAX_TRAIL)
  const named = new Set(names.map(g => g.key))
  const rows = facts
    .filter(g => g.current.length > 0 && !named.has(g.key))
    .slice(0, MAX_FACTS)
    .map(factRow)
  const columns =
    names.length > 0 && namedBy.length > 0
      ? '@4xl:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]'
      : names.length > 0
        ? '@4xl:grid-cols-[minmax(0,32rem)_17rem]'
        : '@4xl:grid-cols-[17rem_minmax(0,32rem)]'

  return (
    <SectionPanel className="mb-6">
      <section aria-label={`Connections of ${entity.name}`} className="@container">
        <div className={`grid items-start gap-4 @4xl:gap-x-16 ${columns}`}>
          <Side side="left" groups={names} trail={onward} />
          <div className="relative rounded-lg border-2 border-primary p-4 @max-4xl:hidden">
            {names.length > 0 && <Stub className="right-full" />}
            {namedBy.length > 0 && <Stub className="left-full" />}
            <p className="text-xs text-muted">{entity.typeLabel}</p>
            <p className="text-lg font-semibold break-words">{entity.name}</p>
            {rows.length > 0 && (
              <dl className="mt-3 space-y-2">
                {rows.map(row => (
                  <div key={row.key}>
                    <dt className="text-xs text-muted">{row.label}</dt>
                    <dd className="flex items-center gap-1.5 text-sm font-medium">
                      <span className="line-clamp-2">{row.values[0]?.text}</span>
                      {row.doubt && <NeedsLook />}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <Side side="right" groups={namedBy} trail={onward} />
        </div>
      </section>
    </SectionPanel>
  )
}

const WIRE = 'absolute bg-[var(--border-strong)] @max-4xl:hidden'

/** Half the way from the middle to a side, level with the first group's heading. */
function Stub({ className }: { className: string }) {
  return <span aria-hidden="true" className={`${WIRE} top-[23px] h-0.5 w-[34px] ${className}`} />
}

function Side({
  side,
  groups,
  trail,
}: {
  side: 'left' | 'right'
  groups: readonly ConnectionGroup[]
  trail: readonly TrailStep[]
}) {
  if (groups.length === 0) return null
  const edge = side === 'left' ? 'left-full' : 'right-full'
  // The upright all of a side's groups hang from: each draws its own part, whatever its height.
  const spine = side === 'left' ? 'left-[calc(100%+2rem)]' : 'right-[calc(100%+2rem)]'
  return (
    <div className="grid min-w-0 gap-4">
      {groups.map((group, i) => (
        <div
          key={`${group.key} ${group.type}`}
          className="relative min-w-0 rounded-lg border border-[color:var(--border-default)] px-4 py-3"
        >
          <span aria-hidden="true" className={`${WIRE} top-6 h-0.5 w-[34px] ${edge}`} />
          {i > 0 && <span aria-hidden="true" className={`${WIRE} top-0 h-6.5 w-0.5 ${spine}`} />}
          {i < groups.length - 1 && (
            <span aria-hidden="true" className={`${WIRE} top-6 -bottom-4 w-0.5 ${spine}`} />
          )}
          <Group group={group} trail={trail} />
        </div>
      ))}
    </div>
  )
}

function Group({ group, trail }: { group: ConnectionGroup; trail: readonly TrailStep[] }) {
  const word = factKeyLabel(group.key)
  const title = group.direction === 'out' ? word : `${word} of`
  const sample = group.items.find(i => i.fact)?.fact
  return (
    <>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-xs text-muted">
        <h3 className="text-sm">
          <span className="font-semibold text-base-content">{title}</span>{' '}
          <span>
            {group.typeLabel}
            {group.total > 1 && ` · ${group.total.toLocaleString()}`}
          </span>
        </h3>
        {sample && <span className="shrink-0">{factLabel(sample)}</span>}
      </div>
      <ShowMore items={group.items} initial={6} noun={group.typeLabel}>
        {shown => (
          <ul aria-label={title} className="divide-y divide-[color:var(--border-subtle)]">
            {shown.map(({ entity, fact, needsLook }) => (
              <li key={`${entity.kind} ${entity.id}`}>
                <Link
                  to={entityPath(entity.type, entity.id)}
                  state={{ trail }}
                  className="group flex min-h-8 items-center gap-3 text-sm pointer-coarse:min-h-11"
                >
                  <span className="min-w-0 flex-1 font-medium break-words group-hover:underline">
                    {entity.name}
                  </span>
                  {needsLook && <NeedsLook />}
                  {fact && (
                    <span className="max-w-1/2 shrink-0 truncate text-secondary tabular-nums">
                      {factValueLabel(fact)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </ShowMore>
      {group.total > group.items.length && (
        <p className="pt-2 text-xs text-muted">
          The first {group.items.length} of {group.total.toLocaleString()}
        </p>
      )}
    </>
  )
}

function NeedsLook() {
  return (
    <>
      <ExclamationTriangleIcon className="size-4 shrink-0 text-warning" aria-hidden="true" />
      <span className="sr-only">Needs a look</span>
    </>
  )
}
