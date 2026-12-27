/**
 * The OAuth callback, as a service: what the vendor's redirect lands on, answered as WHERE TO SEND
 * THE BROWSER. Every outcome is a redirect to the Settings page (but a consent that needs a further
 * sign-in sends the browser on to the vendor once more, under a new signed state), a success with `?connected=<id>`
 * and a failure with `?integration_error=<code>`; the code is one of a fixed list, never a message,
 * a stack, a vendor's text or a secret, so the page can say what to do and nothing leaks.
 *
 * Who is calling is proved twice: the signed state (`completeConnectAs`: same organisation, same
 * person, 10 minutes, ability asked again) and the session. A browser with no session lands on
 * Settings with `signed_out` and nothing is stored.
 */
import { isSameOriginPath } from '@rocketflare/kit-contracts/plugins/api'
import { ApiError } from '@rocketflare/kit-core/http/errors'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { authorizationResponseIssuerOk } from './client/mcp-oauth'
import { type ConnectScope, peekConnectState, stepConnectAs } from './connect'
import { INTEGRATIONS_FEATURE } from './connections'
import { completeMcpConnectAs } from './mcp-connect'

/** Where the callback sends the browser, and where the vendor is told to. */
export const INTEGRATIONS_SETTINGS_PATH = '/settings/integrations'
export const INTEGRATIONS_CALLBACK_PATH = '/api/integrations/callback'

/** The codes a failed callback may carry. A code outside the list is `connect_failed`. */
export const CALLBACK_ERROR_CODES = [
  'signed_out',
  'invalid_state',
  'state_mismatch',
  'forbidden',
  'access_denied',
  'no_code',
  'grant_refused',
  'consent_refused',
  'vendor_unavailable',
  'integration_unavailable',
  'flow_not_allowed',
  'tenant_already_bound',
  'already_connected',
  'account_not_allowed',
  'feature_disabled',
  'connect_failed',
] as const
export type CallbackErrorCode = (typeof CALLBACK_ERROR_CODES)[number]

const KNOWN = new Set<string>(CALLBACK_ERROR_CODES)
const MAX_PARAMS = 30
const MAX_PARAM_LENGTH = 2000

/** The URL the vendor sends the person back to: this app's own callback. */
export function callbackUrl(cfg: { APP_URL: string }): string {
  return new URL(INTEGRATIONS_CALLBACK_PATH, cfg.APP_URL).toString()
}

/**
 * Why the vendor sent the person back with nothing: an administrator has to approve first, or the
 * person said no. `consent_required` says the first, and so do Microsoft's AADSTS65001 (nobody has
 * consented), 90094 and 90095 (an administrator must), which come under several names, `access_denied`
 * and `interaction_required` among them; AADSTS65004 is a person declining. Any other is as it was.
 * https://learn.microsoft.com/entra/identity-platform/reference-error-codes
 */
function refusedBy(query: Readonly<Record<string, string>>): 'consent_refused' | 'access_denied' {
  const codes = new Set(query.error_description?.match(/\bAADSTS\d+\b/g))
  if (codes.has('AADSTS65004')) return 'access_denied'
  const needsApproval =
    query.error === 'consent_required' || NEEDS_APPROVAL.some(code => codes.has(code))
  return needsApproval ? 'consent_refused' : 'access_denied'
}
const NEEDS_APPROVAL = ['AADSTS65001', 'AADSTS90094', 'AADSTS90095']

export function settingsRedirect(
  outcome: { connected: string } | { error: CallbackErrorCode },
  returnTo?: string
): string {
  const base = returnTo && isSameOriginPath(returnTo) ? returnTo : INTEGRATIONS_SETTINGS_PATH
  const url = new URL(base, 'http://settings.invalid')
  if ('connected' in outcome) url.searchParams.set('connected', outcome.connected)
  else url.searchParams.set('integration_error', outcome.error)
  return `${url.pathname}${url.search}`
}

/**
 * Finish a connect from the query the vendor sent. `scope` is null when the request carries no
 * session. Returns the path to redirect to; never throws for a failed connect.
 */
export async function finishCallback(
  scope: ConnectScope | null,
  query: Readonly<Record<string, string>>,
  cfg: ConnectScope['cfg']
): Promise<string> {
  const state = query.state ?? ''
  const peeked = state ? await peekConnectState(cfg, state) : null
  const returnTo = peeked?.returnTo
  if (!peeked) return settingsRedirect({ error: 'invalid_state' })
  if (!scope) return settingsRedirect({ error: 'signed_out' }, returnTo)
  if (!scope.auth.features.includes(INTEGRATIONS_FEATURE)) {
    return settingsRedirect({ error: 'feature_disabled' }, returnTo)
  }
  // RFC 9207: an MCP sign-in's answer, an error included, from an issuer other than the one the
  // sign-in was sent to is not acted on, nor its error shown.
  if (
    peeked.iss &&
    !authorizationResponseIssuerOk(query.iss, {
      issuer: peeked.iss,
      issParameterSupported: peeked.issReq,
    })
  ) {
    return settingsRedirect({ error: 'invalid_state' }, returnTo)
  }
  // The vendor refused or the person declined: nothing to exchange.
  if (query.error && !query.code && !query.admin_consent) {
    return settingsRedirect({ error: refusedBy(query) }, returnTo)
  }
  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(query).slice(0, MAX_PARAMS)) {
    if (key !== 'state') params[key] = value.slice(0, MAX_PARAM_LENGTH)
  }
  try {
    // A remote MCP server's sign-in: the same state and checks, its own exchange.
    if (peeked.mcpServerId) {
      const connected = await completeMcpConnectAs(scope, { state, params })
      return settingsRedirect({ connected: connected.integrationId }, returnTo)
    }
    const step = await stepConnectAs(scope, { state, params })
    // A consent that needs a further sign-in: on to the vendor, with a new signed state.
    if ('continueAt' in step) return step.continueAt
    return settingsRedirect({ connected: step.connected.integrationId }, returnTo)
  } catch (error) {
    const code =
      error instanceof ApiError && error.code && KNOWN.has(error.code)
        ? (error.code as CallbackErrorCode)
        : error instanceof ApiError && error.statusCode === 403
          ? 'forbidden'
          : 'connect_failed'
    // The error's own message may name a vendor; the log gets its class and code, the person a code.
    loggerFor(cfg, {}).warn(
      {
        code,
        integration: peeked.integrationId,
        status: (error as { statusCode?: number }).statusCode,
      },
      'integrations: a connect callback was refused'
    )
    return settingsRedirect({ error: code }, returnTo)
  }
}
