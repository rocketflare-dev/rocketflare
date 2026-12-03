/**
 * The data-flow diagram on Settings → Domains: the layout function (readers first, every arrow
 * pointing to a later layer, units with no flow apart, nothing to draw without an edge), the
 * arrow geometry for both orientations, and the rendering — one labelled chip per unit, domains
 * and plugins told apart, an off unit marked, tracing a chip highlighting its flows, selecting it opening its unit.
 */
import type { DomainUnit } from '@rocketflare/kit-contracts/org/domain-grants'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { flowPath, layoutFlows } from '@rocketflare/kit-ui/display/domain-flows'
import { DomainFlows } from '@/ui/pages/settings/DomainFlows'

const unit = (id: string, kind: 'domain' | 'plugin', dependsOn: string[] = []): DomainUnit => ({
  id,
  kind,
  dependsOn,
})

describe('layoutFlows', () => {
  it('puts readers first and what they read from after, one layer per step', () => {
    const layout = layoutFlows([
      unit('crm', 'plugin'),
      unit('hr', 'domain'),
      unit('sales', 'domain', ['hr', 'crm']),
      unit('payroll', 'domain', ['hr']),
      unit('reports', 'domain', ['sales']),
    ])
    expect(layout.layers).toEqual([['reports'], ['sales', 'payroll'], ['crm', 'hr']])
    expect(layout.isolated).toEqual([])
    const layerOf = (id: string) => layout.layers.findIndex(l => l.includes(id))
    for (const e of layout.edges) expect(layerOf(e.from)).toBeLessThan(layerOf(e.to))
  })

  it('orders a layer by where its readers sit, so arrows do not cross', () => {
    const layout = layoutFlows([
      unit('a', 'domain', ['y']),
      unit('b', 'domain', ['x']),
      unit('x', 'plugin'),
      unit('y', 'plugin'),
    ])
    expect(layout.layers).toEqual([
      ['a', 'b'],
      ['y', 'x'],
    ])
  })

  it('lists units with no flow apart, and has nothing to draw without an edge', () => {
    expect(layoutFlows([unit('hr', 'domain'), unit('analytics', 'plugin')])).toEqual({
      layers: [],
      isolated: ['hr', 'analytics'],
      edges: [],
    })
    const some = layoutFlows([
      unit('hr', 'domain'),
      unit('sales', 'domain', ['hr']),
      unit('analytics', 'plugin'),
    ])
    expect(some.isolated).toEqual(['analytics'])
  })

  it('ignores an edge to an unknown unit or to itself, and survives a cycle', () => {
    expect(layoutFlows([unit('a', 'domain', ['a', 'ghost'])]).edges).toEqual([])
    const cyclic = layoutFlows([unit('a', 'domain', ['b']), unit('b', 'domain', ['a'])])
    expect(cyclic.layers.flat().sort()).toEqual(['a', 'b'])
  })
})

describe('flowPath', () => {
  const box = (left: number, top: number) => ({ left, top, right: left + 80, bottom: top + 20 })

  it('runs side to side between columns, and top to bottom between rows', () => {
    expect(flowPath(box(0, 0), box(200, 40))).toMatch(/^M80,10 C/)
    expect(flowPath(box(0, 0), box(200, 40))).toMatch(/ 197,50$/)
    expect(flowPath(box(0, 0), box(0, 100))).toMatch(/^M40,20 C40,/)
    expect(flowPath(box(0, 0), box(0, 100))).toMatch(/ 40,97$/)
  })
})

describe('DomainFlows', () => {
  const UNITS = [
    unit('example-hr', 'domain'),
    unit('example-sales', 'domain', ['example-hr', 'analytics']),
    unit('analytics', 'plugin'),
    unit('notes', 'plugin'),
  ]

  it('draws nothing when no unit reads from another', () => {
    const { container } = render(
      <DomainFlows
        units={[unit('hr', 'domain')]}
        offUnits={new Set()}
        active={null}
        onActive={() => {}}
        onSelect={() => {}}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows one labelled chip per unit, domains and plugins told apart, an off unit marked', () => {
    render(
      <DomainFlows
        units={UNITS}
        offUnits={new Set(['analytics'])}
        active={null}
        onActive={() => {}}
        onSelect={() => {}}
      />
    )
    const sales = screen.getByRole('button', {
      name: 'example-sales, app domain; reads from example-hr, analytics',
    })
    expect(sales).toHaveAttribute('data-unit-kind', 'domain')
    const analytics = screen.getByRole('button', {
      name: 'analytics, plugin, off; read by example-sales',
    })
    expect(analytics).toHaveAttribute('data-unit-kind', 'plugin')
    expect(analytics).toHaveAttribute('data-off', 'true')
    expect(screen.getByRole('button', { name: 'notes, plugin' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Units with no data flows' })).toHaveTextContent(
      'notes'
    )
    // The arrows are decoration; the chips' labels and the panels' sentences carry the flows.
    expect(document.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('traces a unit on hover and focus, and opens it when selected', () => {
    const onActive = vi.fn()
    const onSelect = vi.fn()
    render(
      <DomainFlows
        units={UNITS}
        offUnits={new Set()}
        active={null}
        onActive={onActive}
        onSelect={onSelect}
      />
    )
    const hr = screen.getByRole('button', { name: /^example-hr,/ })
    fireEvent.mouseEnter(hr)
    expect(onActive).toHaveBeenLastCalledWith('example-hr')
    fireEvent.mouseLeave(hr)
    expect(onActive).toHaveBeenLastCalledWith(null)
    fireEvent.focus(hr)
    expect(onActive).toHaveBeenLastCalledWith('example-hr')
    fireEvent.click(hr)
    expect(onSelect).toHaveBeenCalledWith('example-hr')
  })
})
