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
  BookOpenIcon,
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
import { orgWords } from '@rocketflare/kit-ui/display/words'
import type { SettingsTabInfo } from '@rocketflare/kit-ui/kit-ui'
import { AGENTS_GUARD, SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'
import { BRAND } from '../../../brand'

export type { SettingsTabInfo } from '@rocketflare/kit-ui/kit-ui'
export { settingsTabPath } from '@rocketflare/kit-ui/navigation/settings-path'

/**
 * Sections that are pages with addresses of their own, shown inside the settings frame: the address
 * stays, so notifications and links still work.
 */
export const PAGE_TAB_PATHS = { agents: '/agents' } as const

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
  | 'knowledge'
  | 'agents'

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
    id: 'agents',
    group: 'AI',
    label: 'Agents',
    icon: CpuChipIcon,
    guard: AGENTS_GUARD,
    keywords: ['runs'],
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
    // A group of its own, which a unit's tab may join by name (`group: 'Knowledge'`).
    id: 'knowledge',
    group: 'Knowledge',
    label: 'Facts',
    icon: BookOpenIcon,
    // Off in Admin, there is nothing here to decide.
    guard: [{ featureOffered: 'knowledge-facts' }, { action: 'manage', subject: 'AiConfig' }],
    keywords: ['knowledge', 'documents', 'extraction', 'cost'],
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
