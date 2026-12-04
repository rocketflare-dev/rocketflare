/**
 * The slot types a unit fills — top-bar items, Home cards and links, settings tabs — as the code
 * that renders them reads them (`PluginHeaderSlot`, `PluginHomeCards`, the assembly, the navigation
 * list). Types only, so the plugin SDK's `UiPlugin` can name them
 * without loading a component; `@/plugins/types` re-exports each under the same name, which is
 * where a plugin imports them from.
 */
import type { ComponentType, LazyExoticComponent } from 'react'
import type { NavGuard } from '../../hooks/useNavGuard'
import type { TabConfig } from '../shared/URLTabs'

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

/**
 * A Home quick link (`UiPlugin.homeLinks`, and the app's own core links in `pages/home-links.ts`):
 * a destination with a line saying what it is for. Behind the SAME guard as its route, so Home and
 * the navigation list never offer a door the page refuses.
 */
export interface QuickLink {
  to: string
  label: string
  description: string
  icon: ComponentType<{ className?: string }>
  guard?: NavGuard
}

/**
 * A link in the header's account menu (`UiPlugin.userMenu`, `createKitUi({ userMenu })`): placed
 * after the kit's own Profile and Notifications and before Settings and Admin, the app's first,
 * then each unit's in unit order. Behind `guard` exactly as a nav item, and a unit's behind its
 * domain too. Shown only inside an organisation, like Profile.
 */
export interface UserMenuLink {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  guard?: NavGuard
}

/** One unit settings tab: a `TabConfig`, plus the guard the host checks before showing it. */
export interface PluginSettingsTab extends TabConfig {
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
}
