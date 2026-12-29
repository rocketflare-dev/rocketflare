/**
 * What the AI tool connection screens say (a remote MCP server an admin adds), as pure functions and
 * data, in plain words: no protocol, token, scope, endpoint or slug in any sentence a person reads
 * without opening Details. An app that words things differently passes its own words to the screens,
 * so changing the words never means editing a page. The rules themselves (the address, the name, how
 * the organisation's setting bears on a tool's choice) are the contracts', asked here, never copied.
 *
 * Each tool has one choice, as Claude's connectors do: Always allow, Needs approval or Off. The
 * organisation's setting sits over all of them: Off, "On, every tool asks first", or On.
 */
import {
  type IntegrationMcpAuth,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpServerTool,
  type IntegrationMcpSideEffects,
  type IntegrationMcpToolApproval,
  type IntegrationMcpToolProblem,
  type IntegrationOwnership,
  integrationMcpServerSlugSchema,
  type McpToolsCacheMinutes,
  publicHttpsUrlProblem,
} from '@rocketflare/kit-contracts/integrations'

/** The name of the whole feature, as the sidebar, the page and the buttons say it. */
export const MCP_TITLE = 'AI tool connections'
export const MCP_ADD_LABEL = 'Add an AI tool connection'
/** What one connection is, under its name in its header: "AI tool connection · acme.com". */
export const MCP_KIND_LABEL = 'AI tool connection'

/** The header's second line: what it is, and the service's own address, its host only. */
export function connectionKindLine(url: string): string {
  try {
    return `${MCP_KIND_LABEL} · ${new URL(url).hostname}`
  } catch {
    return MCP_KIND_LABEL
  }
}

/**
 * What each of the organisation's three choices is called, and one sentence on what it does. The
 * stored values keep their released names: `trusted_only` is "every tool asks first".
 */
export const MCP_POLICY_CHOICES: readonly {
  value: IntegrationMcpServerPolicy
  label: string
  help: string
}[] = [
  {
    value: 'off',
    label: 'Off',
    help: 'Agents use none of them, and none can be added.',
  },
  {
    value: 'trusted_only',
    label: 'On, every tool asks first',
    help: 'Agents ask a person before every use of a tool, even one set to Always allow.',
  },
  {
    value: 'any',
    label: 'On',
    help: 'Each tool works as you set it: Always allow, Needs approval or Off.',
  },
]

export function policyLabel(policy: IntegrationMcpServerPolicy): string {
  return MCP_POLICY_CHOICES.find(c => c.value === policy)?.label ?? policy
}

/** The note under the setting: why it exists, and that it starts off. */
export const MCP_POLICY_NOTE =
  'An AI tool connection lets agents use another service’s tools. Nothing is available until you choose here, and turning it off stops all of them at once.'

/** How long a service's list of tools is kept, as an admin chooses it. */
export const MCP_TOOLS_CACHE_LABEL = 'How long to keep each service’s list of tools'
export const MCP_TOOLS_CACHE_NOTE =
  'After this, the list is asked for again in the background, so a tool the service adds or changes can take that long to appear. Answers never wait for it.'
export const MCP_TOOLS_CACHE_CHOICES: readonly { value: McpToolsCacheMinutes; label: string }[] = [
  { value: 15, label: '15 minutes' },
  { value: 60, label: '1 hour' },
  { value: 360, label: '6 hours' },
  { value: 1440, label: '24 hours' },
]

/** Under the list while the setting is Off: how to add one. */
export function policyOffHint(): string {
  return `Choose “${policyLabel('trusted_only')}” or “${policyLabel('any')}” above to add one.`
}

/** A tool's one choice: what it is called, and one sentence on what it means. */
export const MCP_APPROVAL_CHOICES: readonly {
  value: IntegrationMcpToolApproval
  label: string
  help: string
}[] = [
  { value: 'allow', label: 'Always allow', help: 'Agents use it without asking anyone.' },
  { value: 'ask', label: 'Needs approval', help: 'Agents ask a person before each use.' },
  { value: 'off', label: 'Off', help: 'Agents never use it.' },
]

export function approvalLabel(approval: IntegrationMcpToolApproval): string {
  return MCP_APPROVAL_CHOICES.find(c => c.value === approval)?.label ?? approval
}

/** Puts a tool, or every tool, back to what the organisation chose. */
export const BACK_TO_ORGANISATION_LABEL = "Back to your organisation's setting"

/** What My connections says above a connection's tools. */
export const MY_TOOLS_HELP =
  'Your organisation chose how each tool starts. Choose for your own account as you like; a tool it turned off stays off.'

/**
 * A row in a person's own list says nothing while the tool follows the organisation's choice. An
 * icon shows only where they would otherwise miss something, saying these words on hover and focus.
 * This one sits beside a tool the organisation turned off: the person cannot turn it on.
 */
export const LOCKED_BY_ORGANISATION_WORDS =
  "Your organisation turned this tool off. You can't turn it on for your own account."

/** Beside a tool the person chose for: their own choice, and what the organisation chose. */
export function ownChoiceWords(floor: IntegrationMcpToolApproval): string {
  return `Your own choice. Your organisation chose ${approvalLabel(floor)}.`
}

/** The per-tool way back, naming what it goes back to. */
export function backToOrganisationWords(floor: IntegrationMcpToolApproval): string {
  return `${BACK_TO_ORGANISATION_LABEL}: ${approvalLabel(floor)}`
}

/** What the opened row says of the organisation's choice. */
export function organisationChoseSentence(floor: IntegrationMcpToolApproval): string {
  return `Your organisation chose ${approvalLabel(floor)}.`
}

/** What a group's choice says when its tools are not all set the same. */
export const MIXED_LABEL = 'Mixed'

/** The two groups of the picker, and the one for tools that can never be used. */
export const MCP_TOOL_GROUPS: Record<IntegrationMcpSideEffects | 'refused', string> = {
  read: 'Read-only tools',
  write: 'Tools that change things',
  refused: 'Cannot be used',
}

/** Turns the organisation's setting on from an integration's own page. */
export const TURN_ON_TOOLS_LABEL = `Turn on ${MCP_TITLE}`

/**
 * Over the tools of an integration that is on while the organisation's setting is Off: what that means,
 * then what turning it on does, or whom to ask.
 */
export function toolsTurnedOffWords(title: string): { what: string; turnOn: string; ask: string } {
  return {
    what: `Nobody can use ${title}’s tools yet, because ${MCP_TITLE} are off for your organisation.`,
    turnOn: `Turn them on and each tool works as it is set here. Any others your organisation added start working too. You can change it under ${MCP_TITLE}.`,
    ask: `Ask someone who manages ${MCP_TITLE} to turn them on.`,
  }
}

/**
 * The picker's note while the organisation's setting overrides a tool's own choice. Null when none
 * does. `personal`: the reader chooses for their own account, and the setting is not theirs to change.
 */
export function policyOverrideNote(
  policy: IntegrationMcpServerPolicy,
  personal = false
): string | null {
  if (policy === 'off' && personal) {
    return 'Your organisation has AI tool connections turned off, so agents use none of these tools. Ask an admin to turn them on.'
  }
  if (policy === 'off') {
    return 'AI tool connections are turned off, so agents use none of these tools. Change it under AI tool connections.'
  }
  if (policy === 'trusted_only') {
    return 'Every tool asks first: the organisation’s setting overrides Always allow.'
  }
  return null
}

/**
 * What the icon beside a tool set to Always allow says, on hover and focus, while the
 * organisation's setting makes every tool ask first.
 */
export const ASKS_ANYWAY_WORDS =
  'Asks first: the organisation’s setting makes every tool ask before it is used, even one set to Always allow.'

/** Beside a tool that starts at Always allow in chat only (`asksInRuns`). */
export const ASKS_IN_RUNS_WORDS =
  'An agent asks before each call. Choose Always allow again to let agents run it without asking.'

/** Beside a tool that starts by asking before some uses only (`asksSometimes`). */
export const ASKS_SOMETIMES_WORDS =
  'An agent asks before some uses only. Choose Needs approval to be asked every time.'

/** Over an integration's own tools: what Needs approval means for other apps, where nobody can be asked. */
export const ASKING_LEAVES_OTHER_APPS_WORDS =
  'A tool that needs approval is not available in other AI apps people connect to this one.'

/**
 * The confirmation before a tool that changes things, or a group of them, runs without asking.
 * `tool` is the tool's heading; null for the whole group of `count` tools. `reads`: they only read, and
 * are confirmed for the warning their author wrote.
 */
export function allowWritesWords(
  title: string,
  tool: string | null,
  count = 1,
  reads = false
): { title: string; message: string; confirm: string } {
  if (reads) {
    return {
      title: `Always allow ${tool ?? (count === 1 ? 'a tool' : `${count} tools`)}?`,
      message: `The AI could then use ${tool ?? (count === 1 ? 'it' : 'them')} in ${title} without asking anyone.`,
      confirm: 'Always allow',
    }
  }
  return tool
    ? {
        title: `Always allow ${tool}?`,
        message: `${tool} can change things. The AI could then change data in ${title} without asking anyone.`,
        confirm: 'Always allow',
      }
    : {
        title: `Always allow ${count === 1 ? 'a tool that changes' : `${count} tools that change`} things?`,
        message: `The AI could then change data in ${title} without asking anyone.`,
        confirm: 'Always allow',
      }
}

/** How a connection signs in, as the form and the card say it. */
export const MCP_AUTH_CHOICES: readonly {
  value: IntegrationMcpAuth['kind']
  label: string
  help: string
}[] = [
  { value: 'none', label: 'No sign-in', help: 'Anyone with the address can use it.' },
  { value: 'api_key', label: 'A key', help: 'You paste a secret key it gave you.' },
  {
    value: 'oauth2',
    label: 'Sign in with the service',
    help: 'You sign in on the service’s own page.',
  },
]

/** Whose account the connection uses, the most common first (the add form's default). */
export const MCP_OWNERSHIP_CHOICES: readonly {
  value: IntegrationOwnership
  label: string
}[] = [
  { value: 'user', label: 'Each person uses their own account' },
  { value: 'org', label: 'One account for everyone' },
  { value: 'both', label: 'Either' },
]

/** The address, checked as the server does, said plainly. Null when it is fine. */
export function addressProblemWords(value: string): string | null {
  const text = value.trim()
  if (!text) return 'Enter the address.'
  const problem = publicHttpsUrlProblem(text)
  if (problem === null) {
    return /[?#]/.test(text) ? 'Leave out everything after a ? or a #.' : null
  }
  if (problem === 'must be an https address') return 'Use an address that starts with https://'
  if (problem === 'must not name a port') return 'Leave out the number after the colon.'
  if (problem === 'must not carry a user name or password') {
    return 'Leave out any user name or password.'
  }
  if (problem.startsWith('must be a public address')) {
    return 'Use an address on the internet, not one inside a private network.'
  }
  return 'Enter the full address, starting with https://'
}

/** The edit form's warning, before a new address or sign-in is saved. */
export function editSignsOutSentence(title: string): string {
  return `Changing the address signs everyone out of ${title}. They connect again, and you choose its tools again.`
}

/** The name, checked as the server does, said plainly. Null when it is fine. */
export function titleProblemWords(title: string): string | null {
  const text = title.trim()
  if (!text) return 'Enter a name.'
  if (text.length > 120) return 'Use a shorter name.'
  return null
}

/** What agents will call the tools, from the name a person typed: lower case, dashes, 24 letters at most. */
export function nameToHandle(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[0-9-]+/, '')
    .slice(0, 24)
    .replace(/-+$/, '')
}

/** The short name, said plainly. Null when it is fine. */
export function nameProblemWords(name: string): string | null {
  const text = name.trim()
  if (!text) return 'Enter a short name.'
  const handle = nameToHandle(text)
  if (!handle) return 'Start the name with a letter.'
  const parsed = integrationMcpServerSlugSchema.safeParse(handle)
  if (!parsed.success) return 'Use a different name. That one is kept for the app.'
  return null
}

/** The line under the short name: how agents will name the tools, with an example. */
export function nameHelp(name: string): string {
  const handle = nameToHandle(name)
  return handle
    ? `This is how agents will name its tools, like ${handle}_search.`
    : 'This is how agents will name its tools. Use a short name, such as “acme”.'
}

/** What a tool does, in two words. */
export const EFFECT_LABELS: Record<IntegrationMcpSideEffects, string> = {
  read: 'Only reads',
  write: 'Can change things',
}

/** Why a tool cannot be offered, and what the admin can do about it. */
export const TOOL_PROBLEM_WORDS: Record<IntegrationMcpToolProblem, string> = {
  name_clash:
    'Another tool has almost the same name, so agents could not tell them apart. Neither can be offered.',
  schema_too_large: 'It asks for more details than agents can handle, so it cannot be offered.',
  schema_too_deep: 'Its form is too complicated for agents, so it cannot be offered.',
  schema_not_object: 'It does not describe what it needs in a way agents can use.',
  schema_unsupported: 'It asks for something agents cannot fill in, so it cannot be offered.',
}

/** A tool's heading: the service's title, else (or where it wrote a sentence there) its own name. */
export function toolHeading(tool: Pick<IntegrationMcpServerTool, 'title' | 'name'>): string {
  const title = tool.title?.trim()
  return title && !/[.!?]$/.test(title) ? title : tool.name
}

/** The line under a server's name when nothing is wrong: how many of its tools agents may use. */
export function offeredSentence(on: number, total: number, fetched: boolean): string {
  if (!fetched) return 'Check for new tools to see what it can do.'
  if (total === 0) return 'It has no tools to offer.'
  if (on === 0) return 'Every tool is off. Choose which ones agents may use below.'
  return `Agents may use ${on} of its ${total} tool${total === 1 ? '' : 's'}.`
}

/** Why the organisation's setting stops a connection from being used: only while it is Off. */
export function notAllowedSentence(): string {
  return 'AI tool connections are turned off, so agents cannot use this one. Change the setting under AI tool connections.'
}

/** @deprecated No replacement: a person may choose Always allow whatever the admin chose, short of Off. */
export const GROUP_ALLOW_NOT_YOURS_WORDS =
  'Your organisation decides which tools may run without asking.'

/** @deprecated No replacement: a person may choose Always allow whatever the admin chose, short of Off. */
export function looserThanOrganisationWords(floor: IntegrationMcpToolApproval): string {
  return `Your organisation chose ${approvalLabel(floor)}. You can make it stricter for your own account, not looser.`
}
