/**
 * The data-flow diagram on the Settings → Domains overview: one chip per unit, an arrow for each
 * `dependsOn` edge ("reads from"), readers first. Domains are filled chips and plugins outlined;
 * a unit that is off for the organisation is dimmed and struck through.
 *
 * The layers are plain flex boxes (columns when the panel is wide, rows when it is narrow) and the
 * arrows an SVG overlay drawn from the chips' measured boxes, so the browser does the layout and
 * the arrows follow it. Hovering or focusing a chip highlights its flows and the unit's entry in the
 * sub-nav; selecting it opens that unit's view. The arrows are decoration (`aria-hidden`): each
 * chip's label says its flows, and the sentences in each unit's view stay the text equivalent.
 *
 * Nothing is drawn when no unit reads from another; the unit views say it all.
 */
import type { DomainUnit } from '@rocketflare/kit-contracts/org/domain-grants'
import { SectionPanel } from '@rocketflare/kit-ui/components/shared'
import {
  type FlowEdge,
  flowPath,
  flowsOf,
  layoutFlows,
} from '@rocketflare/kit-ui/display/domain-flows'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

interface DrawnEdge {
  edge: FlowEdge
  d: string
}

export function DomainFlows({
  units,
  offUnits,
  active,
  onActive,
  onSelect,
}: {
  units: readonly DomainUnit[]
  /** Units turned off for this organisation. */
  offUnits: ReadonlySet<string>
  /** The unit being traced (hovered or focused here), or null. */
  active: string | null
  onActive: (id: string | null) => void
  /** The person picked a unit: open its view. */
  onSelect: (id: string) => void
}) {
  const layout = useMemo(() => layoutFlows(units), [units])
  const wrapRef = useRef<HTMLDivElement>(null)
  const chips = useRef(new Map<string, HTMLButtonElement>())
  const [drawn, setDrawn] = useState<DrawnEdge[]>([])
  const markerId = `flow-head-${useId().replace(/[^a-zA-Z0-9]/g, '')}`

  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || layout.edges.length === 0) return
    const measure = () => {
      const origin = wrap.getBoundingClientRect()
      const box = (id: string) => {
        const r = chips.current.get(id)?.getBoundingClientRect()
        if (!r) return null
        return {
          left: r.left - origin.left,
          top: r.top - origin.top,
          right: r.right - origin.left,
          bottom: r.bottom - origin.top,
        }
      }
      const next: DrawnEdge[] = []
      for (const edge of layout.edges) {
        const a = box(edge.from)
        const b = box(edge.to)
        if (a && b) next.push({ edge, d: flowPath(a, b) })
      }
      setDrawn(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [layout])

  if (layout.edges.length === 0) return null

  const traced = flowsOf(layout.edges, active)
  const kindOf = new Map(units.map(u => [u.id, u.kind]))
  const readsFrom = (id: string) => layout.edges.filter(e => e.from === id).map(e => e.to)
  const readBy = (id: string) => layout.edges.filter(e => e.to === id).map(e => e.from)

  const chip = (id: string) => {
    const off = offUnits.has(id)
    const domain = kindOf.get(id) === 'domain'
    const from = readsFrom(id)
    const by = readBy(id)
    const label = [
      `${id}, ${domain ? 'app domain' : 'plugin'}${off ? ', off' : ''}`,
      from.length > 0 && `reads from ${from.join(', ')}`,
      by.length > 0 && `read by ${by.join(', ')}`,
    ]
      .filter(Boolean)
      .join('; ')
    return (
      <li key={id}>
        <button
          type="button"
          ref={el => {
            if (el) chips.current.set(id, el)
            else chips.current.delete(id)
          }}
          aria-label={label}
          data-unit-kind={domain ? 'domain' : 'plugin'}
          data-off={off || undefined}
          data-active={active === id || undefined}
          onMouseEnter={() => onActive(id)}
          onMouseLeave={() => onActive(null)}
          onFocus={() => onActive(id)}
          onBlur={() => onActive(null)}
          onClick={() => onSelect(id)}
          className={`rounded-full border px-3 py-1 text-sm font-medium whitespace-nowrap transition-colors duration-150 ${
            domain ? 'tone-primary' : 'border-dashed border-[var(--border-strong)] text-primary'
          } ${off ? 'line-through opacity-60' : ''} ${
            active === id ? 'outline-2 outline-offset-2 outline-[var(--focus-ring)]' : ''
          }`}
        >
          {id}
        </button>
      </li>
    )
  }

  return (
    <SectionPanel
      title="Data flows"
      description="An arrow points from a unit to one it reads from. Hover or focus a unit to trace its flows; select it to open it."
    >
      <div ref={wrapRef} className="@container relative">
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        >
          <defs>
            {(['rest', 'traced'] as const).map(state => (
              <marker
                key={state}
                id={`${markerId}-${state}`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path
                  d="M0,0 L8,4 L0,8 z"
                  style={{
                    fill: state === 'traced' ? 'var(--text-primary)' : 'var(--border-strong)',
                  }}
                />
              </marker>
            ))}
          </defs>
          {drawn.map(({ edge, d }) => {
            const on = traced.has(edge)
            const dashed = offUnits.has(edge.from) || offUnits.has(edge.to)
            return (
              <path
                key={`${edge.from}>${edge.to}`}
                d={d}
                data-edge={`${edge.from}>${edge.to}`}
                fill="none"
                strokeWidth={on ? 2 : 1.5}
                strokeDasharray={dashed ? '4 3' : undefined}
                markerEnd={`url(#${markerId}-${on ? 'traced' : 'rest'})`}
                style={{
                  stroke: on ? 'var(--text-primary)' : 'var(--border-strong)',
                  opacity: active && !on ? 0.35 : 1,
                  transition: 'opacity var(--dur-fast), stroke var(--dur-fast)',
                }}
              />
            )
          })}
        </svg>
        <ol
          aria-label="Data flows between domains and plugins"
          className="relative flex flex-col gap-8 @xl:flex-row @xl:items-center @xl:gap-16"
        >
          {layout.layers.map(layer => (
            <li key={layer.join(' ')}>
              <ul className="flex flex-wrap gap-2 @xl:flex-col @xl:items-start">
                {layer.map(chip)}
              </ul>
            </li>
          ))}
        </ol>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--border-subtle)] pt-3 text-xs text-muted">
        {layout.isolated.length > 0 && (
          <span className="flex flex-wrap items-center gap-2">
            No flows:
            <ul aria-label="Units with no data flows" className="flex flex-wrap gap-2">
              {layout.isolated.map(chip)}
            </ul>
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="tone-primary h-3 w-5 rounded-full border" />
          App domain
        </span>
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-3 w-5 rounded-full border border-dashed border-[var(--border-strong)]"
          />
          Plugin
        </span>
        {offUnits.size > 0 && <span className="line-through">Off</span>}
      </div>
    </SectionPanel>
  )
}
