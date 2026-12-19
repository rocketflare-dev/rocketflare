/**
 * The top-bar items installed plugins contribute (`UiPlugin.header`). `App.tsx` renders one slot
 * per placement inside `Layout` — `center` as `headerCenter`, `end` at the head of `headerEnd` —
 * so `Layout` itself never names a plugin.
 *
 * Each item is isolated: a chunk still loading renders nothing, never the whole header's spinner,
 * and its own error boundary (a throw, or a chunk that will not load, renders nothing and is
 * logged), so one plugin's broken header item never breaks the shell or another plugin's item. A
 * `load` item's module starts with the slot's first render and the item renders once it is in,
 * without suspending (`slot-code.tsx`); a `Component: lazy()` item keeps its own `Suspense`.
 */
import { useNavGuard } from '../../hooks/useNavGuard'
import { ErrorBoundary } from '../shell/ErrorBoundary'
import type { HeaderSlotUnit, PluginHeaderItem, PluginHeaderPlacement } from './plugin-slots'
import { SlotCodeView, startSlotLoad } from './slot-code'

type PlacedHeaderItem = PluginHeaderItem & {
  pluginId: string
  /** `<plugin id>:<item id>` — the React key. */
  key: string
}

/**
 * Every plugin's items for one placement (an item with none is `end`), in a deterministic order:
 * `order` ascending (default 0), then plugin id, then item id. Pure.
 */
export function pluginHeaderItems(
  plugins: readonly HeaderSlotUnit[],
  placement: PluginHeaderPlacement
): PlacedHeaderItem[] {
  return plugins
    .flatMap(p =>
      (p.header ?? []).map(item => ({
        ...item,
        pluginId: p.shared.id,
        key: `${p.shared.id}:${item.id}`,
      }))
    )
    .filter(item => (item.placement ?? 'end') === placement)
    .sort(
      (a, b) =>
        (a.order ?? 0) - (b.order ?? 0) ||
        a.pluginId.localeCompare(b.pluginId) ||
        a.id.localeCompare(b.id)
    )
}

export interface PluginHeaderSlotProps {
  plugins: readonly HeaderSlotUnit[]
  placement: PluginHeaderPlacement
}

export function PluginHeaderSlot({ plugins, placement }: PluginHeaderSlotProps) {
  const canAccess = useNavGuard()
  const items = pluginHeaderItems(plugins, placement).filter(item => canAccess(item.guard))
  if (items.length === 0) return null
  for (const item of items) if (item.load) startSlotLoad(item.load)
  return (
    <div
      className={`flex items-center gap-1.5 min-w-0 ${placement === 'center' ? 'flex-1 justify-center' : ''}`}
      data-plugin-header={placement}
    >
      {items.map(item => (
        <ErrorBoundary
          key={item.key}
          fallback={() => null}
          onError={(error, info) =>
            console.error(`[plugin header] ${item.key} failed`, error, info.componentStack)
          }
        >
          <SlotCodeView code={item} />
        </ErrorBoundary>
      ))}
    </div>
  )
}
