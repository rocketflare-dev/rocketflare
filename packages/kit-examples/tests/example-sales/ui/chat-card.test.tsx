/**
 * `example-sales`' chat card: the domain's UI half registers a component under the card name its
 * leads tool makes (`Tool.cards`), and that component renders a lead as a link to it, and nothing
 * for a value that does not parse. Picking a card by its unit, streaming it and showing it again
 * after a reload is the kit's own (kit-ui's chat tests); this is the domain's half.
 */
import { EXAMPLE_SALES_LEAD_CARD } from '@rocketflare/kit-examples/example-sales/shared'
import { exampleSalesUi } from '@rocketflare/kit-examples/example-sales/web/ui'
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { describe, expect, it } from 'vitest'

const LEAD = {
  id: '77777777-7777-4777-8777-777777777777',
  name: 'Ada',
  company: 'Acme',
  stage: 'new',
}

function leadCard() {
  const LeadCard = exampleSalesUi.chatCards?.[EXAMPLE_SALES_LEAD_CARD]
  if (!LeadCard) throw new Error(`no chat card registered under ${EXAMPLE_SALES_LEAD_CARD}`)
  return LeadCard
}

describe('example-sales chat card', () => {
  it('renders a lead as a link to it', async () => {
    const LeadCard = leadCard()
    renderWithProviders(
      <Suspense fallback={null}>
        <LeadCard name={EXAMPLE_SALES_LEAD_CARD} value={LEAD} />
      </Suspense>
    )
    expect(await screen.findByRole('link', { name: 'Ada' })).toHaveAttribute(
      'href',
      `/example-sales/${LEAD.id}`
    )
    expect(screen.getByText(/Acme · New/)).toBeInTheDocument()
  })

  it('renders nothing for a value that does not parse', async () => {
    const LeadCard = leadCard()
    renderWithProviders(
      <Suspense fallback={<span>loading card</span>}>
        <LeadCard name={EXAMPLE_SALES_LEAD_CARD} value={{ text: 'Ghost' }} />
      </Suspense>
    )
    await waitFor(() => expect(screen.queryByText('loading card')).not.toBeInTheDocument())
    expect(screen.queryByText(/Ghost/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
