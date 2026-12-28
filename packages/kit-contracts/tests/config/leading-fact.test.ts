/** Which of a key's values is shown first (`leadingFact`). */
import { type FactState, leadingFact } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { describe, expect, it } from 'vitest'

const fact = (day: number, confirmed: boolean, state: FactState = 'accepted') => ({
  observedAt: new Date(Date.UTC(2026, 0, day)),
  sourceKind: 'upload' as const,
  state,
  confirmedAt: confirmed ? new Date() : null,
})

describe('leadingFact', () => {
  it('leads with what a person confirmed, over a newer value nobody checked', () => {
    const confirmed = fact(1, true)
    expect(leadingFact([confirmed, fact(2, false)])).toBe(confirmed)
  })

  it('leads with the newer value while the sources disagree, confirmed or not', () => {
    const newer = fact(2, false, 'conflicting')
    expect(leadingFact([fact(1, true, 'conflicting'), newer])).toBe(newer)
  })

  it('leads with the newer of two unconfirmed values, and with nothing for none', () => {
    const newer = fact(2, false)
    expect(leadingFact([newer, fact(1, false)])).toBe(newer)
    expect(leadingFact([])).toBeUndefined()
  })
})
