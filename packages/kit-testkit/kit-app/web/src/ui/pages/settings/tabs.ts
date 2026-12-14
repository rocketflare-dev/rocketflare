// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/pages/settings/tabs.ts`. Do not edit: it is written from the kit's own file.
/**
 * The core `/settings?tab=` tabs as data: id, label, icon and the guard each needs on top of the
 * page's own guard. `SettingsLayout` renders them (pairing each id with its component), and the
 * assembly (`ui/kit.ts`, `settings`) hands them to `useNavigationEntries`, which lists them as
 * destinations, so a tab can never be offered to someone the page would not show it to. Order is
 * the order on screen.
 */
import {
  ChartBarIcon,
  Cog6ToothIcon,
  CpuChipIcon,
  DocumentTextIcon,
  KeyIcon,
  LinkIcon,
  PuzzlePieceIcon,
  RectangleGroupIcon,
  SparklesIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline'
import type { SettingsTabInfo } from '@rocketflare/kit-ui/kit-ui'
import { SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'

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
  { id: 'general', label: 'General', icon: Cog6ToothIcon, keywords: ['organisation', 'name'] },
  {
    id: 'people',
    label: 'People',
    icon: UserGroupIcon,
    keywords: ['members', 'invite', 'invitations', 'roles'],
  },
  {
    id: 'groups',
    label: 'Groups',
    icon: RectangleGroupIcon,
    guard: { action: 'manage', subject: 'Group' },
    keywords: ['teams'],
  },
  {
    id: 'domains',
    label: 'Domains',
    icon: PuzzlePieceIcon,
    guard: { action: 'manage', subject: 'Group' },
    keywords: ['domain access', 'grants', 'departments', 'plugins', 'roles'],
  },
  { id: 'api-keys', label: 'API keys', icon: KeyIcon, keywords: ['tokens', 'cli'] },
  { id: 'ai', label: 'AI', icon: SparklesIcon, keywords: ['providers', 'models', 'keys'] },
  { id: 'prompts', label: 'Prompts', icon: DocumentTextIcon, keywords: ['system prompt'] },
  {
    id: 'agent-models',
    label: 'Agent models',
    icon: CpuChipIcon,
    guard: { action: 'manage', subject: 'AiConfig' },
  },
  {
    id: 'usage',
    label: 'Usage',
    icon: ChartBarIcon,
    guard: { action: 'manage', subject: 'AiConfig' },
    keywords: ['cost', 'tokens', 'spend'],
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: LinkIcon,
    // The deployment ships it (the flag), and the reader may change it (owners and admins).
    guard: [{ feature: 'mcp' }, { action: 'manage', subject: 'McpSettings' }],
    keywords: ['claude', 'chatgpt', 'connectors', 'model context protocol', 'clients'],
  },
]
