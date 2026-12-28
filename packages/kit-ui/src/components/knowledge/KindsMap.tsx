/**
 * What we know about, by kind: a box per kind of thing with how many there are, joined by what
 * names what ("manager 75"). Choosing a box chooses the table under it, so the boxes are its tabs.
 * It is the same size for ten things or ten thousand, which a picture of the things is not.
 *
 * Where there is no room for lines, and to a screen reader, the joins are a list of sentences.
 */
import type { KnowledgeMap } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { Fragment, useMemo } from 'react'
import { factKeyLabel } from './FactParts'
import { type Kind, type KindPair, layoutKinds } from './kinds-layout'

/** The space between two boxes, as a part of a box's width: the grid's second track. */
const GAP = 0.9
const BOX = 72
const LANE = 26

const nameOf = (key: string) => factKeyLabel(key).toLowerCase()

export function KindsMap({
  map,
  selected,
  onSelect,
}: {
  map: KnowledgeMap
  selected: string
  onSelect: (type: string) => void
}) {
  const { drawn, rest, beside, under } = useMemo(() => layoutKinds(map), [map])
  const units = drawn.length + (drawn.length - 1) * GAP
  const pct = (at: number) => (at / units) * 100
  const left = (i: number) => pct(i * (1 + GAP))
  const labels = new Map(map.types.map(t => [t.type, t.label]))
  const box = (kind: Kind) => (
    <KindBox key={kind.type} kind={kind} on={kind.type === selected} onSelect={onSelect} />
  )

  return (
    <div className="@container p-5">
      <div role="tablist" aria-label="Kind">
        <div
          className="relative mx-auto grid grid-cols-2 gap-3 @4xl:grid-flow-col @4xl:grid-cols-none @4xl:gap-0 @4xl:[grid-auto-columns:minmax(0,1fr)_minmax(0,0.9fr)]"
          style={{ maxWidth: `${units * 12}rem` }}
        >
          {drawn.map((kind, i) => (
            <Fragment key={kind.type}>
              {i > 0 && <Beside pair={beside.find(p => p.right === i)} />}
              {box(kind)}
            </Fragment>
          ))}
          <div className="pointer-events-none absolute inset-0 @max-4xl:hidden" aria-hidden="true">
            {under.map((pair, lane) => {
              // Each lane leaves its boxes a little further in, so two never share an upright.
              const from = left(pair.left) + pct(0.5 + lane * 0.07)
              const to = left(pair.right) + pct(0.5 - lane * 0.07)
              return (
                <div
                  key={`${pair.left}-${pair.right}`}
                  className="absolute flex items-end justify-center rounded-b-md border-2 border-t-0 border-[color:var(--border-strong)]"
                  style={{
                    left: `${from}%`,
                    width: `${to - from}%`,
                    top: BOX,
                    height: (lane + 1) * LANE - 6,
                  }}
                >
                  <span className="-mb-2.5 flex gap-4 truncate bg-[var(--surface-panel)] px-2 text-xs text-secondary">
                    {pair.names.map(n => (
                      <span key={`${n.key} ${n.forward}`}>{words(n.key, n.count, n.forward)}</span>
                    ))}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
        <div className="@max-4xl:hidden" style={{ height: under.length * LANE }} />
        {rest.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-3 @2xl:grid-cols-4 @4xl:grid-cols-6">
            {rest.map(box)}
          </div>
        )}
      </div>
      {map.links.length > 0 && (
        <ul
          aria-label="How they are joined"
          className="mt-4 space-y-1 text-sm text-secondary @4xl:sr-only"
        >
          {map.links.map(l => (
            <li key={`${l.from} ${l.key} ${l.to}`}>
              {labels.get(l.from)} names {labels.get(l.to)} as {nameOf(l.key)}{' '}
              <span className="tabular-nums">{l.count.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const words = (key: string, count: number, forward: boolean) =>
  forward
    ? `${nameOf(key)} ${count.toLocaleString()} →`
    : `← ${nameOf(key)} ${count.toLocaleString()}`

/** Two neighbours: a line across, the commonest names above it and how many more below. */
function Beside({ pair }: { pair: KindPair | undefined }) {
  const [first, ...others] = pair?.names ?? []
  const second = others.length === 1 ? others[0] : undefined
  if (!first) return <div className="@max-4xl:hidden" aria-hidden="true" />
  return (
    <div className="relative text-center text-xs text-secondary @max-4xl:hidden" aria-hidden="true">
      <span className="absolute inset-x-1 bottom-1/2 mb-1 truncate">
        {words(first.key, first.count, first.forward)}
      </span>
      <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-[var(--border-strong)]" />
      {others.length > 0 && (
        <span className="absolute inset-x-1 top-1/2 mt-1 truncate">
          {second ? words(second.key, second.count, second.forward) : `and ${others.length} more`}
        </span>
      )}
    </div>
  )
}

function KindBox({
  kind,
  on,
  onSelect,
}: {
  kind: Kind
  on: boolean
  onSelect: (type: string) => void
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={() => onSelect(kind.type)}
      style={{ height: BOX }}
      className={`relative flex min-w-0 cursor-pointer flex-col justify-center rounded-lg border px-4 text-left ${
        on
          ? 'border-primary bg-[var(--tone-primary-surface)]'
          : 'border-[color:var(--border-strong)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
      }`}
    >
      <span className="max-w-full truncate text-sm" title={kind.label}>
        {kind.label}
      </span>{' '}
      <span className="text-xl font-semibold tabular-nums">{kind.total.toLocaleString()}</span>
    </button>
  )
}
