/**
 * The conformance marker (`@testkit/conformance`): a suite written once runs against each
 * implementation handed in, under the title the implementation gives, and every test in it carries
 * the contract it proves, so a failure names its contract.
 */
import { conformance, contractOf } from '@testkit/conformance'
import { describe, expect, it } from 'vitest'

interface Counter {
  readonly name: string
  next(n: number): number
}

const seen: string[] = []

const describeCounter = conformance(
  'probe:counter',
  (counter: Counter) => `counter: ${counter.name}`,
  counter => {
    it('counts up by one', ({ task }) => {
      seen.push(counter.name)
      expect(counter.next(1)).toBe(2)
      expect(contractOf(task)).toBe('probe:counter')
      expect(task.suite?.name).toBe(`counter: ${counter.name}`)
    })
  }
)

describeCounter({ name: 'plain', next: n => n + 1 })
describeCounter({ name: 'by string', next: n => Number(String(n + 1)) })

describe('the conformance marker', () => {
  it('names its contract on the suite it returns', () => {
    expect(describeCounter.contract).toBe('probe:counter')
  })

  it('ran the one suite over both implementations', () => {
    expect(seen).toEqual(['plain', 'by string'])
  })

  it('leaves a test outside any conformance suite unmarked', ({ task }) => {
    expect(contractOf(task)).toBeNull()
  })

  it('refuses an empty contract id', () => {
    expect(() =>
      conformance(
        ' ',
        () => 'x',
        () => {}
      )
    ).toThrow(/contract id is empty/)
  })
})
