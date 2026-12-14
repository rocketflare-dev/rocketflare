/**
 * The slot types a unit fills — top-bar items, Home cards and links, settings tabs — as the code
 * that renders them reads them (`PluginHeaderSlot`, `PluginHomeCards`, the assembly, the navigation
 * list). Types, and the one naming rule for a slot, so the plugin SDK's `UiPlugin` can name them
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

/**
 * What a host page hands a section it renders in one of its slots (`UnitSections`): which slot,
 * and the record it is about, by type and id — never the record itself. A section that needs
 * the record's data reads it through the host's own public door or route, along the `dependsOn`
 * edge the boundary check requires, so the host's rules apply to that read too.
 */
export interface UnitSectionProps {
  /** `<host unit id>.<name>`, as the host page wrote it. */
  readonly slot: string
  /** The host's record type, `<host unit id>:<name>` (the unit entity form). */
  readonly recordType: string
  readonly recordId: string
}

/**
 * A section one unit puts on another's page (`UiPlugin.sections`), or on its own: rendered by the
 * host page's `<UnitSections slot=…>` in that named slot, each inside its own `Suspense` (a chunk
 * still loading renders nothing) and error boundary (a throw renders nothing and is logged), so
 * one unit's broken section never breaks the host page. The slot is `<host unit id>.<name>`; a
 * section on ANOTHER unit's slot needs that unit in the contributor's `dependsOn` (the boundary
 * check, `pnpm plugin check` and the app's units test fail it otherwise), and a plugin never fills
 * a domain's slot. Written as a literal in the unit's UI index: the boundary check reads `slot`
 * from source.
 */
export interface UnitSection {
  /** Unique within the unit; the React key is `<unit id>:<id>`. */
  id: string
  /** The slot it fills: `<host unit id>.<name>`, a string literal. */
  slot: string
  /** `lazy(() => import('./ui/sections/X'))`, exactly like a route's `Component`. */
  Component: LazyExoticComponent<ComponentType<UnitSectionProps>>
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
  /** Ascending, default 0; ties break on unit id, then section id. */
  order?: number
}

/** `<host unit id>.<name>`: a slot's name, owned by the unit whose id prefixes it. */
export const UNIT_SLOT_RE = /^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9._-]*$/

/** `null` when `slot` is a well-formed slot name, else why not. */
export function unitSlotProblem(slot: string): string | null {
  return UNIT_SLOT_RE.test(slot)
    ? null
    : `'${slot}' must be '<unit id>.<name>' (lower-case letters, digits, '.', '_' or '-')`
}

/** The unit id that owns a slot: what precedes its first `.`. */
export const slotOwner = (slot: string): string => slot.slice(0, slot.indexOf('.'))

/** What a slot reads of a unit: its id and its sections. */
export interface SectionsUnit {
  readonly shared: { readonly id: string }
  readonly sections?: readonly UnitSection[]
}

/**
 * What a unit's chat card is handed: its name, the value its tool made (`Tool.cards`) and where it
 * sits (`ChatCardContext`).
 */
export interface ChatCardProps extends ChatCardContext {
  /** `<unit id>.<name>`: the card's name, the AG-UI CUSTOM event's. */
  readonly name: string
  /** The unit's own shape, unparsed: the card narrows it with its own schema. */
  readonly value: unknown
}

/**
 * Where a chat card sits, for a card that acts (confirm a proposal): the conversation it belongs
 * to, and whether its turn is still the latest — `false` once the person has written again (or
 * before the turn is persisted), when a card that acts should render read-only. Both absent where
 * the card is shown outside a conversation.
 */
export interface ChatCardContext {
  readonly conversationId?: string
  readonly current?: boolean
}

/**
 * A unit's chat cards (`UiPlugin.chatCards`), by card name: `<unit id>.<name>` → a lazy component.
 * The kit chat renders a card a unit's tool made (`Tool.cards`) with the component its OWN unit
 * registered under that name, inside its own `Suspense` and error boundary; a name no unit
 * registers, or one another unit registered, renders nothing. A card that acts (confirm a
 * proposal) calls its unit's own route.
 */
export type ChatCards = Readonly<Record<string, LazyExoticComponent<ComponentType<ChatCardProps>>>>
