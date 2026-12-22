/**
 * What the AI tool connection screens say (a remote MCP server an admin adds), as pure functions and
 * data, in plain words: no protocol, token, scope, endpoint or slug in any sentence a person reads
 * without opening Details. An app that words things differently passes its own words to the screens,
 * so changing the words never means editing a page. The rules themselves (the address, the name, what
 * a policy admits) are the contracts', asked here, never copied.
 */
import {
  type IntegrationMcpAuth,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpServerTool,
  type IntegrationMcpSideEffects,
  type IntegrationMcpToolProblem,
  type IntegrationMcpTrust,
  type IntegrationOwnership,
  integrationMcpServerSlugSchema,
  mcpPolicyAdmits,
  publicHttpsUrlProblem,
} from '@rocketflare/kit-contracts/integrations'

export { mcpPolicyAdmits }

/** The name of the whole feature, as the sidebar, the page and the buttons say it. */
export const MCP_TITLE = 'AI tool connections'
export const MCP_ADD_LABEL = 'Add an AI tool connection'

/** What each of the organisation's three choices is called, and one sentence on what it does. */
export const MCP_POLICY_CHOICES: readonly {
  value: IntegrationMcpServerPolicy
  label: string
  help: string
}[] = [
  {
    value: 'off',
    label: 'Turned off',
    help: 'Agents use none of them, and none can be added.',
  },
  {
    value: 'trusted_only',
    label: 'Only those allowed to run without asking',
    help: 'You can add and use only the ones you have allowed to run without asking.',
  },
  {
    value: 'any',
    label: 'All',
    help: 'You can add and use any of them. Each still asks before every use unless you allow it not to.',
  },
]

/** The note under the setting: why it exists, and that it starts off. */
export const MCP_POLICY_NOTE =
  'An AI tool connection lets agents use another service’s tools. Nothing is available until you choose here, and turning it off stops all of them at once.'

/** The two plain choices of trust, with one sentence each. */
export const MCP_TRUST_CHOICES: readonly {
  value: IntegrationMcpTrust
  label: string
  help: string
}[] = [
  {
    value: 'untrusted',
    label: 'Ask before each use',
    help: 'An agent asks a person first, every time it uses one of its tools.',
  },
  {
    value: 'trusted',
    label: 'Allowed to run without asking',
    help: 'Tools that only read run on their own. Anything it does that changes data still asks first.',
  },
]

export function trustLabel(trust: IntegrationMcpTrust): string {
  return (MCP_TRUST_CHOICES.find(c => c.value === trust) as (typeof MCP_TRUST_CHOICES)[number])
    .label
}

/** The confirmation before the trust changes: what will be different, in a sentence. */
export function trustChangeWords(
  title: string,
  to: IntegrationMcpTrust
): { title: string; message: string; confirm: string } {
  return to === 'trusted'
    ? {
        title: `Let ${title} run without asking?`,
        message: `Agents will use the tools of ${title} that only read without asking a person first. Anything that changes data still asks first.`,
        confirm: 'Allow without asking',
      }
    : {
        title: `Ask before each use of ${title}?`,
        message: `Agents will ask a person before every use of a tool of ${title}.`,
        confirm: 'Ask before each use',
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

/** Whose account the connection uses. */
export const MCP_OWNERSHIP_CHOICES: readonly {
  value: IntegrationOwnership
  label: string
}[] = [
  { value: 'org', label: 'One account for everyone' },
  { value: 'user', label: 'Each person uses their own account' },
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

/** The small choice an admin makes over what the service says: `null` is "as the service says". */
export const EFFECT_CHOICES: readonly { value: IntegrationMcpSideEffects | ''; label: string }[] = [
  { value: '', label: 'As the service says' },
  { value: 'read', label: EFFECT_LABELS.read },
  { value: 'write', label: EFFECT_LABELS.write },
]

/** Why a tool cannot be offered, and what the admin can do about it. */
export const TOOL_PROBLEM_WORDS: Record<IntegrationMcpToolProblem, string> = {
  name_clash:
    'Another tool has almost the same name, so agents could not tell them apart. Neither can be offered.',
  schema_too_large: 'It asks for more details than agents can handle, so it cannot be offered.',
  schema_too_deep: 'Its form is too complicated for agents, so it cannot be offered.',
  schema_not_object: 'It does not describe what it needs in a way agents can use.',
  schema_unsupported: 'It asks for something agents cannot fill in, so it cannot be offered.',
}

/** A tool's heading: the service's title, else its own name. */
export function toolHeading(tool: Pick<IntegrationMcpServerTool, 'title' | 'name'>): string {
  return tool.title?.trim() || tool.name
}

/** The line under a server's name when nothing is wrong: how many tools agents are offered. */
export function offeredSentence(exposed: number, total: number, fetched: boolean): string {
  if (!fetched) return 'Check for new tools to see what it can do.'
  if (total === 0) return 'It has no tools to offer.'
  if (exposed === 0) return 'No tools are offered to agents yet. Choose which ones below.'
  return `Agents are offered ${exposed} of its ${total} tool${total === 1 ? '' : 's'}.`
}

/** Why the organisation's setting stops a connection from being used right now. */
export function notAllowedSentence(policy: IntegrationMcpServerPolicy): string {
  return policy === 'off'
    ? 'AI tool connections are turned off, so agents cannot use this one. Change the setting under AI tool connections.'
    : 'The setting allows only connections that run without asking, so agents cannot use this one. Change it, or allow this one to run without asking.'
}
