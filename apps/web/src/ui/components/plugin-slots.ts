/**
 * The top-bar and Home-card slot types, as the components that render them read them
 * (`PluginHeaderSlot`, `PluginHomeCards`). Types only, so the plugin SDK's `UiPlugin` can name them
 * without loading a component; `@/plugins/types` re-exports each under the same name, which is
 * where a plugin imports them from.
 */
import type { ComponentType, LazyExoticComponent } from 'react'
import type { NavGuard } from '@/ui/hooks/useNavGuard'

/** Where in the top bar a plugin header item sits. */
export type PluginHeaderPlacement = 'center' | 'end'

/**
 * One item in the app's top bar — a search box, a help button. Rendered by the shell inside
 * `Layout` for every signed-in page with a tenant, behind `guard`, inside its OWN `Suspense`
 * (fallback: nothing) and error boundary (fallback: nothing, logged), so a slow or crashing item
 * never takes the header down with it.
 *
 * The host does NOT reserve space, de-duplicate or collapse items on a narrow screen: the header is
 * one row at every width, so an item is a compact control (an icon button below `sm`, say) and
 * anything big it opens — a palette, a drawer — is its own lazy chunk loaded on first use.
 */
export interface PluginHeaderItem {
  /** Unique within the plugin; the React key is `<plugin id>:<id>`. */
  id: string
  /** `lazy(() => import('./ui/header/X'))` and nothing else, exactly like a route's `Component`. */
  Component: LazyExoticComponent<ComponentType>
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
  /** Ascending, default 0; ties break on plugin id, then item id — so the order never depends on install order. */
  order?: number
  /**
   * Default `end`: the right-hand cluster, before the kit's own widgets (status, bell, user
   * menu). `center`: the flexible middle of the bar, where a search box goes.
   */
  placement?: PluginHeaderPlacement
}

/** What the slot reads of a unit (`UiPlugin`): its id and its header items. */
export interface HeaderSlotUnit {
  readonly shared: { readonly id: string }
  readonly header?: readonly PluginHeaderItem[]
}

/**
 * One card in Home's "what needs doing" section (`UiPlugin.homeCards`): something the reader is
 * asked to act on — approvals waiting, an inbox to triage. The host sorts, guards and isolates
 * each card (`PluginHomeCards`: its own `Suspense` and error boundary); a card with nothing to ask
 * renders `null`. Lazy, like a header item, so Home's eager chunk carries none of its code.
 */
export interface PluginHomeCard {
  /** Unique within the plugin; the React key is `<plugin id>:<id>`. */
  id: string
  /** `lazy(() => import('./ui/home/X'))` and nothing else, exactly like a route's `Component`. */
  Component: LazyExoticComponent<ComponentType>
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
  /** Ascending, default 0; ties break on plugin id, then card id — never on install order. */
  order?: number
}

/** What the section reads of a unit (`UiPlugin`): its id and its cards. */
export interface HomeCardsUnit {
  readonly shared: { readonly id: string }
  readonly homeCards?: readonly PluginHomeCard[]
}
