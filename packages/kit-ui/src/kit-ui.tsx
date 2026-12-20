/**
 * The UI assembly: what the kit's UI reads of the app, built once by the app and handed in.
 *
 * The app calls `createKitUi(...)` in ONE file of its own (`ui/kit.ts`, the UI twin of `src/kit.ts`)
 * with its units (installed plugins and its domains), its nav, its quick links, its settings
 * tabs and its contracts, and `App.tsx` mounts the value with `<KitUiProvider>`. The kit's chrome
 * reads it through `useKitUi()`: `SideNav` the nav, the navigation list the nav, tabs and links,
 * the extension hooks the units; a reader that parses an agent, a flag or a realtime event reads
 * the contracts through `useContracts()`. No kit UI module imports the app's lists, so the kit's
 * UI is a package the app configures rather than files that read the app.
 *
 * `createKitUi` returns a value and sets nothing. It gates every door a unit offers with its
 * domain (`gateUnit`) and splices each unit's nav groups into the app's nav (`composeNav`); both
 * are read on every access, so a test that swaps the plugin barrel sees its own units. It merges
 * the query families once, when it is called (`./api/query-key-merge`): the kit's, the app's own
 * and every unit's, refusing a root two of them declare.
 */
import { unitChatCardProblem } from '@rocketflare/kit-contracts/ai/chat'
import type { LoginPanelArt } from '@rocketflare/kit-contracts/branding'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import { unitEntityProblem } from '@rocketflare/kit-contracts/registry/realtime'
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
} from 'react'
import { installUpdateRecovery } from './api/app-version'
import {
  type AppQueryKeys,
  type MergedQueryKeys,
  mergeQueryKeys,
  type QueryFamilies,
} from './api/query-key-merge'
import type { KitQueryKeys } from './api/query-keys'
import type { AuthCardProps } from './components/identity/AuthCard'
import { brandDevAccounts, type DevAccount } from './components/identity/dev-accounts'
import type {
  ChatCards,
  PluginHeaderItem,
  PluginHomeCard,
  PluginSettingsTab,
  QuickLink,
  UnitSection,
  UserMenuLink,
} from './components/plugins/plugin-slots'
import { slotOwner, unitSlotProblem } from './components/plugins/plugin-slots'
import { type KitWords, type OrgWords, orgWords } from './display/words'
import type { NavGuard } from './hooks/useNavGuard'
import type { NavBadgeSource } from './navigation/nav-config'
import { composeNav, type NavConfig, type PluginNavGroup } from './navigation/nav-config'
import { mapNavGuards, navRowsSources } from './navigation/nav-tree'
import type { NotificationLinks } from './navigation/notificationLink'

/** The type parameters of `createKitUi`, so a caller names them from this module. */
export type { AppQueryKeys, MergedQueryKeys }

/** What the kit's UI reads of a unit: the doors it offers and its extensions. */
export interface KitUiUnit {
  readonly id: string
  /** `plugin` or `domain`; a unit without one is held to a plugin's rules. */
  readonly kind?: 'plugin' | 'domain'
  /** A domain's UI edges: the units whose slots its `sections` may fill. */
  readonly dependsOn?: readonly string[]
  readonly shared: { readonly id: string }
  readonly routes: readonly {
    readonly path: string
    readonly guard?: NavGuard
    readonly tier?: string
  }[]
  readonly nav?: readonly PluginNavGroup[]
  readonly homeLinks?: readonly QuickLink[]
  readonly homeCards?: readonly PluginHomeCard[]
  readonly header?: readonly PluginHeaderItem[]
  readonly settingsTabs?: (ctx: {
    can: (action: string, subject: string) => boolean
  }) => PluginSettingsTab[]
  readonly extensions?: Readonly<Record<string, readonly unknown[]>>
  /** The unit's query families, every root `<id>:`; merged into `kitUi.queryKeys`. */
  readonly queryKeys?: QueryFamilies
  /** Live counts for its nav items, keyed `<id>:<name>` (`NavItem.badgeKey`). */
  readonly navBadges?: Readonly<Record<string, NavBadgeSource>>
  /** Links in the header's account menu. */
  readonly userMenu?: readonly UserMenuLink[]
  /** Sections it puts in a page's named slot, its own or a unit's it depends on (`UnitSections`). */
  readonly sections?: readonly UnitSection[]
  /** Its chat cards by name, every name `<id>.` (`UnitChatCards`). */
  readonly chatCards?: ChatCards
  /** Deep links for its own notification types, every key `<id>.…` (`notificationLink`). */
  readonly notificationLinks?: NotificationLinks
}

/** One core `/settings?tab=` tab, as data: what the settings page and the navigation list show. */
export interface SettingsTabInfo<Id extends string = string> {
  id: Id
  label: string
  icon: ComponentType<{ className?: string }>
  /** Beyond the page's own guard: the tab is hidden unless this passes too. */
  guard?: NavGuard
  /** Words a search should also match (the tab's contents, in a reader's terms). */
  keywords?: readonly string[]
  /** The heading it sits under in the settings nav ("Workspace", "AI"). */
  group?: string
}

/** The settings page: its guard, and the core tabs in their order on screen. */
export interface KitSettings {
  readonly guard: NavGuard
  readonly tabs: readonly SettingsTabInfo[]
}

/**
 * The app's brand (`ui/brand/`), as the kit's chrome reads it. Every value is the fallback the
 * deployment's `[vars]` replace once `/api/health` answers (`useAppInfo`).
 */
export interface KitBrand {
  /** The name shown before the deployment's `APP_NAME` arrives. */
  readonly name: string
  /** The sign-in panel's line under the name (`type` layout), before `APP_TAGLINE` arrives. */
  readonly tagline?: string
  /** The sign-in panel's layout before `LOGIN_PANEL_ART` arrives; none given = no panel. */
  readonly loginPanelArt?: LoginPanelArt
  /** The app's mark, drawn by `LogoMark` unless the deployment sets `APP_LOGO_URL`. */
  readonly Mark?: ComponentType<{ className?: string }>
  /** The sign-in panel's drawing for `rocket`; none = the panel stays empty. */
  readonly LoginArt?: ComponentType<{ className?: string }>
  /** The seeded global admin's domain (`admin@<domain>`): `devAccounts(domain)`. */
  readonly devAccountDomain?: string
  /**
   * The app's own seeded accounts, one per role it adds (`APP_ROLES`): listed after the kit's
   * three by `devAccounts(domain, extra)`, so the seed creates each and the sign-in page offers it
   * as a quick login. Each needs a tenant role and an address of its own.
   */
  readonly devAccountsExtra?: readonly DevAccount[]
  /**
   * The frame every page outside the shell renders in (sign-in, invitation, organisation picker,
   * pending…), in place of the kit's (`KitAuthFrame`, which it may draw inside its own). It gets
   * what each page hands `AuthCard`: the content, `width`, `footer` and `split` (the sign-in page).
   */
  readonly AuthFrame?: ComponentType<AuthCardProps>
  /** The kit frame's header shows the tagline beside the name (default: the name alone). */
  readonly authHeaderTagline?: boolean
  /**
   * The side nav's brand row, in place of the kit's (`LogoMark` and the name beside it): for a
   * mark that needs another drawing in the collapsed rail, or a name that must not repeat what
   * the logo spells. It gets the rail's state and the app's name (`APP_NAME`, else `name`); the
   * row's link keeps that name as its label, so it may render no text. None = the kit's row.
   */
  readonly NavBrand?: ComponentType<{ collapsed: boolean; name: string }>
  /**
   * The kit sign-in frame's brand (`KitAuthFrame`'s header), in place of the kit's `LogoMark` and
   * the name beside it: for a name set in the brand's own type (letter-spacing, a wordmark). It
   * gets the app's name (`APP_NAME`, else `name`) and which header it sits in: `split` (the
   * sign-in page) or `card` (the other public pages). The tagline beside it
   * (`authHeaderTagline`) and the theme switch stay the kit's. None = the kit's mark and name.
   */
  readonly AuthBrand?: ComponentType<{ name: string; size: 'split' | 'card' }>
  /**
   * The app's word for an organisation, which the kit's screens write in its place
   * (`display/words.ts`): `{ organisation: 'household', organisations: 'households' }`. None =
   * "organisation".
   */
  readonly words?: KitWords
}

/**
 * One theme the app ships: a DaisyUI theme (`@plugin "daisyui/theme"` in `shared/theme-tokens.css`)
 * and its semantic-token block (`[data-theme="<name>"]` in `ui/theme.css`) under the same name.
 */
export interface KitTheme {
  /** The `data-theme` value, the DaisyUI theme's `name` and what `localStorage['theme']` holds. */
  readonly name: string
  /** How the switch names it, read after "Switch to" (`'dark mode'`, `'high contrast'`). */
  readonly label: string
  /** A dark theme: an OS that prefers dark starts on the first one, as DaisyUI's `prefersdark`. */
  readonly dark?: boolean
  /** The theme a page starts on with nothing saved (none marked: the first), as DaisyUI's `default`. */
  readonly default?: boolean
}

/**
 * The kit's default themes, what an app that hands no `themes` gets: a light default, then a dark.
 * Their names are the kit scaffold's (`ui/themes.ts`, `theme-tokens.css`, `theme.css`); an app may
 * rename them, add a third or ship one, by handing its own list to `createKitUi({ themes })`.
 */
export const KIT_THEMES: readonly [
  KitTheme & { readonly name: 'rocketflare-light' },
  KitTheme & { readonly name: 'rocketflare-dark' },
] = Object.freeze([
  Object.freeze({ name: 'rocketflare-light', label: 'light mode', default: true }),
  Object.freeze({ name: 'rocketflare-dark', label: 'dark mode', dark: true }),
] as const)

/**
 * How the shell (`Layout`) is laid out. Every field is optional; what an app leaves out is the
 * kit's default (`KIT_SHELL`).
 */
export interface KitShell {
  /**
   * The side nav (`SideNav`): fixed from `lg` up, a drawer the top bar's menu button opens below
   * it. `false` drops it at every width, with the menu button and the `#drawer-toggle` checkbox,
   * for an app that draws its own nav in the top bar (`Layout`'s `headerCenter`); the top bar then
   * shows the brand at every width, and `sidebarFooter` before `headerEnd` from `md` up. Default
   * `true`.
   */
  readonly sideNav?: boolean
}

/** The kit's shell: the side nav, a drawer below `lg`. */
export const KIT_SHELL: Readonly<Required<KitShell>> = Object.freeze({ sideNav: true })

/** A theme list `createKitUi({ themes })` refuses: empty, a name twice or unusable, two defaults. */
export class ThemeListError extends Error {
  constructor(message: string) {
    super(`createKitUi({ themes }): ${message}`)
    this.name = 'ThemeListError'
  }
}

/**
 * The names a `data-theme` value, a CSS attribute selector and the `<html data-themes>` list
 * (space-separated, read by the no-flash script) all carry as written.
 */
const THEME_NAME = /^[A-Za-z][\w-]*$/

function checkThemes(themes: readonly KitTheme[]): readonly KitTheme[] {
  if (themes.length === 0) throw new ThemeListError('the list is empty: ship at least one theme')
  const seen = new Set<string>()
  for (const theme of themes) {
    if (!THEME_NAME.test(theme.name))
      throw new ThemeListError(
        `'${theme.name}' is not a theme name: a letter, then letters, digits, '-' or '_'`
      )
    if (seen.has(theme.name)) throw new ThemeListError(`'${theme.name}' is listed twice`)
    seen.add(theme.name)
  }
  if (themes.filter(theme => theme.default).length > 1)
    throw new ThemeListError('more than one theme is marked `default`')
  return Object.freeze([...themes])
}

/** What `useBrand()` answers with no assembly mounted: no app's name, mark or drawing. */
export const NEUTRAL_BRAND: KitBrand = Object.freeze({ name: 'App' })

export interface KitUiInput<
  U extends readonly KitUiUnit[],
  A extends AppQueryKeys = Record<never, never>,
> {
  /** Every unit's UI half: the installed plugins, then the app's domains. */
  readonly units: U
  /** The app's nav (`ui/nav.ts`); each unit's groups are spliced in. */
  readonly nav: NavConfig
  /** The core quick links (`pages/home-links.ts`), listed after every unit's. */
  readonly quickLinks: readonly QuickLink[]
  /** The settings page's guard and core tabs (`pages/settings/tabs.ts`). */
  readonly settings: KitSettings
  readonly brand?: KitBrand
  /** The app's own query families, beside the kit's: any root no other source declares. */
  readonly queryKeys?: A
  /** The app's contracts (`@rocketflare/shared/contracts`): the UI's slice of them. */
  readonly contracts: UiContracts
  /** Live counts for the app's own nav items (`NavItem.badgeKey`): any key no unit declares. */
  readonly navBadges?: Readonly<Record<string, NavBadgeSource>>
  /** The app's own links in the header's account menu, ahead of every unit's. */
  readonly userMenu?: readonly UserMenuLink[]
  /**
   * The themes the app ships, in the switch's order (`ui/themes.ts`); none = `KIT_THEMES`. The
   * same list reaches `index.html` in dev and at build (kit-tools' `uiBuildReport`), where the
   * no-flash script reads it.
   */
  readonly themes?: readonly KitTheme[]
  /** How the shell is laid out (`KitShell`); none = `KIT_SHELL`, the side nav and its drawer. */
  readonly shell?: KitShell
}

export interface KitUi<U extends readonly KitUiUnit[] = readonly KitUiUnit[], Q = KitQueryKeys> {
  /** Every unit's UI half, each door gated by the unit's domain (`gateUnit`). */
  readonly units: U
  /** The app's nav with every unit's groups spliced in (`composeNav`): what `SideNav` renders. */
  readonly nav: NavConfig
  /** The app's nav as handed in, before the units' groups: what the navigation list composes. */
  readonly appNav: NavConfig
  readonly quickLinks: readonly QuickLink[]
  readonly settings: KitSettings
  readonly brand: KitBrand
  /** The seeded development accounts (`brandDevAccounts(brand)`): the quick logins. */
  readonly devAccounts: readonly DevAccount[]
  /** The kit's query families, the app's and every unit's, merged once (`mergeQueryKeys`). */
  readonly queryKeys: Q
  /** The closed agent, feature and realtime sets the app's units open; `useContracts()` reads. */
  readonly contracts: UiContracts
  /** Every nav badge source, the app's and each unit's (gated by its domain): `useNavBadges` reads. */
  readonly navBadges: Readonly<Record<string, NavBadgeSource>>
  /** The account menu's extra links, the app's then each unit's (gated by its domain). */
  readonly userMenu: readonly UserMenuLink[]
  /** Every unit's `notificationLinks`, merged: what `useNotificationLink` reads before the kit's. */
  readonly notificationLinks: NotificationLinks
  /** The app's themes (`KIT_THEMES` when it hands none): what `ThemeToggle` switches between. */
  readonly themes: readonly KitTheme[]
  /** The shell's layout, every field filled (`KIT_SHELL` under the app's `shell`): `useShell()` reads. */
  readonly shell: Readonly<Required<KitShell>>
}

/**
 * Every door a unit's UI offers — routes, nav items, Home links and cards, header items, settings
 * tabs — ANDs `{ domain: <id> }` into its own guard, so a unit the reader may not open here
 * (restricted to groups they are not in, or turned off: `session.domains`) shows nothing and its
 * pages do not open. One guard object per (unit, guard), so a route and the link that carries the
 * same guard still share one. `noTenant` and `public` routes are left as they are: there is no
 * organisation to ask. Extensions are data another unit reads, not doors, and are left alone.
 * Cosmetic like every guard: the server refuses the same doors.
 */
function gateUnit<U extends KitUiUnit>(unit: U): U {
  const own: NavGuard = { domain: unit.id }
  const cache = new Map<NavGuard, NavGuard>()
  const gate = (guard: NavGuard | undefined): NavGuard => {
    if (!guard) return own
    let gated = cache.get(guard)
    if (!gated) {
      gated = [own, guard]
      cache.set(guard, gated)
    }
    return gated
  }
  const settingsTabs = unit.settingsTabs
  return {
    ...unit,
    ...(unit.routes && {
      routes: unit.routes.map(route =>
        route.tier === 'noTenant' || route.tier === 'public'
          ? route
          : { ...route, guard: gate(route.guard) }
      ),
    }),
    ...(unit.nav && {
      nav: unit.nav.map(group => mapNavGuards(group, gate)),
    }),
    ...(unit.navBadges && {
      navBadges: Object.fromEntries(
        Object.entries(unit.navBadges).map(([key, source]) => [
          key,
          { ...source, guard: gate(source.guard) },
        ])
      ),
    }),
    ...(unit.userMenu && {
      userMenu: unit.userMenu.map(link => ({ ...link, guard: gate(link.guard) })),
    }),
    ...(unit.homeLinks && {
      homeLinks: unit.homeLinks.map(link => ({ ...link, guard: gate(link.guard) })),
    }),
    ...(unit.homeCards && {
      homeCards: unit.homeCards.map(card => ({ ...card, guard: gate(card.guard) })),
    }),
    ...(unit.header && {
      header: unit.header.map(item => ({ ...item, guard: gate(item.guard) })),
    }),
    ...(unit.sections && {
      sections: unit.sections.map(section => ({ ...section, guard: gate(section.guard) })),
    }),
    ...(settingsTabs && {
      settingsTabs: (ctx: { can: (action: string, subject: string) => boolean }) =>
        settingsTabs(ctx).map(tab => ({ ...tab, guard: gate(tab.guard) })),
    }),
  }
}

/**
 * Build the app's UI assembly. Returns a value; sets nothing. The query families are merged here,
 * once, so a root two sources declare stops the app where it starts (`QueryKeyRootCollisionError`).
 */
export function createKitUi<
  const U extends readonly KitUiUnit[],
  const A extends AppQueryKeys = Record<never, never>,
>(input: KitUiInput<U, A>): KitUi<U, MergedQueryKeys<A, U>> {
  const queryKeys = mergeQueryKeys([
    { name: 'the app (`createKitUi({ queryKeys })`)', families: input.queryKeys },
    ...input.units.map(unit => ({ name: `the unit '${unit.id}'`, families: unit.queryKeys })),
  ]) as MergedQueryKeys<A, U>
  // Gated once per unit object, so a unit's guard objects keep their identity across reads.
  const gated = new WeakMap<KitUiUnit, KitUiUnit>()
  const gate = (unit: KitUiUnit) => {
    let out = gated.get(unit)
    if (!out) {
      out = gateUnit(unit)
      gated.set(unit, out)
    }
    return out
  }
  const units = () => input.units.map(gate) as unknown as U
  const brand = input.brand ?? NEUTRAL_BRAND
  const themes = checkThemes(input.themes ?? KIT_THEMES)
  const shell = Object.freeze({ sideNav: input.shell?.sideNav ?? KIT_SHELL.sideNav })
  checkUnitNamespaces(input.units)
  // Merged once: each key is in one unit's namespace, so no two units can share one.
  const notificationLinks: NotificationLinks = Object.freeze(
    Object.assign({}, ...input.units.map(unit => unit.notificationLinks ?? {}))
  )
  mergeNavBadges(input.navBadges, input.units)
  const navBadges = () => mergeNavBadges(input.navBadges, units())
  return Object.freeze({
    get units() {
      return units()
    },
    get nav() {
      return composeNav(
        input.nav,
        units().flatMap(u => u.nav ?? []),
        orgWords(brand.words).Organisation
      )
    },
    appNav: input.nav,
    quickLinks: input.quickLinks,
    settings: input.settings,
    brand,
    devAccounts: brandDevAccounts(brand),
    queryKeys,
    contracts: input.contracts,
    get navBadges() {
      return navBadges()
    },
    get userMenu() {
      return [...(input.userMenu ?? []), ...units().flatMap(u => u.userMenu ?? [])]
    },
    notificationLinks,
    themes,
    shell,
  })
}

/**
 * A unit's nav badge, nav rows or notification link outside its namespace, or a badge key two
 * sources declare.
 */
export class NavSourceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NavSourceError'
  }
}

/**
 * Every unit's badge keys and the cache keys of its badges and nav rows carry its id, so its
 * nudge refreshes only its own and a key can never answer for another unit's item. Checked once,
 * when the assembly is built.
 */
function checkUnitNamespaces(units: readonly KitUiUnit[]): void {
  for (const unit of units) {
    const problem = (what: string, name: string) => {
      const why = unitEntityProblem(unit.id, name)
      if (why) throw new NavSourceError(`the unit '${unit.id}': ${what} ${why}`)
    }
    // A root outside the unit (the kit's `agent-run`, another unit's) is refused with the rule
    // and the way to the same refresh: the unit's own entity, which its server nudges.
    const rootProblem = (what: string, root: unknown) => {
      const why = unitEntityProblem(unit.id, String(root))
      if (why)
        throw new NavSourceError(
          `the unit '${unit.id}': ${what} ${why}. A unit's query keys sit under its own roots, ` +
            `'${unit.id}:<name>', so only its own nudges refresh them; key the source on an ` +
            `entity of '${unit.id}' and nudge it from the server (\`ctx.nudge\`), or give the ` +
            `unit's agent runs a \`subject\` of that type, which the kit nudges at each state change`
        )
    }
    for (const [key, source] of Object.entries(unit.navBadges ?? {})) {
      problem('nav badge key', key)
      rootProblem(`nav badge '${key}' query key root`, source.queryKey[0])
    }
    for (const rows of navRowsSources(unit.nav ?? [])) {
      rootProblem('nav rows query key root', rows.queryKey[0])
    }
    const sectionIds = new Set<string>()
    for (const section of unit.sections ?? []) {
      const why = unitSlotProblem(section.slot)
      if (why)
        throw new NavSourceError(`the unit '${unit.id}': section '${section.id}' slot ${why}`)
      const edge = sectionEdgeProblem(unit, slotOwner(section.slot), units)
      if (edge)
        throw new NavSourceError(
          `the unit '${unit.id}': section '${section.id}' fills '${section.slot}', ${edge}`
        )
      if (sectionIds.has(section.id))
        throw new NavSourceError(`the unit '${unit.id}': section '${section.id}' is declared twice`)
      sectionIds.add(section.id)
    }
    for (const name of Object.keys(unit.chatCards ?? {})) {
      const why = unitChatCardProblem(unit.id, name)
      if (why) throw new NavSourceError(`the unit '${unit.id}': chat card ${why}`)
    }
    // A unit links its own notification types only, `<id>.…`: never the kit's or another unit's.
    for (const type of Object.keys(unit.notificationLinks ?? {})) {
      if (!type.startsWith(`${unit.id}.`) || type.length === unit.id.length + 1) {
        throw new NavSourceError(
          `the unit '${unit.id}': notification link '${type}' must start with '${unit.id}.'`
        )
      }
    }
  }
}

/**
 * Why `unit` may not fill a slot of `owner`, or null: a unit fills its own slots; a domain fills a
 * slot of a unit its UI `dependsOn` lists; a plugin never fills a domain's (it cannot know this
 * app's domains). A plugin filling a plugin's that is not installed is an empty slot, not an error.
 * The boundary check reads the same rule from source; this holds it whatever the source looks like.
 */
function sectionEdgeProblem(
  unit: KitUiUnit,
  owner: string,
  units: readonly KitUiUnit[]
): string | null {
  if (owner === unit.id) return null
  if (unit.kind === 'domain')
    return unit.dependsOn?.includes(owner)
      ? null
      : `a slot of '${owner}', which its defineDomainUi dependsOn does not list`
  return units.find(u => u.id === owner)?.kind === 'domain'
    ? `a slot of the domain '${owner}': a plugin never fills a domain's slot`
    : null
}

/** The kit's own badge keys (`NavBadgeKey`): resolved by `useNavBadges`, never declared. */
const KIT_BADGE_KEYS: readonly string[] = ['agentsAwaiting', 'knowledgeReview']

function mergeNavBadges(
  app: Readonly<Record<string, NavBadgeSource>> | undefined,
  units: readonly KitUiUnit[]
): Readonly<Record<string, NavBadgeSource>> {
  const out: Record<string, NavBadgeSource> = {}
  for (const key of Object.keys(app ?? {})) {
    if (KIT_BADGE_KEYS.includes(key)) throw new NavSourceError(`nav badge '${key}' is the kit's`)
  }
  Object.assign(out, app)
  for (const unit of units) {
    for (const [key, source] of Object.entries(unit.navBadges ?? {})) {
      if (key in out) throw new NavSourceError(`nav badge '${key}' is declared twice`)
      out[key] = source
    }
  }
  return out
}

/** `useKitUi()` with no `<KitUiProvider>` above it. */
export class KitUiMissingError extends Error {
  constructor() {
    super(
      'No UI assembly: mount `<KitUiProvider value={kitUi}>` (App.tsx does), or render with ' +
        '`renderWithProviders` from `@testkit/integration`, which mounts the app’s.'
    )
    this.name = 'KitUiMissingError'
  }
}

const KitUiContext = createContext<KitUi | null>(null)
const DevBuildContext = createContext(false)

/**
 * Mounts the app's assembly. `dev` says this is a development build: the app reads
 * `import.meta.env.DEV` where it mounts this (`App.tsx`) and passes it, because the kit's UI reads
 * no build variable. True lets kit screens show detail a production build hides (a caught error's
 * message); default false.
 */
export function KitUiProvider({
  value,
  dev = false,
  children,
}: {
  value: KitUi
  dev?: boolean
  children: ReactNode
}) {
  // A tab open across a deploy recovers rather than failing (`api/app-version.ts`).
  useEffect(() => installUpdateRecovery(), [])
  return (
    <KitUiContext.Provider value={value}>
      <DevBuildContext.Provider value={dev}>{children}</DevBuildContext.Provider>
    </KitUiContext.Provider>
  )
}

/**
 * The app's assembly. Throws `KitUiMissingError` with no provider: a nav or a unit list silently
 * empty would hide the bug.
 */
export function useKitUi(): KitUi {
  const kitUi = useContext(KitUiContext)
  if (!kitUi) throw new KitUiMissingError()
  return kitUi
}

/**
 * The app's brand, or a neutral one with no provider: a leaf component (a logo, a sign-in card) is
 * often rendered alone in a test.
 */
export function useBrand(): KitBrand {
  return useContext(KitUiContext)?.brand ?? NEUTRAL_BRAND
}

/** The app's word for an organisation in every form a screen writes (`display/words.ts`). */
export function useOrgWords(): OrgWords {
  const words = useBrand().words
  return useMemo(() => orgWords(words), [words])
}

/**
 * The app's themes, or the kit's default list with no provider: the switch is often rendered
 * alone (a test, an app's own sign-in header).
 */
export function useThemes(): readonly KitTheme[] {
  return useContext(KitUiContext)?.themes ?? KIT_THEMES
}

/**
 * The shell's layout, or the kit's (`KIT_SHELL`) with no provider: `Layout` is often rendered alone
 * in a test.
 */
export function useShell(): Readonly<Required<KitShell>> {
  return useContext(KitUiContext)?.shell ?? KIT_SHELL
}

/**
 * Is this a development build (`<KitUiProvider dev>`)? False with no provider: a leaf rendered
 * alone shows what production shows.
 */
export function useDevBuild(): boolean {
  return useContext(DevBuildContext)
}

// ---- Contracts ----------------------------------------------------------------------------------

/**
 * What the kit's UI parses with: the app's agent keys and every schema embedding them, its flag
 * keys and the flag contracts, and the realtime invalidation map — the members the app's units
 * open, which the kit cannot know. The app hands its whole contracts object; a reader takes the
 * slice it needs (`KitContractsSlice<'agents'>`), `units` always included.
 */
export type UiContracts = KitContractsSlice<'agents' | 'features' | 'realtime' | 'roles'>

/**
 * The app's contracts. Throws `KitUiMissingError` with no provider, as `useKitUi` does: parsing
 * with the kit's own members would refuse every plugin's and domain's agent and flag without a
 * word about why.
 */
export function useContracts(): UiContracts {
  return useKitUi().contracts
}
