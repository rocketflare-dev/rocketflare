/**
 * What a failed or cancelled run had already saved (`run.committed`): summarised as short lines,
 * never raw JSON, and nothing at all when the run recorded nothing.
 */
import { makeAgentRun } from '@rocketflare/kit-testkit/fixtures/ui'
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RunCommitted, summariseCommitted } from '../../src/components/agents/RunCommitted'

describe('summariseCommitted', () => {
  it('gives a line per field, in words', () => {
    expect(summariseCommitted({ invoiceId: 'inv-2041', line_items: 3, posted: true })).toEqual([
      'Invoice id: inv-2041',
      'Line items: 3',
      'Posted: true',
    ])
  })

  it('counts what is nested, lists short arrays, and gives a scalar one line', () => {
    expect(summariseCommitted({ ids: ['a', 'b'], rows: [{}, {}, {}, {}], meta: { x: 1 } })).toEqual(
      ['Ids: a, b', 'Rows: 4 items', 'Meta: 1 field']
    )
    expect(summariseCommitted('res-77')).toEqual(['res-77'])
  })

  it('gives no line for nothing, and caps a long value', () => {
    expect(summariseCommitted(null)).toEqual([])
    const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`field${i}`, i]))
    expect(summariseCommitted(many).at(-1)).toBe('and 3 more')
  })
})

describe('RunCommitted', () => {
  it('shows a failed run’s saved record', () => {
    const run = makeAgentRun({
      status: 'failed',
      error: 'indexing failed',
      committed: { reservationId: 'res-77' },
    })
    renderWithProviders(<RunCommitted value={run.committed} status="failed" />)
    const saved = screen.getByRole('region', { name: 'Saved before it failed' })
    expect(saved).toHaveTextContent('Reservation id: res-77')
  })

  it('renders nothing when the run recorded nothing', () => {
    const run = makeAgentRun({ status: 'cancelled' })
    renderWithProviders(<RunCommitted value={run.committed} status="cancelled" />)
    expect(screen.queryByText(/Saved before it/)).not.toBeInTheDocument()
  })
})
