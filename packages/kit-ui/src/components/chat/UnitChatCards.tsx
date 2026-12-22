/**
 * The cards units' tools put in a chat turn (`Tool.cards` on the server, `UiPlugin.chatCards` in
 * the browser), under the answer. Each card is looked up by its name in the registry of the unit
 * its name starts with (`<unit id>.`), and only there, so one unit can never render under another's
 * name; a name nobody registers renders nothing, as does the whole strip when no card resolves.
 * Each card sits in its own `Suspense` and error boundary: a broken card costs only itself.
 */
import { CHAT_APPROVAL_CARD } from '@rocketflare/kit-contracts/ai/chat'
import { INTEGRATION_CONNECT_CARD } from '@rocketflare/kit-contracts/integrations'
import { lazy, Suspense } from 'react'
import { useKitUi } from '../../kit-ui'
import type { ChatCardContext, ChatCardProps, ChatCards } from '../plugins/plugin-slots'
import { ErrorBoundary } from '../shell/ErrorBoundary'

interface ChatCardsUnit {
  readonly id: string
  readonly chatCards?: ChatCards
}

/**
 * The kit's cards in a unit's namespace, which a unit registers nothing for:
 * `<unit id>.connect-integration`, which an integration's tool answers when the person has not
 * connected it, and `<unit id>.approve-tool-call`, which a gated tool call shows in chat.
 */
const ConnectIntegrationCard = lazy(() => import('../integrations/ConnectIntegrationCard'))
const ApproveToolCallCard = lazy(() => import('./ApproveToolCallCard'))

/** The component registered for a card name: its own unit's entry, or null. Pure. */
export function chatCardComponent(units: readonly ChatCardsUnit[], name: string) {
  const dot = name.indexOf('.')
  if (dot <= 0 || name.startsWith('kit.')) return null
  if (name.slice(dot + 1) === INTEGRATION_CONNECT_CARD) return ConnectIntegrationCard
  if (name.slice(dot + 1) === CHAT_APPROVAL_CARD) return ApproveToolCallCard
  const unit = units.find(u => u.id === name.slice(0, dot))
  return unit?.chatCards && Object.hasOwn(unit.chatCards, name) ? unit.chatCards[name] : null
}

export interface UnitChatCardsProps {
  cards: readonly Pick<ChatCardProps, 'name' | 'value'>[]
  /** Handed to every card (`ChatCardContext`). */
  context?: ChatCardContext
}

export function UnitChatCards({ cards, context }: UnitChatCardsProps) {
  const { units } = useKitUi()
  const placed = cards.flatMap((card, i) => {
    const Card = chatCardComponent(units, card.name)
    return Card ? [{ card, Card, key: `${card.name}:${i}` }] : []
  })
  if (placed.length === 0) return null
  return (
    <div className="mt-2 space-y-1.5" data-testid="chat-unit-cards">
      {placed.map(({ card, Card, key }) => (
        <ErrorBoundary
          key={key}
          fallback={() => null}
          onError={(error, info) =>
            console.error(`[chat card] ${card.name} failed`, error, info.componentStack)
          }
        >
          <Suspense fallback={null}>
            <Card {...context} name={card.name} value={card.value} />
          </Suspense>
        </ErrorBoundary>
      ))}
    </div>
  )
}
