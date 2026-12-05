/**
 * The pure half of agent replay: the order drift of the keys a run asked, the verdict a replay
 * reaches, an effect's key, and the JSON diff a replay reports its output with. Replay itself,
 * over the triage example agent's recorded run, is the app's `tests/api/agent-replay.test.ts`.
 * No database.
 */
import { describe, expect, it } from 'vitest'
import { diffJson, orderDriftOf, verdictOf } from '../../src/runtime/internal/replay'
import { effectKey } from '../../src/runtime/keys'

describe('diffJson', () => {
  it('order drift: the keys both sides asked, in a different order', () => {
    expect(orderDriftOf(['once:a', 'decide:b', 'once:c'], ['once:a', 'decide:b', 'once:c'])).toBe(
      undefined
    )
    // A key only one side has is a miss or an unused decision, not a move.
    expect(orderDriftOf(['once:a', 'once:gone', 'once:c'], ['once:a', 'once:c', 'once:new'])).toBe(
      undefined
    )
    expect(
      orderDriftOf(['once:a', 'decide:b', 'once:c'], ['decide:b', 'once:a', 'once:c'])
    ).toEqual({
      recorded: ['once:a', 'decide:b', 'once:c'],
      replayed: ['decide:b', 'once:a', 'once:c'],
    })
    // A moved key makes an otherwise identical replay differ.
    expect(
      verdictOf('succeeded', 'succeeded', [], [], 0, {
        turns: [],
        orderDrift: { recorded: ['once:a', 'once:b'], replayed: ['once:b', 'once:a'] },
      })
    ).toBe('differs')
  })

  it('effectKey: the label alone, or label#hash over the inputs in a fixed key order', async () => {
    expect(await effectKey('search')).toBe('search')
    const one = await effectKey('search', { q: 'alpha', limit: 3 })
    expect(one).toMatch(/^search#[0-9a-f]{12}$/)
    expect(await effectKey('search', { limit: 3, q: 'alpha' })).toBe(one)
    expect(await effectKey('search', { q: 'beta', limit: 3 })).not.toBe(one)
  })

  it('reports paths, compares dates as JSON and caps the list', () => {
    expect(diffJson({ a: 1, b: [1, 2] }, { a: 1, b: [1, 3, 4] })).toEqual([
      { path: '$.b[1]', recorded: 2, replayed: 3 },
      { path: '$.b[2]', recorded: undefined, replayed: 4 },
    ])
    const at = new Date('2026-01-01T00:00:00Z')
    expect(diffJson({ at }, { at: at.toISOString() })).toEqual([])
    expect(diffJson({ x: null }, {})).toEqual([
      { path: '$.x', recorded: null, replayed: undefined },
    ])
    const many = Array.from({ length: 80 }, (_, i) => i)
    expect(diffJson(many, [], 50)).toHaveLength(50)
  })
})
