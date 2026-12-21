/**
 * The COMPONENTS half of the UI kit — for a plugin's PAGES, never for its `ui/index.ts`.
 *
 * The split is the whole design. `./ui-wiring` is what the UI entry may import, because that file
 * ships in the main bundle for every reader. This module is what a lazy PAGE imports, because a
 * page ships in its own chunk and only for the people who open it. `uiEntryIssues` in
 * `packages/kit-testkit/src/fixtures/plugins.ts` enforces the line.
 *
 * **Everything the core pages use is here on purpose.** All the exports of
 * `components/shared` are re-exported rather than a chosen subset, because the failure mode of a
 * short list is a plugin rebuilding `PaginationControls` or `ConfirmModal` slightly differently —
 * which looks subtly wrong on a page next to a core one, and is the sort of thing nobody files a
 * bug about.
 *
 * `showToast` is exported once, from here. It is reachable in core by two public paths
 * (`components/shared` and a re-export from `lib/api-client`), and two paths are how two call sites
 * of the same function come to look like two different functions. One path.
 */

import { type UiContracts, useContracts } from '@rocketflare/kit-ui/kit-ui'

export type { ApiRequestOptions } from '@rocketflare/kit-ui/api/api-client'
/** Every request goes through this: `credentials: 'include'`, the shared error envelope, and a
 * `schema` option that parses the response with the same contract the server validated with. */
export {
  ApiError,
  api,
  // A plugin embedding a third-party client with its OWN TanStack Query instance never
  // reaches the app's global QueryCache.onError, so a 401 there would be silent. These two
  // are how it routes one back into the app's single sign-out path.
  notifyUnauthorized,
  setUnauthorizedHandler,
} from '@rocketflare/kit-ui/api/api-client'
/**
 * True once a newer build is serving than the one this tab runs (`docs/CONCEPTS.md` §7, "Deploy
 * skew"): the flag `UpdateBanner` reads, for a shell that says it its own way.
 */
export { useAppStale } from '@rocketflare/kit-ui/api/app-version'
/**
 * Markdown as the kit's chat and agent pages render it (headings, lists, code, tables, and a
 * document link as a card), for a unit's agent output view or a page showing model prose.
 */
export { Markdown } from '@rocketflare/kit-ui/components/chat/Markdown'
/**
 * The UI half of the cross-unit registries (`UiPlugin.extensions`), mirroring `extensions(ctx,
 * key)` on the server: every unit's entries under a key, from the mounted app (the installed
 * plugins in barrel order, then the app's domains), unparsed: the unit owning the key narrows
 * them, and names the contributors of what does not parse from `useUiExtensionSources(key)`.
 */
export {
  useUiExtensionSources,
  useUiExtensions,
} from '@rocketflare/kit-ui/components/plugins/plugin-extensions'
/**
 * A named slot on a unit's page that other units fill (`UiPlugin.sections`): the host renders
 * `<UnitSections slot="<its id>.<name>" recordType recordId />`; a section receives
 * `UnitSectionProps` (the slot and the record's type and id, never the record).
 */
export type {
  ChatCardContext,
  ChatCardProps,
  UnitSectionProps,
} from '@rocketflare/kit-ui/components/plugins/plugin-slots'
export { UnitSections } from '@rocketflare/kit-ui/components/plugins/UnitSections'
export type {
  AccessPickerProps,
  AvatarPerson,
  AvatarStackProps,
  Breadcrumb,
  DocumentCardProps,
  DocumentLinkProps,
  ModalProps,
  ProvenanceProps,
  ProvenanceSource,
  ProvenanceWork,
  TabConfig,
  Toast,
  ToastAction,
  ToastOptions,
  ToastType,
  VisibilityModalProps,
} from '@rocketflare/kit-ui/components/shared'
// The `components/shared` exports, whole.
export {
  AccessBadge,
  AccessPicker,
  AlertModal,
  Avatar,
  AvatarStack,
  Breadcrumbs,
  ConfirmModal,
  DocumentCard,
  DocumentLink,
  documentLinkProps,
  EmptyState,
  EmptyStateCard,
  FieldError,
  fieldErrorFor,
  LogoMark,
  MarkdownImageLink,
  Modal,
  PageHeader,
  PaginationControls,
  Provenance,
  ProvenanceLink,
  ProvenanceQuote,
  passagesLabel,
  SearchInput,
  SectionPanel,
  SectionPanelSkeleton,
  SettingInput,
  SettingRow,
  SettingToggle,
  SkeletonRows,
  showToast,
  sourceFromCard,
  sourceFromCitation,
  sourceFromFact,
  sourceTypeIcon,
  ToastContainer,
  URLTabs,
  useToastStore,
  VisibilityModal,
} from '@rocketflare/kit-ui/components/shared'
/**
 * The spinner. It sits OUTSIDE `components/shared`, so it is re-exported from the shared barrel
 * and from here.
 */
export { LoadingIndicator } from '@rocketflare/kit-ui/components/shell/LoadingIndicator'
/**
 * The core sidebar, for a plugin's own nav TEST.
 *
 * It is here rather than in `./ui-wiring` because it RENDERS — the wiring half must stay weightless,
 * and a plugin's `ui/index.ts` has no business importing a component. What needs it is the test that
 * proves a plugin's nav item obeys the core guards: a test written against a re-implementation of
 * the guard logic hides precisely the bug it is meant to catch. Driving the real `SideNav` is the whole value; anything that re-derives what
 * it does is worthless.
 */
export { default as SideNav } from '@rocketflare/kit-ui/components/shell/SideNav'
/**
 * The new-version bar the kit's `Layout` shows above its top bar once a newer build is serving.
 * A domain or plugin that renders a shell of its own in place of `Layout` mounts it there.
 */
export { UpdateBanner } from '@rocketflare/kit-ui/components/shell/UpdateBanner'
export {
  formatBytes,
  formatDate,
  formatDateTime,
  formatDuration,
  initials,
  timeAgo,
} from '@rocketflare/kit-ui/display/format'
/** Who is signed in, what they may do, and which groups they are in. */
export { useAuth, useTenancyMode } from '@rocketflare/kit-ui/hooks/useAuth'
/**
 * An agent's citations (`{ documentId, title }`) as `Provenance` sources, each filled in from its
 * document's cached card: what an output view hands `Provenance`.
 */
export { type Citation, useCitationSources } from '@rocketflare/kit-ui/hooks/useCitationSources'
export { useGroups, useGroupTypes, useMyGroups } from '@rocketflare/kit-ui/hooks/useGroups'
/**
 * Every destination the reader may open — the composed side nav, the settings tabs (core and
 * plugin) and the Home quick links — each already filtered by `useNavGuard`. For a "go to"
 * surface.
 */
export type {
  NavigationChecks,
  NavigationEntry,
  NavigationSources,
} from '@rocketflare/kit-ui/hooks/useNavigationEntries'
export {
  UNLABELLED_NAV_GROUP,
  useNavigationEntries,
} from '@rocketflare/kit-ui/hooks/useNavigationEntries'
export { useFeature, usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
/**
 * The app's roles as a page needs them: the label of a stored role key (an added role's included;
 * a role the app no longer has reads as its key), and the app's role contracts — every role with
 * its rank and label, and the schemas of what an invitation (`assignableRoleSchema`) or an identity
 * provider (`idpRoleSchema`) may give. A page offering a role picks from these, never from a list of
 * the kit's role names: an app adds roles (`.claude/skills/rf-how-do-i/roles.md` §5).
 */
export { useRoleLabel } from '@rocketflare/kit-ui/hooks/useRoleLabel'
export function useRoleContracts(): UiContracts['roles'] {
  return useContracts().roles
}
/**
 * The app's agent contracts, composed over every unit's agent keys: what a page parses an agent
 * run with (`agentRunSchema`, `agentRunWithEventsSchema`, `createAgentRunResponseSchema`, …) when
 * it calls the kit's `/api/agents/runs` routes itself. A plugin cannot import the app's composed
 * schemas; its types (`AgentRun`, `AgentRunWithEvents`) are the registered app's, from
 * `@rocketflare/kit-contracts/registry/agents`.
 */
export function useAgentContracts(): UiContracts['agents'] {
  return useContracts().agents
}
/** A page may also want the wiring vocabulary — a guard on a sub-route, say. */
export type { NavGuard } from './ui-wiring'
