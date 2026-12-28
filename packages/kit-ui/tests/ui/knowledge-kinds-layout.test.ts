import { layoutKinds, MAX_DRAWN_KINDS } from '@rocketflare/kit-ui/components/knowledge/kinds-layout'
import { describe, expect, it } from 'vitest'

const kinds = (...types: string[]) => types.map(type => ({ type, label: type, total: 1 }))
const link = (from: string, to: string, count = 1, key = 'k') => ({ from, to, key, count })
const names = (list: { type: string }[]) => list.map(k => k.type)

describe('the kinds overview', () => {
  it('puts the most joined kinds side by side, and joins the others underneath', () => {
    const { drawn, beside, under } = layoutKinds({
      types: kinds('person', 'site', 'contract', 'supplier'),
      links: [
        link('site', 'person', 75),
        link('contract', 'site', 47),
        link('contract', 'supplier', 47),
        link('supplier', 'person', 16),
      ],
    })
    expect(names(drawn)).toEqual(['person', 'site', 'contract', 'supplier'])
    expect(beside).toHaveLength(3)
    expect(under.map(p => [p.left, p.right])).toEqual([[0, 3]])
  })

  it('keeps every name between two kinds on one line, each with its direction', () => {
    const { beside } = layoutKinds({
      types: kinds('a', 'b'),
      links: [link('a', 'b', 3, 'contact'), link('b', 'a', 2, 'employer')],
    })
    expect(beside).toEqual([
      {
        left: 0,
        right: 1,
        names: [
          { key: 'contact', count: 3, forward: true },
          { key: 'employer', count: 2, forward: false },
        ],
      },
    ])
  })

  it('draws only the most joined, and loses none of the rest', () => {
    const all = Array.from({ length: 9 }, (_, i) => `t${i}`)
    const { drawn, rest, beside, under } = layoutKinds({
      types: kinds(...all),
      links: [link('t8', 't7', 5), link('t0', 't0', 9), link('t8', 't1')],
    })
    expect(drawn).toHaveLength(MAX_DRAWN_KINDS)
    expect(names(drawn)).toEqual(expect.arrayContaining(['t1', 't7', 't8']))
    expect(names([...drawn, ...rest]).sort()).toEqual(all)
    // A kind that names its own is not a line between two.
    expect([...beside, ...under]).toHaveLength(2)
  })

  it('holds with one kind, and with none', () => {
    expect(names(layoutKinds({ types: kinds('a'), links: [] }).drawn)).toEqual(['a'])
    expect(layoutKinds({ types: [], links: [] }).drawn).toEqual([])
  })
})
