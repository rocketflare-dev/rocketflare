/**
 * `UiPlugin.chatCards` and `<UnitChatCards>`: a unit tool's card (`Tool.cards`) is rendered by
 * the component its OWN unit registered under the card's name; a name nobody registers, one
 * another unit registered, a `kit.` name and a card that throws render nothing (its neighbours
 * still do); the assembly refuses a registered name outside the unit's namespace at start; and a
 * chat bubble with no cards renders as before. A card is handed where it sits (`ChatCardContext`:
 * the conversation, and whether its turn is the current one), so a card that acts can go
 * read-only once the person has written again.
 */
import { renderWithProviders, testKitUi } from '@rocketflare/kit-testkit/integration'
import { screen } from '@testing-library/react'
import { lazy } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ChatBubble } from '../../src/components/chat/ChatBubble'
import { chatCardComponent, UnitChatCards } from '../../src/components/chat/UnitChatCards'
import type { ChatCardProps, ChatCards } from '../../src/components/plugins/plugin-slots'
import { createKitUi, KitUiProvider, type KitUiUnit, NavSourceError } from '../../src/kit-ui'
import { KIT_NAV } from '../../src/navigation/kit-nav'

const base = {
  nav: [{ items: [KIT_NAV.home] }],
  quickLinks: [],
  settings: { guard: 'admin' as const, tabs: [] },
  contracts: testKitUi().contracts,
}

const card = (label: string) =>
  lazy(async () => ({
    default: ({ name, value }: ChatCardProps) => (
      <p>
        {label} {name} {JSON.stringify(value)}
      </p>
    ),
  }))

const unit = (id: string, chatCards?: ChatCards): KitUiUnit => ({
  id,
  shared: { id },
  routes: [],
  ...(chatCards && { chatCards }),
})

const units = () => [
  unit('sales', { 'sales.lead': card('Lead card') }),
  unit('hr', { 'hr.leave': card('Leave card') }),
]

function renderCards(cards: ChatCardProps[], us: KitUiUnit[] = units()) {
  return renderWithProviders(
    <KitUiProvider value={createKitUi({ ...base, units: us })}>
      <div data-testid="strip">
        <UnitChatCards cards={cards} />
      </div>
    </KitUiProvider>
  )
}

describe('chatCardComponent', () => {
  it('finds a card only in the registry of the unit its name starts with', () => {
    const us = [
      { id: 'sales', chatCards: { 'sales.lead': card('x'), 'hr.leave': card('spoof') } },
      { id: 'hr' },
    ]
    expect(chatCardComponent(us, 'sales.lead')).not.toBeNull()
    // `sales` registering under `hr.` is never consulted for an `hr.` card.
    expect(chatCardComponent(us, 'hr.leave')).toBeNull()
    expect(chatCardComponent(us, 'kit.document')).toBeNull()
    expect(chatCardComponent(us, 'sales.toString')).toBeNull()
    expect(chatCardComponent(us, 'nodot')).toBeNull()
  })
})

describe('<UnitChatCards>', () => {
  it('renders each card with its unit’s component, handed the name and value', async () => {
    renderCards([
      { name: 'sales.lead', value: { id: 'l1' } },
      { name: 'hr.leave', value: 2 },
    ])
    expect(await screen.findByText('Lead card sales.lead {"id":"l1"}')).toBeInTheDocument()
    expect(await screen.findByText('Leave card hr.leave 2')).toBeInTheDocument()
  })

  it('renders nothing for an unknown name, a kit. name or a unit with no registry', () => {
    renderCards([
      { name: 'sales.unknown', value: 1 },
      { name: 'kit.notice', value: 1 },
      { name: 'billing.invoice', value: 1 },
    ])
    expect(screen.getByTestId('strip')).toBeEmptyDOMElement()
  })

  it('isolates a card that throws: its neighbour still renders', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = lazy(async () => ({
      default: (): never => {
        throw new Error('card exploded')
      },
    }))
    renderCards(
      [
        { name: 'broken.boom', value: 1 },
        { name: 'sales.lead', value: 1 },
      ],
      [...units(), unit('broken', { 'broken.boom': Broken })]
    )
    expect(await screen.findByText(/Lead card/)).toBeInTheDocument()
    expect(error.mock.calls.some(call => String(call[0]).includes('broken.boom'))).toBe(true)
    error.mockRestore()
  })

  it('renders through the chat bubble, and a bubble with no cards renders no strip', async () => {
    renderWithProviders(
      <KitUiProvider value={createKitUi({ ...base, units: units() })}>
        <ChatBubble
          speaker="assistant"
          content="Here it is"
          cards={[{ name: 'sales.lead', value: 1 }]}
        />
        <ChatBubble speaker="assistant" content="Nothing else" />
      </KitUiProvider>
    )
    expect(await screen.findByText(/Lead card/)).toBeInTheDocument()
    expect(screen.getAllByTestId('chat-unit-cards')).toHaveLength(1)
  })
})

describe('the chat card context', () => {
  const contextCard = lazy(async () => ({
    default: ({ name, conversationId, current }: ChatCardProps) => (
      <p>
        {name} in {conversationId ?? 'none'} {current === undefined ? 'unknown' : String(current)}
      </p>
    ),
  }))
  const us = () => [unit('sales', { 'sales.proposal': contextCard })]

  it('hands every card the bubble’s context: the conversation and whether its turn is current', async () => {
    renderWithProviders(
      <KitUiProvider value={createKitUi({ ...base, units: us() })}>
        <ChatBubble
          speaker="assistant"
          content="Proposed"
          cards={[{ name: 'sales.proposal', value: 1 }]}
          cardContext={{ conversationId: 'c1', current: false }}
        />
      </KitUiProvider>
    )
    expect(await screen.findByText('sales.proposal in c1 false')).toBeInTheDocument()
  })

  it('leaves both absent where a card is shown outside a conversation', async () => {
    renderWithProviders(
      <KitUiProvider value={createKitUi({ ...base, units: us() })}>
        <UnitChatCards cards={[{ name: 'sales.proposal', value: 1 }]} />
      </KitUiProvider>
    )
    expect(await screen.findByText('sales.proposal in none unknown')).toBeInTheDocument()
  })

  it('never lets the context replace the card’s own name or value', async () => {
    renderWithProviders(
      <KitUiProvider value={createKitUi({ ...base, units: units() })}>
        <UnitChatCards
          cards={[{ name: 'sales.lead', value: { id: 'l1' } }]}
          context={{ conversationId: 'c1', current: true }}
        />
      </KitUiProvider>
    )
    expect(await screen.findByText('Lead card sales.lead {"id":"l1"}')).toBeInTheDocument()
  })
})

describe('createKitUi and chat cards', () => {
  it('stops at start on a name outside the unit’s namespace, or in kit.', () => {
    expect(() =>
      createKitUi({ ...base, units: [unit('sales', { 'hr.leave': card('x') })] })
    ).toThrow(NavSourceError)
    expect(() =>
      createKitUi({ ...base, units: [unit('sales', { 'kit.document': card('x') })] })
    ).toThrow(/kit's own namespace|must start with/)
  })
})
