/**
 * The cards units' tools put in a chat turn (`Tool.cards` on the server, `UiPlugin.chatCards` in
 * the browser), under the answer. Each card is looked up by its name in the registry of the unit
 * its name starts with (`<unit id>.`), and only there, so one unit can never render under another's
 * name; a name nobody registers renders nothing, as does the whole strip when no card resolves.
 * Each card sits in its own `Suspense` and error boundary: a broken card costs only itself.
 */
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
 * The kit's one card in a unit's namespace: `<unit id>.connect-integration`, which an integration's
 * tool answers when the person has not connected it. A unit registers nothing for it.
 */
const ConnectIntegrationCard = lazy(() => import('../integrations/ConnectIntegrationCard'))

/** The component registered for a card name: its own unit's entry, or null. Pure. */
export function chatCardComponent(units: readonly ChatCardsUnit[], name: string) {
  const dot = name.indexOf('.')
  if (dot <= 0 || name.startsWith('kit.')) return null
  if (name.slice(dot + 1) === INTEGRATION_CONNECT_CARD) return ConnectIntegrationCard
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
