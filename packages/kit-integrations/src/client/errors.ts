/**
 * What the client throws. Every message is a fixed sentence plus, at most, a host or a status:
 * never a URL's query, a header, a token or a vendor's response body, so an error can be logged,
 * returned and shown to a model without a secret in it.
 */

export type IntegrationErrorCode =
  | 'host_not_allowed'
  | 'base_url_missing'
  | 'redirect_refused'
  | 'timeout'
  | 'response_too_large'
  | 'rate_limited'
  | 'needs_reconnect'
  | 'not_connected'
  | 'credential_missing'
  | 'token_refused'
  | 'token_unavailable'
  | 'request_failed'
  /** A declared MCP integration's server offers no sign-in this app can use (`mcp-declared-oauth.ts`). */
  | 'sign_in_unavailable'
  /** That server knows apps by their metadata document, and the app's `APP_URL` is not public. */
  | 'sign_in_needs_public_address'
  /** `ctx.integrations.mcp`: the organisation's MCP policy, or the server's switch, refuses it. */
  | 'mcp_not_allowed'
  /** `ctx.integrations.mcp`: the server does not list the tool named. */
  | 'mcp_tool_not_found'

export class IntegrationError extends Error {
  constructor(
    readonly code: IntegrationErrorCode,
    message: string,
    readonly extra: { retryAfterSeconds?: number; status?: number } = {}
  ) {
    super(message)
    this.name = 'IntegrationError'
  }
}

/** No connection may act for this call (see `acting.ts`). `hint` is worded for a person. */
export class NotConnectedError extends IntegrationError {
  constructor(readonly hint: string) {
    super('not_connected', 'No connection is available for this call')
    this.name = 'NotConnectedError'
  }
}

/** The codes that say the credential itself is dead: the standard one, and GitHub's. */
const DEAD_GRANT = new Set(['invalid_grant', 'bad_refresh_token'])

/**
 * The token endpoint refused a grant, whatever the status it said so with. `invalid` means the
 * credential is dead: reconnect.
 */
export class OAuthGrantError extends Error {
  constructor(
    readonly oauthError: string,
    readonly status: number
  ) {
    super(`The token endpoint refused the request (${oauthError})`)
    this.name = 'OAuthGrantError'
  }
  get invalid(): boolean {
    return DEAD_GRANT.has(this.oauthError)
  }
}
