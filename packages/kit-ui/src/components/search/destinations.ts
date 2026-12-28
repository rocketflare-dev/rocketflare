/**
 * What the search box finds without a request: the pages a reader may open and the commands, ranked
 * in the browser as they type. Pure.
 *
 * A command is a page to land on with a verb for a name ("New chat"). The kit's are here; a unit adds
 * its own as plain data under the UI extension `search.commands`, each called `<unit id>:<name>`.
 */
import { isSameOriginPath } from '@rocketflare/kit-contracts/identity/auth'
import { z } from 'zod'
import type { NavGuard } from '../../hooks/useNavGuard'
import type { NavigationEntry } from '../../hooks/useNavigationEntries'
import { CHAT_GUARD, KNOWLEDGE_GUARD, SETTINGS_GUARD } from '../../navigation/kit-nav'
import { settingsTabPath } from '../../navigation/settings-path'
import { SEARCH_PATH } from './shortcut'

/** The UI extension key a unit lists its commands under. */
export const SEARCH_COMMANDS_EXTENSION = 'search.commands'

export interface SearchCommand {
  /** `<unit id>:<name>`. */
  id: string
  /** What it does, verb first. */
  label: string
  /** Where it lands, on this app. */
  to: string
  /** Other words that should find it. */
  keywords?: readonly string[]
  /** Who is offered it: the guard of the page it lands on, and of what is done there. */
  guard?: NavGuard
}

export interface Destination {
  id: string
  label: string
  to: string
  /** Where it lives ("Settings"); none for a command. */
  detail?: string
  keywords?: readonly string[]
}

export const KIT_SEARCH_COMMANDS: readonly SearchCommand[] = [
  {
    id: 'kit:new-chat',
    label: 'New chat',
    to: '/chat',
    keywords: ['conversation', 'ask'],
    guard: CHAT_GUARD,
  },
  {
    id: 'kit:invite-people',
    label: 'Invite people',
    to: settingsTabPath('people'),
    keywords: ['members', 'invitation', 'team'],
    guard: [SETTINGS_GUARD, { action: 'manage', subject: 'TenantMember' }],
  },
  {
    id: 'kit:upload-document',
    label: 'Upload a document',
    to: '/documents?tab=file',
    keywords: ['knowledge', 'file'],
    guard: [KNOWLEDGE_GUARD, { action: 'create', subject: 'Document' }],
  },
  {
    id: 'kit:create-api-key',
    label: 'Create an API key',
    to: settingsTabPath('api-keys'),
    keywords: ['token', 'cli'],
    guard: SETTINGS_GUARD,
  },
]

const commandSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/, '<unit id>:<name>'),
  label: z.string().trim().min(1).max(60),
  to: z.string().refine(isSameOriginPath, 'a path on this app'),
  keywords: z.array(z.string()).optional(),
  guard: z.custom<NavGuard>().optional(),
})

/**
 * The commands units contributed, each behind its unit's own door. One that does not parse, repeats
 * an id or is not named for a contributing unit is left out and said in `problems`: the box still
 * opens.
 */
export function readSearchCommands(
  entries: readonly unknown[],
  sources: readonly string[]
): { commands: SearchCommand[]; problems: string[] } {
  const commands = new Map<string, SearchCommand>()
  const problems: string[] = []
  for (const entry of entries) {
    const parsed = commandSchema.safeParse(entry)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      problems.push(`a command's ${issue?.path.join('.') || 'shape'} is wrong: ${issue?.message}`)
      continue
    }
    const { guard, ...command } = parsed.data
    const owner = command.id.split(':')[0] ?? ''
    if (!sources.includes(owner)) problems.push(`'${command.id}' is not named for its unit`)
    else if (commands.has(command.id)) problems.push(`two commands are called '${command.id}'`)
    else
      commands.set(command.id, {
        ...command,
        guard: guard === undefined ? { domain: owner } : [{ domain: owner }, guard],
      })
  }
  return { commands: [...commands.values()], problems }
}

/** The search page itself is no place to go from the search box. */
export const pageDestinations = (entries: readonly NavigationEntry[]): Destination[] =>
  entries
    .filter(e => e.to !== SEARCH_PATH)
    .map(e => ({
      id: e.id,
      label: e.label,
      to: e.to,
      // The heading of a nav group with no name says nothing about a page.
      ...(e.id.startsWith('settings:') && { detail: e.group }),
      ...(e.keywords && { keywords: e.keywords }),
    }))

/** How well `query` names `text`: all of it, its start, the start of a word, inside, letters in order. */
export function nameScore(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  const t = text.toLowerCase()
  if (!q || !t) return 0
  if (t === q) return 100
  if (t.startsWith(q)) return 80
  if (t.split(/[\s/›·:_-]+/).some(word => word.startsWith(q))) return 60
  if (q.length < 3) return 0
  if (t.includes(q)) return 40
  // Letters in order ("apk" for "API keys"), from the first letter: anywhere, it matches anything.
  if (q[0] !== t[0] || q.length > 6) return 0
  let at = 0
  for (const letter of q.replace(/\s+/g, '')) {
    at = t.indexOf(letter, at) + 1
    if (at === 0) return 0
  }
  return 20
}

/** The best `limit` for `query`, a tie kept in the order given. A keyword counts less than a name. */
export function rankDestinations(
  query: string,
  destinations: readonly Destination[],
  limit: number
): Destination[] {
  return destinations
    .map(d => ({
      d,
      score: Math.max(
        nameScore(query, d.label),
        ...(d.keywords ?? []).map(k => Math.min(nameScore(query, k), 60) * 0.8)
      ),
    }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(x => x.d)
}
