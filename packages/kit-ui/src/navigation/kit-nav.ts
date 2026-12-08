/**
 * The kit's nav items, by id, and the guards of the kit pages they open.
 *
 * An app's nav (`ui/nav.ts`) is built from these: it orders, groups, hides or relabels them
 * (`{ ...KIT_NAV.chat, label: 'Ask' }`) without editing a kit file, and adds its own items beside
 * them. Each item carries its page's guard by name, and the app's route table (`App.tsx`) guards
 * the page with the SAME const, so a relabelled or moved item still opens exactly where its page
 * does. Cosmetic, like every `NavGuard`: the server enforces.
 */
import {
  BookOpenIcon,
  ChatBubbleLeftRightIcon,
  ClockIcon,
  Cog6ToothIcon,
  CpuChipIcon,
  HomeIcon,
  MagnifyingGlassIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import type { NavGuard } from '../hooks/useNavGuard'
import type { NavLinkItem } from './nav-config'

/** Chat: every role may chat (ownership is the route's userId filter). */
export const CHAT_GUARD = { action: 'read', subject: 'Conversation' } as const satisfies NavGuard
/** The agents list, an agent, all runs and a run: members see their own runs. */
export const AGENTS_GUARD = { action: 'read', subject: 'AgentRun' } as const satisfies NavGuard
/** Knowledge: the list, a document and search. Tenant-shared; every member may read and search. */
export const KNOWLEDGE_GUARD = { action: 'read', subject: 'Document' } as const satisfies NavGuard
/** `/settings`: owners, admins, support and global admins; each tab may gate further. */
export const SETTINGS_GUARD = 'admin' as const satisfies NavGuard
/** `/activity`, the audit log: the cell `listActivity` asks (owner, admin, support by default). */
export const ACTIVITY_GUARD = {
  action: 'read',
  subject: 'ActivityEvent',
} as const satisfies NavGuard
/** `/admin/*`, reachable with no organisation. */
export const ADMIN_GUARD = 'globalAdmin' as const satisfies NavGuard

/** The ids of the kit's nav items. */
export type KitNavId =
  | 'home'
  | 'chat'
  | 'agents'
  | 'knowledge'
  | 'search'
  | 'settings'
  | 'activity'
  | 'admin'

/**
 * The kit's nav items. Profile and Notifications are not here: they live in the header's
 * `UserMenu`.
 */
export const KIT_NAV: Readonly<Record<KitNavId, NavLinkItem>> = Object.freeze({
  home: { to: '/', label: 'Home', icon: HomeIcon },
  chat: { to: '/chat', label: 'Chat', icon: ChatBubbleLeftRightIcon, guard: CHAT_GUARD },
  // The badge counts the asks waiting on THIS person and is fed by a nudge, never a poll. It is
  // warning-toned because a parked agent is blocked until somebody answers.
  agents: {
    to: '/agents',
    label: 'Agents',
    icon: CpuChipIcon,
    guard: AGENTS_GUARD,
    badgeKey: 'agentsAwaiting',
    badgeTone: 'warning',
  },
  // With knowledge facts on, the badge counts the facts and possible matches waiting on THIS
  // person.
  knowledge: {
    to: '/documents',
    label: 'Knowledge',
    icon: BookOpenIcon,
    guard: KNOWLEDGE_GUARD,
    badgeKey: 'knowledgeReview',
    badgeTone: 'warning',
  },
  search: { to: '/search', label: 'Search', icon: MagnifyingGlassIcon, guard: KNOWLEDGE_GUARD },
  settings: { to: '/settings', label: 'Settings', icon: Cog6ToothIcon, guard: SETTINGS_GUARD },
  activity: { to: '/activity', label: 'Activity', icon: ClockIcon, guard: ACTIVITY_GUARD },
  admin: { to: '/admin', label: 'Admin', icon: ShieldCheckIcon, guard: ADMIN_GUARD },
})
