/**
 * Every place in the app the signed-in reader may open, as a flat list — for a command palette or
 * any other "go to" surface. Three sources, each filtered by the SAME guards that hide it
 * elsewhere (`useNavGuard`), so the list never offers a door the page would refuse:
 *
 * - the side navigation exactly as `SideNav` composes it (`composeNav` over the app's nav and
 *   every unit's `nav` groups),
 * - the `/settings?tab=` tabs: the core ones (the assembly's `settings.tabs`, the list
 *   `SettingsLayout` renders) and every unit's `settingsTabs({ can })`, all behind the page's own
 *   guard (`settings.guard`),
 * - the Home quick links: every unit's `homeLinks` and the core ones (`quickLinks`: Profile,
 *   Notifications…).
 *
 * The sources are the app's assembly (`useKitUi()`); `navigationEntries` is the pure half, which
 * takes them as an argument.
 *
 * The first entry for a path wins, so a quick link repeating a nav item is listed once. Order is
 * nav, then settings tabs, then quick links — a consumer ranks it however it likes.
 */
import type { Actions, Subjects } from '@rocketflare/shared/kit/permissions'
import { type ComponentType, useMemo } from 'react'
import type { PluginSettingsTab, QuickLink } from '@/ui/components/plugin-slots'
import { type KitSettings, useKitUi } from '@/ui/lib/kit-ui'
import {
  composeNav,
  filterNavConfig,
  isNavGroup,
  type NavConfig,
  type NavItem,
  type PluginNavGroup,
} from '@/ui/lib/nav-config'
import { settingsTabPath } from '@/ui/lib/settings-path'
import { type NavGuard, useNavGuard } from './useNavGuard'
import { usePermissions } from './usePermissions'

export type { PluginSettingsTab } from '@/ui/components/plugin-slots'

export interface NavigationEntry {
  /** Stable: `nav:<to>`, `settings:<tab id>` or `link:<to>`. */
  id: string
  label: string
  /** An in-app path, ready for `navigate()` / `<Link to>`. */
  to: string
  /** Where it lives: the nav group's label (`Pages` for an unlabelled one), `Settings`, `Quick links`. */
  group: string
  icon?: ComponentType<{ className?: string }>
  /** Extra words a search should match (a settings tab's contents, a quick link's description). */
  keywords?: readonly string[]
  /** `kit`, or the id of the plugin that contributed it. */
  source: string
}

/** The heading an unlabelled nav group gets in a list. */
export const UNLABELLED_NAV_GROUP = 'Pages'

export interface NavigationChecks {
  canAccess: (guard: NavGuard | undefined) => boolean
  /** The ability, for a plugin's `settingsTabs({ can })`. */
  can: (action: string, subject: string) => boolean
}

/** What the list reads of a unit (`UiPlugin`): its id, nav groups, settings tabs and Home links. */
export interface NavigationUnit {
  readonly shared: { readonly id: string }
  readonly nav?: readonly PluginNavGroup[]
  readonly settingsTabs?: (ctx: {
    can: (action: string, subject: string) => boolean
  }) => PluginSettingsTab[]
  readonly homeLinks?: readonly QuickLink[]
}

/** Where the list's kit entries come from: the app's nav, core settings tabs and quick links. */
export interface NavigationSources {
  /** The app's nav, before any unit's groups are spliced in (`KitUi.appNav`). */
  readonly nav: NavConfig
  readonly quickLinks: readonly QuickLink[]
  readonly settings: KitSettings
}

/**
 * The list, pure: the units, the checks and the sources are passed in, so it is unit-tested
 * directly.
 */
export function navigationEntries(
  plugins: readonly NavigationUnit[],
  { canAccess, can }: NavigationChecks,
  sources: NavigationSources
): NavigationEntry[] {
  const out: NavigationEntry[] = []
  const seen = new Set<string>()
  const add = (entry: NavigationEntry) => {
    if (seen.has(entry.to)) return
    seen.add(entry.to)
    out.push(entry)
  }

  // Nav: SideNav's own composition; provenance by item identity (composeNav keeps the objects).
  const owner = new Map<NavItem, string>()
  for (const p of plugins)
    for (const g of p.nav ?? []) for (const i of g.items) owner.set(i, p.shared.id)
  const nav = filterNavConfig(
    composeNav(
      sources.nav,
      plugins.flatMap(p => p.nav ?? [])
    ),
    canAccess
  )
  for (const node of nav) {
    const group = isNavGroup(node) ? (node.label ?? UNLABELLED_NAV_GROUP) : UNLABELLED_NAV_GROUP
    for (const item of isNavGroup(node) ? node.items : [node]) {
      add({
        id: `nav:${item.to}`,
        label: item.label,
        to: item.to,
        group,
        icon: item.icon,
        source: owner.get(item) ?? 'kit',
      })
    }
  }

  // Settings tabs, only for someone who may open the page at all.
  if (canAccess(sources.settings.guard)) {
    const settingsIcon = sources.settings.tabs[0]?.icon
    for (const tab of sources.settings.tabs) {
      if (!canAccess(tab.guard)) continue
      add({
        id: `settings:${tab.id}`,
        label: tab.label,
        to: settingsTabPath(tab.id),
        group: 'Settings',
        icon: tab.icon,
        keywords: ['settings', ...(tab.keywords ?? [])],
        source: 'kit',
      })
    }
    for (const p of plugins) {
      for (const tab of p.settingsTabs?.({ can }) ?? []) {
        if (!canAccess(tab.guard)) continue
        add({
          id: `settings:${tab.id}`,
          label: tab.label,
          to: settingsTabPath(tab.id),
          group: 'Settings',
          ...(settingsIcon ? { icon: settingsIcon } : {}),
          keywords: ['settings'],
          source: p.shared.id,
        })
      }
    }
  }

  // Quick links: plugins' first, as Home shows them.
  const links = [
    ...plugins.flatMap(p => (p.homeLinks ?? []).map(l => ({ link: l, source: p.shared.id }))),
    ...sources.quickLinks.map(l => ({ link: l, source: 'kit' })),
  ]
  for (const { link, source } of links) {
    if (!canAccess(link.guard)) continue
    add({
      id: `link:${link.to}`,
      label: link.label,
      to: link.to,
      group: 'Quick links',
      icon: link.icon,
      keywords: [link.description],
      source,
    })
  }
  return out
}

/** `navigationEntries` for the signed-in reader, over the app's assembly. */
export function useNavigationEntries(): NavigationEntry[] {
  const kitUi = useKitUi()
  const canAccess = useNavGuard()
  const { can } = usePermissions()
  return useMemo(
    () =>
      navigationEntries(
        kitUi.units,
        {
          canAccess,
          can: (action, subject) => can(action as Actions, subject as Subjects),
        },
        { nav: kitUi.appNav, quickLinks: kitUi.quickLinks, settings: kitUi.settings }
      ),
    [kitUi, canAccess, can]
  )
}
