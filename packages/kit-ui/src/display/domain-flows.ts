/**
 * The layout of the data-flow diagram on Settings → Domains, as a pure function so it is tested
 * without a browser.
 *
 * An edge is `dependsOn`: "from reads from to". Units are put in layers by the longest chain of
 * edges below them, then flipped so readers come first (left, or top on a narrow screen) and what
 * they read from comes after. Inside a layer, units follow the average position of their readers
 * in the layers before (one pass, which keeps most arrows from crossing at this size). Units with
 * no edge either way are listed apart, and there is nothing to draw when there are no edges.
 */
import type { DomainUnit } from '@rocketflare/kit-contracts/org/domain-grants'

export interface FlowEdge {
  /** The unit that reads. */
  from: string
  /** The unit it reads from. */
  to: string
}

export interface FlowLayout {
  /** Readers first; every edge points from an earlier layer to a later one. */
  layers: string[][]
  /** Units with no flow in or out, in the order the API listed them. */
  isolated: string[]
  edges: FlowEdge[]
}

export function layoutFlows(units: readonly DomainUnit[]): FlowLayout {
  const ids = new Set(units.map(u => u.id))
  const edges = units.flatMap(u =>
    [...new Set(u.dependsOn)]
      .filter(to => to !== u.id && ids.has(to))
      .map(to => ({ from: u.id, to }))
  )
  const linked = new Set(edges.flatMap(e => [e.from, e.to]))
  const isolated = units.filter(u => !linked.has(u.id)).map(u => u.id)
  if (edges.length === 0) return { layers: [], isolated, edges }

  const out = new Map<string, string[]>()
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to])
  // Height: the longest chain of reads below a unit (0 = reads from nothing). The boundary check
  // refuses a cycle; `trail` only keeps a bad payload from recursing forever.
  const height = new Map<string, number>()
  const heightOf = (id: string, trail: Set<string> = new Set()): number => {
    const known = height.get(id)
    if (known !== undefined) return known
    if (trail.has(id)) return 0
    trail.add(id)
    const h = Math.max(-1, ...(out.get(id) ?? []).map(to => heightOf(to, trail))) + 1
    trail.delete(id)
    height.set(id, h)
    return h
  }
  const order = units.map(u => u.id).filter(id => linked.has(id))
  const top = Math.max(...order.map(id => heightOf(id)))
  const layers: string[][] = Array.from({ length: top + 1 }, () => [])
  for (const id of order) layers[top - heightOf(id)]?.push(id)

  const position = new Map<string, number>()
  layers.forEach((layer, i) => {
    if (i > 0) {
      const weight = (id: string) => {
        const readers = edges.filter(e => e.to === id && position.has(e.from))
        if (readers.length === 0) return layer.length
        return readers.reduce((sum, e) => sum + (position.get(e.from) ?? 0), 0) / readers.length
      }
      const weights = new Map(layer.map(id => [id, weight(id)]))
      layer.sort((a, b) => (weights.get(a) ?? 0) - (weights.get(b) ?? 0))
    }
    layer.forEach((id, at) => {
      position.set(id, at)
    })
  })
  return { layers, isolated, edges }
}

/** The edges touching `id`, for highlighting it. */
export function flowsOf(edges: readonly FlowEdge[], id: string | null): Set<FlowEdge> {
  return new Set(id ? edges.filter(e => e.from === id || e.to === id) : [])
}

/** A chip's box, relative to the diagram. */
export interface FlowBox {
  left: number
  top: number
  right: number
  bottom: number
}

/** Room left before the target's edge for the arrowhead. */
const HEAD = 3

/**
 * The SVG path of one arrow from the reader's chip `a` to the chip it reads from, `b`: a curve
 * from side to side when the layers are columns, from bottom to top when they are rows (a narrow
 * screen), so the arrow follows the layout the browser chose.
 */
export function flowPath(a: FlowBox, b: FlowBox): string {
  const round = (n: number) => Math.round(n * 10) / 10
  if (b.left >= a.right) {
    const [x1, y1, x2, y2] = [
      a.right,
      (a.top + a.bottom) / 2,
      b.left - HEAD,
      (b.top + b.bottom) / 2,
    ]
    const c = (x2 - x1) / 2
    return `M${round(x1)},${round(y1)} C${round(x1 + c)},${round(y1)} ${round(x2 - c)},${round(y2)} ${round(x2)},${round(y2)}`
  }
  const [x1, y1, x2, y2] = [(a.left + a.right) / 2, a.bottom, (b.left + b.right) / 2, b.top - HEAD]
  const c = (y2 - y1) / 2
  return `M${round(x1)},${round(y1)} C${round(x1)},${round(y1 + c)} ${round(x2)},${round(y2 - c)} ${round(x2)},${round(y2)}`
}
