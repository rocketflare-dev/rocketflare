/**
 * The WIRING half of the UI kit — the only host module a plugin's `ui/index.ts` may import.
 *
 * **That file ships in the MAIN bundle, for every reader, including the ones who never open the
 * plugin.** `App.tsx` and `SideNav` import the barrel that imports it, so anything it pulls in at
 * runtime is in everybody's first download. So this half is types, one tiny helper and one hook —
 * the vocabulary a nav item and a route need and nothing else, and `withPages`, which a plugin's
 * scaffold `ui.ts` calls to attach its pages to the engine's UI half (`./assembly`).
 *
 * The components half is `./ui`, and a plugin's UI ENTRY must not import it: components are for
 * PAGES, which arrive as `lazy(() => import(...))` and live in their own chunk. This is not new
 * policy — `uiEntryIssues` in `packages/kit-testkit/src/fixtures/plugins.ts` has always drawn exactly this line; what
 * is new is that there is now one module on each side of it, so the line is a place rather than a
 * rule you have to remember.
 *
 * One const per feature, used by the route AND its nav item, is the pattern: a link can then never
 * point at a page its reader cannot open. And a flag is spelled `{ feature }`, never
 * `{ action: 'access', subject: 'Feature:x' }` — a global admin's `manage all` satisfies the CASL
 * form, which would show them a nav item whose routes the server 404s.
 */

/**
 * A unit's own form for one of its agents (`agentForms`): the draft, the schema whose output is
 * posted as the run's input, and the component. Types only: the component itself belongs in a lazy
 * module, as a page does.
 */
export type {
  AgentForm,
  AgentFormProps,
} from '@rocketflare/kit-ui/components/agents/forms/types'
/** A unit's typed output view for one of its agents (`agentOutputs`), types only as above. */
export type {
  AgentOutput,
  AgentOutputProps,
} from '@rocketflare/kit-ui/components/agents/outputs/types'
export type {
  ChatCardContext,
  ChatCardProps,
  ChatCards,
  QuickLink,
  UnitSection,
  UnitSectionProps,
} from '@rocketflare/kit-ui/components/plugins/plugin-slots'
export type { TabConfig } from '@rocketflare/kit-ui/components/shared'
export type { NavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
export { isGuardList, useNavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
export { featureGuard } from '@rocketflare/kit-ui/navigation/feature-guards'
export type {
  NavBadgeTone,
  NavConfig,
  NavDrillItem,
  NavGroup,
  NavGroupAction,
  NavItem,
  NavLinkItem,
  NavNestedItem,
  NavRow,
  NavRowsDrill,
  NavRowsSource,
} from '@rocketflare/kit-ui/navigation/nav-config'
export type { PluginPages } from './assembly'
export { withPages } from './assembly'
export { defineDomainUi } from './domain'
export type {
  AnyUiDomain,
  AnyUiPlugin,
  DomainUiDefinition,
  NavBadgeSource,
  PluginHeaderItem,
  PluginHeaderPlacement,
  PluginHomeCard,
  PluginNavGroup,
  PluginRoute,
  PluginRouteTier,
  PluginSettingsTab,
  UiDomain,
  UiPlugin,
  UiUnit,
  UserMenuLink,
} from './plugin-types'
