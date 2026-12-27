// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/pages/settings/tabs.ts`. Do not edit: it is written from the kit's own file.
/**
 * The core `/settings?tab=` tabs as data: id, label, icon and the guard each needs on top of the
 * page's own guard. `SettingsLayout` renders them (pairing each id with its component), and the
 * assembly (`ui/kit.ts`, `settings`) hands them to `useNavigationEntries`, which lists them as
 * destinations, so a tab can never be offered to someone the page would not show it to. Order is
 * the order on screen; `group` is the heading each sits under in the settings nav.
 */
import {
  AdjustmentsHorizontalIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  KeyIcon,
  LinkIcon,
  PuzzlePieceIcon,
  RectangleGroupIcon,
  SparklesIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline'
import { orgWords } from '@rocketflare/kit-ui/display/words'
import type { SettingsTabInfo } from '@rocketflare/kit-ui/kit-ui'
import { SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'
import { BRAND } from '../../../brand'

export type { SettingsTabInfo } from '@rocketflare/kit-ui/kit-ui'
export { settingsTabPath } from '@rocketflare/kit-ui/navigation/settings-path'

export type CoreSettingsTabId =
  | 'general'
  | 'people'
  | 'groups'
  | 'domains'
  | 'api-keys'
  | 'ai'
  | 'prompts'
  | 'agent-models'
  | 'usage'
  | 'mcp'

/** Who may open the page at all: the route's own guard (`App.tsx`), and the nav item's. */
export const SETTINGS_PAGE_GUARD = SETTINGS_GUARD

export const CORE_SETTINGS_TABS: readonly SettingsTabInfo<CoreSettingsTabId>[] = [
  {
    id: 'general',
    group: 'Workspace',
    label: 'General',
    icon: Cog6ToothIcon,
    keywords: [...new Set(['organisation', orgWords(BRAND.words).organisation]), 'name'],
  },
  {
    id: 'people',
    group: 'People and access',
    label: 'People',
    icon: UserGroupIcon,
    keywords: ['members', 'invite', 'invitations', 'roles'],
  },
  {
    id: 'groups',
    group: 'People and access',
    label: 'Groups',
    icon: RectangleGroupIcon,
    guard: { action: 'manage', subject: 'Group' },
    keywords: ['teams'],
  },
  {
    id: 'domains',
    group: 'People and access',
    label: 'Domains',
    icon: PuzzlePieceIcon,
    guard: { action: 'manage', subject: 'Group' },
    keywords: ['domain access', 'grants', 'departments', 'plugins', 'roles'],
  },
  {
    id: 'ai',
    group: 'AI',
    label: 'Providers',
    icon: SparklesIcon,
    keywords: ['ai', 'models', 'keys'],
  },
  {
    id: 'agent-models',
    group: 'AI',
    label: 'Agent models',
    icon: AdjustmentsHorizontalIcon,
    guard: { action: 'manage', subject: 'AiConfig' },
  },
  {
    id: 'prompts',
    group: 'AI',
    label: 'Prompts',
    icon: DocumentTextIcon,
    keywords: ['system prompt'],
  },
  {
    id: 'usage',
    group: 'AI',
    label: 'Usage',
    icon: ChartBarIcon,
    guard: { action: 'manage', subject: 'AiConfig' },
    keywords: ['cost', 'tokens', 'spend'],
  },
  {
    id: 'mcp',
    // AI clients (Claude, ChatGPT) connecting to this app: it opens the Integrations group, after
    // AI tool connections, which is the other way round (`SettingsLayout`).
    group: 'Integrations',
    label: 'MCP server',
    icon: LinkIcon,
    // The deployment ships it (the flag), and the reader may change it (owners and admins).
    guard: [{ feature: 'mcp' }, { action: 'manage', subject: 'McpSettings' }],
    keywords: ['claude', 'chatgpt', 'connectors', 'model context protocol', 'clients'],
  },
  {
    id: 'api-keys',
    group: 'Integrations',
    label: 'API keys',
    icon: KeyIcon,
    keywords: ['tokens', 'cli'],
  },
]
