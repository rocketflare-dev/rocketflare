/**
 * What an integration card says, as pure functions and data: the one plain status for a card, the
 * button that fixes it, and a sentence for every way the sign-in redirect can fail. Written for
 * people who are not technical: none of these strings carries a technical word, and a test holds
 * that. An app that words things differently passes its own `IntegrationWords` to the screens, so
 * changing the words never means editing a page.
 */
import {
  INTEGRATION_STATE_LABELS,
  type IntegrationConnection,
  type IntegrationConnectionState,
  type IntegrationDescriptor,
  type IntegrationOverviewItem,
} from '@rocketflare/kit-contracts/integrations'
import { timeAgo } from './format'

/** The status a card shows. `none` is "nothing connected yet", the one status with no connection. */
export type CardStatus = IntegrationConnectionState | 'none'

export type CardAction = 'connect' | 'reconnect' | 'test'

/** Worst first: a card shows the state that most needs a person. */
const WORST_FIRST: readonly IntegrationConnectionState[] = [
  'needs_reconnect',
  'error',
  'degraded',
  'healthy',
  'disconnected',
]

/** The state one card shows for several connections: the worst of them, `none` for no connection. */
export function cardStatus(
  connections: readonly Pick<IntegrationConnection, 'state'>[]
): CardStatus {
  for (const state of WORST_FIRST) if (connections.some(c => c.state === state)) return state
  return 'none'
}

/** The words for a card's status. Installation off reads "Turned off" even with nothing connected. */
export function statusLabel(status: CardStatus, installationOff = false): string {
  if (status === 'none')
    return installationOff ? INTEGRATION_STATE_LABELS.disconnected : 'Not connected'
  return INTEGRATION_STATE_LABELS[status]
}

/** True when a person should look: "Needs attention", "Reconnect needed" or an error. */
export function needsAttention(status: CardStatus): boolean {
  return status === 'needs_reconnect' || status === 'degraded' || status === 'error'
}

/** The daisyUI tone of a status badge. */
export function statusTone(status: CardStatus): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'healthy') return 'success'
  if (status === 'needs_reconnect') return 'error'
  if (status === 'degraded' || status === 'error') return 'warning'
  return 'neutral'
}

/** The one main button: what fixes the status, or starts a connection. */
export function mainAction(status: CardStatus): CardAction {
  if (status === 'needs_reconnect') return 'reconnect'
  if (status === 'none' || status === 'disconnected') return 'connect'
  return 'test'
}

export const ACTION_LABELS: Record<CardAction, string> = {
  connect: 'Connect',
  reconnect: 'Reconnect',
  test: 'Test connection',
}

/** A way to connect: signing in, a key, or nothing to prove. */
export type ConnectMethod = IntegrationDescriptor['auth'][number]

/**
 * The ways a person may connect it now, the sign-in first. More than one: they choose. A sign-in
 * nobody set up is left out, and so is a key where only some accounts are allowed, since a key does
 * not say whose it is.
 */
export function connectMethods(
  integration: Pick<IntegrationDescriptor, 'auth' | 'signInUnavailable'>,
  allowedDomains: readonly string[] = []
): ConnectMethod[] {
  const usable = (['oauth2', 'api_key', 'none'] as const).filter(
    method =>
      integration.auth.includes(method) &&
      !(method === 'oauth2' && integration.signInUnavailable) &&
      !(method === 'api_key' && allowedDomains.length > 0)
  )
  const proven = usable.filter(method => method !== 'none')
  return proven.length > 0 ? proven : usable
}

export const TURN_OFF_LABEL = 'Turn off'

/** The test button while the answer is on its way. */
export const TESTING_LABEL = 'Testing…'

/**
 * What stands between a connection that works and its use, which only connecting again puts right:
 * products it gave no permission for, or an account the organisation does not allow. Null: nothing.
 */
export function reconnectReason(
  title: string,
  connection: Pick<IntegrationConnection, 'state' | 'needsPermission' | 'accountNotAllowed'>,
  allowedDomains: readonly string[] = []
): string | null {
  if (connection.state === 'disconnected' || connection.state === 'needs_reconnect') return null
  if (connection.accountNotAllowed) {
    const from = allowedDomains.length > 0 ? ` from ${listWords(allowedDomains, 'or')}` : ''
    return `Your organisation does not allow this ${title} account. Reconnect with one${from || ' it allows'}.`
  }
  const products = connection.needsPermission ?? []
  if (products.length === 0) return null
  return `${listWords(products, 'and')} ${products.length === 1 ? 'needs' : 'need'} your permission. Reconnect to allow ${products.length === 1 ? 'it' : 'them'}. Everything else works.`
}

function listWords(words: readonly string[], last: 'and' | 'or'): string {
  if (words.length < 2) return words.join('')
  return `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`
}

/** Which connection the main button acts on: the first one in the card's status. */
export function connectionToAct(
  connections: readonly IntegrationConnection[],
  status: CardStatus
): IntegrationConnection | undefined {
  return connections.find(c => c.state === status)
}

/**
 * What happened and what to do, for a connection that is not working. Never the vendor's own text
 * (that is in the card's Technical details): the same plain sentence for every vendor, with its name filled in.
 */
export function problemSentence(
  title: string,
  state: IntegrationConnectionState,
  problemCode?: string
): string | null {
  switch (state) {
    case 'needs_reconnect':
      if (problemCode === 'setting_changed') {
        return `${title} is set up differently since it was connected. Reconnect to use it as it is now.`
      }
      return `${title} stopped accepting our sign-in. Reconnect to keep everything up to date.`
    case 'degraded':
      return `${title} is not answering as it should. Test the connection to check again. If it keeps failing, reconnect.`
    case 'error':
      return `${title} hit a problem that reconnecting will not fix. See what it said under Technical details, then test the connection.`
    case 'disconnected':
      return `${title} is turned off. Connect it again to start using it.`
    default:
      return null
  }
}

/** The calm line after a test that worked: who answered, when, and how fast when the server said. */
export function testSuccessSentence(title: string, checkedAt: Date, durationMs?: number): string {
  const when = timeAgo(checkedAt)
  const took =
    durationMs === undefined
      ? ''
      : durationMs < 1000
        ? ', in under a second'
        : `, in ${(durationMs / 1000).toFixed(1)} seconds`
  return `Working. ${title} answered ${when}${took}.`
}

/** The quiet "Checked just now" beside the status, from the last time anything was checked. */
export function checkedSentence(checkedAt: Date | null | undefined): string | null {
  return checkedAt ? `Checked ${timeAgo(checkedAt)}` : null
}

/** The sentence and the button for each `?integration_error=<code>` the sign-in redirect may carry. */
export interface ErrorWords {
  readonly text: string
  /** The button that fixes it, when one does. */
  readonly action?: CardAction
}

export const CALLBACK_ERROR_WORDS: Readonly<Record<string, ErrorWords>> = {
  signed_out: {
    text: 'You were signed out before the connection finished. Sign in, then try again.',
    action: 'connect',
  },
  invalid_state: { text: 'That connection link has expired. Start again.', action: 'connect' },
  state_mismatch: {
    text: 'That connection was started by someone else, so we stopped it. Start it again yourself.',
    action: 'connect',
  },
  forbidden: { text: 'You are not allowed to connect this. Ask an administrator.' },
  access_denied: {
    text: 'The connection was cancelled, so nothing was connected. Connect again when you are ready.',
    action: 'connect',
  },
  no_code: {
    text: 'The service did not finish signing us in. Try connecting again.',
    action: 'connect',
  },
  grant_refused: {
    text: 'The service did not accept our sign-in. Try connecting again.',
    action: 'connect',
  },
  consent_refused: {
    text: 'The service has not given this app the permissions it needs. Check that the app is registered there with all of them, ask the person who runs your account there to approve, then connect again.',
    action: 'connect',
  },
  vendor_unavailable: {
    text: 'We could not reach the service just now. Wait a moment, then connect again.',
    action: 'connect',
  },
  integration_unavailable: {
    text: 'This integration is turned off or not set up yet. Ask an administrator.',
  },
  flow_not_allowed: {
    text: 'This integration cannot be connected that way. Ask an administrator.',
  },
  tenant_already_bound: {
    text: 'That account is already connected somewhere else. Use a different account.',
    action: 'connect',
  },
  already_connected: {
    text: 'This is connected already. Disconnect it first to use a different account.',
  },
  account_not_allowed: {
    text: 'Your organisation does not allow that account, so nothing was connected. Connect again with one from your organisation.',
    action: 'connect',
  },
  feature_disabled: { text: 'Integrations are not switched on for this app.' },
  connect_failed: {
    text: 'Something went wrong and nothing was connected. Try again, and tell an administrator if it keeps happening.',
    action: 'connect',
  },
}

const UNKNOWN_ERROR: ErrorWords = CALLBACK_ERROR_WORDS.connect_failed as ErrorWords

/** The words for a code, the general one for a code this list does not know. */
export function callbackErrorWords(code: string): ErrorWords {
  return CALLBACK_ERROR_WORDS[code] ?? UNKNOWN_ERROR
}

/** A person may link their own account: it takes one, and the organisation has not turned them off. */
export function takesPersonalAccount(item: IntegrationOverviewItem): boolean {
  return (
    (item.integration.ownership === 'user' || item.integration.ownership === 'both') &&
    item.installation?.enabled !== false &&
    item.installation?.policy.allowUserConnections !== false
  )
}

/** The card list, ready to show: a pure view of the overview (who may connect is the caller's `can`). */
export function ownerOf(item: IntegrationOverviewItem, scope: 'org' | 'mine') {
  return scope === 'org' ? item.organisationConnections : item.myConnections
}

/** The switch that lends the organisation's account, and what it does. */
export const SHARE_ACCOUNT_LABEL = 'Share the organisation’s account with everyone'
export const SHARE_ACCOUNT_HELP =
  'When this is off, agents ask each person to connect their own account. When it is on, they use the organisation’s account for anyone who has not.'

/** Said before the organisation's account is shared. */
export function shareAccountWarning(title: string): {
  title: string
  message: string
  confirm: string
} {
  return {
    title: `Share the organisation’s ${title} account?`,
    message: `Anyone who can use ${title} here can then ask an agent to read and change whatever the organisation’s account can, even things they could not open in ${title} themselves.`,
    confirm: 'Share it',
  }
}
