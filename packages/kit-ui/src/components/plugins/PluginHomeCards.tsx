/**
 * Home's "what needs doing" section: the cards installed plugins contribute (`UiPlugin.homeCards`).
 * `pages/Home.tsx` renders it above the quick links, so Home itself never names a plugin.
 *
 * Each card is isolated like a header item (`PluginHeaderSlot`): its own error boundary (a throw,
 * or a chunk that will not load, renders nothing and is logged), so one plugin's broken card never
 * breaks Home or another plugin's card. The section starts every visible `load` card's module at
 * once, as soon as it knows the cards and their guards, and renders a card whose module is still
 * on its way as nothing, WITHOUT suspending (`slot-code.tsx`): a slow card never holds a fast one
 * behind React's Suspense reveal throttle, nor the data requests it makes. A `Component: lazy()`
 * card keeps its own `Suspense` (fallback: nothing). A card with nothing to ask of the reader
 * renders `null`; the section brings no chrome of its own, so an empty card leaves nothing behind,
 * and with no card passing its guard the section is absent.
 */
import { useNavGuard } from '../../hooks/useNavGuard'
import { ErrorBoundary } from '../shell/ErrorBoundary'
import type { HomeCardsUnit, PluginHomeCard } from './plugin-slots'
import { SlotCodeView, startSlotLoad } from './slot-code'

type PlacedHomeCard = PluginHomeCard & {
  pluginId: string
  /** `<plugin id>:<card id>` — the React key. */
  key: string
}

/** Every plugin's cards in a deterministic order: `order` (default 0), plugin id, card id. Pure. */
export function pluginHomeCards(plugins: readonly HomeCardsUnit[]): PlacedHomeCard[] {
  return plugins
    .flatMap(p =>
      (p.homeCards ?? []).map(card => ({
        ...card,
        pluginId: p.shared.id,
        key: `${p.shared.id}:${card.id}`,
      }))
    )
    .sort(
      (a, b) =>
        (a.order ?? 0) - (b.order ?? 0) ||
        a.pluginId.localeCompare(b.pluginId) ||
        a.id.localeCompare(b.id)
    )
}

export interface PluginHomeCardsProps {
  plugins: readonly HomeCardsUnit[]
}

export function PluginHomeCards({ plugins }: PluginHomeCardsProps) {
  const canAccess = useNavGuard()
  const cards = pluginHomeCards(plugins).filter(card => canAccess(card.guard))
  if (cards.length === 0) return null
  // Every visible card's module on its way before the first card renders, all at once.
  for (const card of cards) if (card.load) startSlotLoad(card.load)
  return (
    <section aria-label="What needs doing" className="grid gap-4 mb-4" data-plugin-home-cards="">
      {cards.map(card => (
        <ErrorBoundary
          key={card.key}
          fallback={() => null}
          onError={(error, info) =>
            console.error(`[plugin home card] ${card.key} failed`, error, info.componentStack)
          }
        >
          <SlotCodeView code={card} />
        </ErrorBoundary>
      ))}
    </section>
  )
}
