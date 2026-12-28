/**
 * Where the kinds go in the overview (`KindsMap`), pure so the layout is tested without a page.
 * Kinds that name each other a lot sit side by side; a pair that does not is joined underneath, a
 * lane each. Only the most joined kinds are drawn: past that a picture is lines, not an answer.
 */
import type { KnowledgeMap } from '@rocketflare/kit-contracts/ai/knowledge-facts'

export const MAX_DRAWN_KINDS = 5

export type Kind = KnowledgeMap['types'][number]

export interface KindName {
  key: string
  count: number
  /** The left one's key names the right one. */
  forward: boolean
}

/** Everything that joins two kinds, `left` and `right` being places in `drawn`. */
export interface KindPair {
  left: number
  right: number
  names: KindName[]
}

export interface KindsLayout {
  drawn: Kind[]
  /** Kinds with no place in the picture. */
  rest: Kind[]
  /** Neighbours, joined straight across. */
  beside: KindPair[]
  /** The others, shortest reach first, one lane each. */
  under: KindPair[]
}

function* orders<T>(items: readonly T[]): Generator<T[]> {
  if (items.length < 2) {
    yield [...items]
    return
  }
  for (const [i, first] of items.entries()) {
    for (const rest of orders(items.filter((_, j) => j !== i))) yield [first, ...rest]
  }
}

export function layoutKinds({ types, links }: KnowledgeMap): KindsLayout {
  const between = links.filter(l => l.from !== l.to)
  const joined = (type: string) =>
    between.reduce((n, l) => n + (l.from === type || l.to === type ? l.count : 0), 0)
  const chosen = new Set(
    [...types]
      .sort((a, b) => joined(b.type) - joined(a.type) || b.total - a.total)
      .slice(0, MAX_DRAWN_KINDS)
      .map(t => t.type)
  )
  const inPicture = types.filter(t => chosen.has(t.type))
  let drawn = inPicture
  let least = Number.POSITIVE_INFINITY
  for (const order of orders(inPicture)) {
    const at = new Map(order.map((t, i) => [t.type, i]))
    const reach = between.reduce((sum, l) => {
      const from = at.get(l.from)
      const to = at.get(l.to)
      return from === undefined || to === undefined
        ? sum
        : sum + (Math.abs(from - to) - 1) * l.count
    }, 0)
    if (reach < least) {
      least = reach
      drawn = order
    }
  }

  const at = new Map(drawn.map((t, i) => [t.type, i]))
  const pairs = new Map<string, KindPair>()
  for (const { from, to, key, count } of between) {
    const a = at.get(from)
    const b = at.get(to)
    if (a === undefined || b === undefined) continue
    const left = Math.min(a, b)
    const right = Math.max(a, b)
    const pair = pairs.get(`${left}-${right}`) ?? { left, right, names: [] }
    pair.names.push({ key, count, forward: a < b })
    pairs.set(`${left}-${right}`, pair)
  }
  const all = [...pairs.values()]
  return {
    drawn,
    rest: types.filter(t => !chosen.has(t.type)),
    beside: all.filter(p => p.right - p.left === 1),
    under: all
      .filter(p => p.right - p.left > 1)
      .sort((a, b) => a.right - a.left - (b.right - b.left) || a.left - b.left),
  }
}
