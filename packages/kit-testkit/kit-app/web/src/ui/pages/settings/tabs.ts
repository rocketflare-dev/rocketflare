// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/pages/settings/tabs.ts`. Do not edit: it is written from the kit's own file.
/**
 * The core `/settings?tab=` tabs as data: id, label, icon and the guard each needs on top of the
 * page's own guard. `SettingsLayout` renders them (pairing each id with its component), and the
 * assembly (`ui/kit.ts`, `settings`) hands them to `useNavigationEntries`, which lists them as
 * destinations, so a tab can never be offered to someone the page would not show it to. Order is
 * the order on screen; `group` is the heading each sits under in the settings nav.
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
  Squares2X2Icon,
  UserGroupIcon,
} from '@heroicons/react/24/outline'
import { orgWords } from '@rocketflare/kit-ui/display/words'
import type { SettingsTabInfo } from '@rocketflare/kit-ui/kit-ui'
import { SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'
import { BRAND } from '../../../brand'
import { INTEGRATIONS_SETTINGS_GUARD } from '../integrations-guards'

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
  | 'integrations'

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
    group: 'Workspace',
    label: 'People',
    icon: UserGroupIcon,
    keywords: ['members', 'invite', 'invitations', 'roles'],
  },
  {
    id: 'groups',
    group: 'Workspace',
    label: 'Groups',
    icon: RectangleGroupIcon,
    guard: { action: 'manage', subject: 'Group' },
    keywords: ['teams'],
  },
  {
    id: 'domains',
    group: 'Workspace',
    label: 'Domains',
    icon: PuzzlePieceIcon,
    guard: { action: 'manage', subject: 'Group' },
    keywords: ['domain access', 'grants', 'departments', 'plugins', 'roles'],
  },
  {
    id: 'api-keys',
    group: 'Workspace',
    label: 'API keys',
    icon: KeyIcon,
    keywords: ['tokens', 'cli'],
  },
  {
    id: 'ai',
    group: 'AI',
    label: 'AI',
    icon: SparklesIcon,
    keywords: ['providers', 'models', 'keys'],
  },
  {
    id: 'prompts',
    group: 'AI',
    label: 'Prompts',
    icon: DocumentTextIcon,
    keywords: ['system prompt'],
  },
  {
    id: 'agent-models',
    group: 'AI',
    label: 'Agent models',
    icon: CpuChipIcon,
    guard: { action: 'manage', subject: 'AiConfig' },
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
    group: 'Connections',
    label: 'MCP',
    icon: LinkIcon,
    // The deployment ships it (the flag), and the reader may change it (owners and admins).
    guard: [{ feature: 'mcp' }, { action: 'manage', subject: 'McpSettings' }],
    keywords: ['claude', 'chatgpt', 'connectors', 'model context protocol', 'clients'],
  },
  {
    id: 'integrations',
    group: 'Connections',
    label: 'Integrations',
    icon: Squares2X2Icon,
    // The deployment ships it (the flag), and the matrix lets the reader manage installations.
    guard: INTEGRATIONS_SETTINGS_GUARD,
    keywords: ['connect', 'accounts', 'calendar', 'email', 'services', 'apps'],
  },
]
