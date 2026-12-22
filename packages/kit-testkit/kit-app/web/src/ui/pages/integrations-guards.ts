// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/pages/integrations-guards.ts`. Do not edit: it is written from the kit's own file.
/**
 * Who sees the integrations screens, as data an app can change: the deployment ships the
 * `integrations` feature AND the role matrix lets the reader act (`Integration` for the
 * organisation's installations, `IntegrationConnection` for connections). Never a role name: an app
 * that moves those cells in `kitRoles` (`withCells`) moves these screens with them. A leaf module,
 * like `settings/tabs.ts`, because the assembly imports it eagerly.
 */
import type { NavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'

/** Settings → Integrations: the organisation's accounts. */
export const INTEGRATIONS_SETTINGS_GUARD: NavGuard = [
  { feature: 'integrations' },
  { action: 'manage', subject: 'Integration' },
]

/** My connections: the reader's own accounts (a member's cell is conditional on their own rows). */
export const MY_CONNECTIONS_GUARD: NavGuard = [
  { feature: 'integrations' },
  { action: 'manage', subject: 'IntegrationConnection' },
]

/** Admin → Integrations: a global admin's counts, where the deployment ships the feature. */
export const ADMIN_INTEGRATIONS_GUARD: NavGuard = [{ feature: 'integrations' }, 'globalAdmin']

export const MY_CONNECTIONS_PATH = '/my-connections'
export const INTEGRATIONS_SETTINGS_PATH = '/settings/integrations'

/** One integration's page in Settings: its card, and its unit's own settings below it. */
export const integrationSettingsPath = (integrationId: string) =>
  `${INTEGRATIONS_SETTINGS_PATH}/${encodeURIComponent(integrationId)}`

/** The settings tab an integration's page is, in `/settings?tab=`. */
export const integrationTabId = (integrationId: string) => `integration-${integrationId}`

/** Settings → AI tool connections: the organisation's rule over them, and where one is added. */
export const MCP_OVERVIEW_TAB = 'ai-tools'

/** One AI tool connection's page in Settings: its card, and its tools. */
export const mcpServerTabId = (slug: string) => `ai-tool-${slug}`
export const mcpServerSettingsPath = (slug: string) =>
  `/settings?tab=${encodeURIComponent(mcpServerTabId(slug))}`
