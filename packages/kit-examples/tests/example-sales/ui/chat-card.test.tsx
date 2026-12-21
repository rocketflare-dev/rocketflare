/**
 * `example-sales`' chat card in the app's UI: the `example-sales.lead` card its leads tool makes
 * (`Tool.cards`) renders with the component the domain registers in `chatCards`, as a link to the
 * lead, and a name no unit registers renders nothing. The chat page streaming a card and showing
 * it again after a reload is the kit's own (kit-ui's chat tests); this is the domain's half.
 */
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { UnitChatCards } from '@rocketflare/kit-ui/components/chat/UnitChatCards'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

const LEAD = {
  id: '77777777-7777-4777-8777-777777777777',
  name: 'Ada',
  company: 'Acme',
  stage: 'new',
}

describe('example-sales chat card', () => {
  it('renders the lead card with its unit’s component, and nothing for a name no unit registers', async () => {
    renderWithProviders(
      <UnitChatCards
        cards={[
          { name: 'example-sales.lead', value: LEAD },
          { name: 'example-sales.nobody', value: { text: 'Ghost' } },
        ]}
      />
    )
    expect(await screen.findByRole('link', { name: 'Ada' })).toHaveAttribute(
      'href',
      `/example-sales/${LEAD.id}`
    )
    expect(screen.getByText(/Acme · New/)).toBeInTheDocument()
    expect(screen.queryByText(/Ghost/)).not.toBeInTheDocument()
  })
})
