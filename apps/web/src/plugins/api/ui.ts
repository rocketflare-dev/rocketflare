/**
 * The COMPONENTS half of the UI kit — for a plugin's PAGES, never for its `ui/index.ts`.
 *
 * `./ui-wiring` is what the UI entry may import, because that file ships in the main bundle for
 * every reader. This module is what a lazy PAGE imports, because a page ships in its own chunk and
 * only for the people who open it. `uiEntryIssues` in `packages/kit-testkit/src/fixtures/plugins.ts` enforces the line.
 *
 * **This file is the APP's (shell), over the plugin SDK** (`@rocketflare/kit-sdk/ui-kit`, whose
 * members it re-exports one by one, unchanged), as `./index.ts` is on the server. What is written
 * here reads the app's UI assembly (`ui/kit.ts`) and is DEPRECATED: `uiExtensions` and
 * `uiExtensionSources` over its units (their forms are the hooks `useUiExtensions(key)` and
 * `useUiExtensionSources(key)`, over the mounted app), and `navigationEntries` defaulting to its
 * nav, links and tabs (its form is `useNavigationEntries()`).
 *
 * Named re-exports, not `export *`: a plugin module evaluated inside an import cycle sees only what
 * is bound when it runs, and a star re-export binds nothing until the whole module has loaded.
 */

// ---- The SDK's members, re-exported --------------------------------------------------------------

export type {
  AccessPickerProps,
  ApiRequestOptions,
  Breadcrumb,
  ChatCardProps,
  DocumentCardProps,
  DocumentLinkProps,
  ModalProps,
  NavGuard,
  NavigationChecks,
  NavigationEntry,
  NavigationSources,
  ProvenanceProps,
  ProvenanceSource,
  ProvenanceWork,
  TabConfig,
  Toast,
  ToastType,
  UnitSectionProps,
  VisibilityModalProps,
} from '@rocketflare/kit-sdk/ui-kit'
export {
  AccessBadge,
  AccessPicker,
  AlertModal,
  ApiError,
  api,
  Breadcrumbs,
  ConfirmModal,
  DocumentCard,
  DocumentLink,
  documentLinkProps,
  EmptyState,
  EmptyStateCard,
  FieldError,
  fieldErrorFor,
  formatBytes,
  formatDate,
  formatDateTime,
  formatDuration,
  initials,
  LoadingIndicator,
  LogoMark,
  MarkdownImageLink,
  Modal,
  notifyUnauthorized,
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
  SideNav,
  SkeletonRows,
  setUnauthorizedHandler,
  showToast,
  sourceFromCard,
  sourceFromCitation,
  sourceFromFact,
  sourceTypeIcon,
  ToastContainer,
  timeAgo,
  UNLABELLED_NAV_GROUP,
  UnitSections,
  URLTabs,
  useAuth,
  useFeature,
  useGroups,
  useGroupTypes,
  useMyGroups,
  useNavigationEntries,
  usePermissions,
  useTenancyMode,
  useToastStore,
  useUiExtensionSources,
  useUiExtensions,
  VisibilityModal,
} from '@rocketflare/kit-sdk/ui-kit'

// ---- What reads the app's assembly ------------------------------------------------------------------

import {
  uiExtensionSourcesOf,
  uiExtensionsOf,
} from '@rocketflare/kit-ui/components/plugins/plugin-extensions'
import {
  type NavigationChecks,
  type NavigationEntry,
  type NavigationSources,
  type NavigationUnit,
  navigationEntries as navigationEntriesOf,
} from '@rocketflare/kit-ui/hooks/useNavigationEntries'
import { kitUi } from '../../ui/kit'

/**
 * Every unit's `UiPlugin.extensions[key]` (the installed plugins in barrel order, then the app's
 * domains), unparsed — the plugin owning the key narrows them.
 *
 * @deprecated Use `useUiExtensions(key)` from `@rocketflare/kit-sdk/ui-kit`: the same entries, from
 * the mounted app, read where the component renders.
 */
export function uiExtensions(key: string): readonly unknown[] {
  return uiExtensionsOf(kitUi.units, key)
}

/**
 * Which units contributed under a key — for the error message when one of them does not parse.
 *
 * @deprecated Use `useUiExtensionSources(key)` from `@rocketflare/kit-sdk/ui-kit`: the same ids, from
 * the mounted app.
 */
export function uiExtensionSources(key: string): readonly string[] {
  return uiExtensionSourcesOf(kitUi.units, key)
}

/**
 * The navigation list, pure: the units and the checks are passed in. The kit's entries (the app's
 * nav, its core settings tabs and quick links) come from the app's assembly unless `sources` names
 * others.
 *
 * @deprecated Use `useNavigationEntries()` from `@rocketflare/kit-sdk/ui-kit`: the list for the
 * signed-in reader, from the mounted app.
 */
export function navigationEntries(
  plugins: readonly NavigationUnit[],
  checks: NavigationChecks,
  sources: NavigationSources = {
    nav: kitUi.appNav,
    quickLinks: kitUi.quickLinks,
    settings: kitUi.settings,
  }
): NavigationEntry[] {
  return navigationEntriesOf(plugins, checks, sources)
}
