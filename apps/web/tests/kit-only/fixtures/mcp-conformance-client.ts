/**
 * The client under test for the official MCP conformance suite (`@modelcontextprotocol/conformance`,
 * run by `scripts/mcp-conformance.mjs`): kit-integrations' own transport and OAuth, composed the way
 * the app composes them, as one Node process the suite launches per scenario with the test server's
 * URL as its last argument (`MCP_CONFORMANCE_SCENARIO`, `MCP_CONFORMANCE_CONTEXT`).
 *
 * - **Nothing here is a second implementation.** The session is `createMcpSession`; discovery,
 *   registration and the RFC 9207 check are `mcp-oauth.ts`; PKCE, the authorize URL and the token
 *   request are `oauth.ts`. What stands in for the app is only what a person and the vault do: follow
 *   the authorize redirect, and keep the token.
 * - **The bridge.** The suite's servers listen on `http://localhost:<port>`, which the app's guard
 *   refuses (https, a public host, the default port), as it must. The `fetch` handed to the code
 *   under test shows each of them as `https://p<port>.conformance.example.com`, rewriting URLs,
 *   bodies and headers both ways, so every guard and pin runs unchanged against them. An exact
 *   `http://localhost:<port>` is the only thing rewritten: a variant (a trailing slash, another
 *   case) stays as it was, so an issuer comparison is not made any looser by the bridge.
 * - **Era.** The session speaks 2026-07-28 first and falls back by itself, whatever revision the
 *   suite runs at.
 */
import {
  authorizationResponseIssuerOk,
  discoverMcpOAuth,
  registerMcpClient,
} from '../../../../../packages/kit-integrations/src/client/mcp-oauth'
import {
  createMcpSession,
  McpClientError,
  type McpListedTool,
} from '../../../../../packages/kit-integrations/src/client/mcp-transport'
import {
  authorizationUrl,
  pkcePair,
  requestToken,
} from '../../../../../packages/kit-integrations/src/client/oauth'

const scenario = process.env.MCP_CONFORMANCE_SCENARIO ?? ''
const context = JSON.parse(process.env.MCP_CONFORMANCE_CONTEXT ?? '{}') as {
  toolCalls?: { name: string; arguments: Record<string, unknown> }[]
}
const CIMD_CLIENT_ID = 'https://conformance-test.local/client-metadata.json'
const REDIRECT_URI = 'http://localhost:3000/callback'

const PUBLIC = /http:\/\/localhost:(\d+)(?![\d])/g
const PUBLIC_ENCODED = /http%3A%2F%2Flocalhost%3A(\d+)(?![\d])/gi
const LOCAL = /https:\/\/p(\d+)\.conformance\.example\.com/g
const LOCAL_ENCODED = /https%3A%2F%2Fp(\d+)\.conformance\.example\.com/gi
const toPublic = (text: string) =>
  text
    .replace(PUBLIC, 'https://p$1.conformance.example.com')
    .replace(PUBLIC_ENCODED, 'https%3A%2F%2Fp$1.conformance.example.com')
const toLocal = (text: string) =>
  text.replace(LOCAL, 'http://localhost:$1').replace(LOCAL_ENCODED, 'http%3A%2F%2Flocalhost%3A$1')

/** `fetch` as the code under test sees the suite's servers: on public https hosts. */
async function bridge(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  for (const [key, value] of [...headers.entries()]) headers.set(key, toLocal(value))
  const body =
    typeof init.body === 'string'
      ? toLocal(init.body)
      : init.body instanceof URLSearchParams
        ? toLocal(init.body.toString())
        : init.body
  const response = await fetch(toLocal(String(input)), { ...init, headers, body })
  const out = new Headers(response.headers)
  for (const name of ['location', 'www-authenticate', 'link']) {
    const value = out.get(name)
    if (value) out.set(name, toPublic(value))
  }
  out.delete('content-length')
  out.delete('content-encoding')
  const text = response.status === 204 || response.status === 304 ? null : await response.text()
  return new Response(text === null ? null : toPublic(text), {
    status: response.status,
    statusText: response.statusText,
    headers: out,
  })
}

let accessToken: string | null = null

/** The MCP endpoint's `fetch`: what the integrations client does, carry the connection's token. */
const mcpFetch = (input: string | URL, init: RequestInit = {}) => {
  const headers = new Headers(init.headers)
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`)
  return bridge(input, { ...init, headers })
}

/** The connect flow, headless: discover, identify the app, authorize, check `iss`, redeem. */
async function signIn(serverUrl: string): Promise<string> {
  const discovery = await discoverMcpOAuth(bridge, serverUrl)
  let clientId = CIMD_CLIENT_ID
  let clientSecret: string | null = null
  if (!discovery.clientIdMetadataDocument) {
    const registered = await registerMcpClient(bridge, discovery, {
      name: 'rocketflare-conformance',
      uri: 'https://conformance-test.local/',
      redirectUri: REDIRECT_URI,
    })
    clientId = registered.clientId
    clientSecret = registered.clientSecret
  }
  const pkce = await pkcePair()
  const state = crypto.randomUUID()
  const url = new URL(
    authorizationUrl({
      base: discovery.authorizationEndpoint,
      clientId,
      redirectUri: REDIRECT_URI,
      state,
      challenge: pkce.challenge,
      scopes: discovery.scopes,
    })
  )
  url.searchParams.set('resource', discovery.resource)
  // The person at the authorization server: it redirects straight back.
  const answer = await bridge(url, { redirect: 'manual' })
  const location = answer.headers.get('location')
  if (!location) throw new Error('The authorization server sent no redirect')
  const params = Object.fromEntries(new URL(location).searchParams)
  if (params.state !== state) throw new Error('The redirect carried another state')
  // The callback's check (`mcp-connect.ts`), before the code goes anywhere.
  if (!authorizationResponseIssuerOk(params.iss, discovery)) {
    throw new Error('The redirect named another issuer')
  }
  if (!params.code) throw new Error('The sign-in did not finish')
  const grant = await requestToken(
    bridge,
    discovery.tokenEndpoint,
    [new URL(discovery.tokenEndpoint).hostname],
    {
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: pkce.verifier,
      resource: discovery.resource,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    }
  )
  return grant.accessToken
}

/** List, then call what the scenario asks for (else the first tool), as the agent's tool would. */
async function exercise(serverUrl: string): Promise<void> {
  const session = createMcpSession(mcpFetch, serverUrl)
  await session.open()
  const { tools } = await session.listTools()
  if (scenario === 'json-schema-ref-no-deref') return
  const byName = new Map<string, McpListedTool>(tools.map(t => [t.name, t]))
  if (scenario === 'json-schema-2020-12-preservation') {
    const focal = byName.get('json_schema_2020_12_tool')
    if (!focal) throw new Error('The focal tool was not listed')
    await session.callTool(
      'json_schema_echo',
      { schema: focal.inputSchema },
      byName.get('json_schema_echo')?.inputSchema
    )
    return
  }
  const calls =
    context.toolCalls ?? (tools[0] ? [{ name: tools[0].name, arguments: { a: 2, b: 3 } }] : [])
  for (const call of calls) {
    const listed = byName.get(call.name)
    // A tool the list refused (an invalid x-mcp-header) is never called.
    if (!listed) continue
    await session.callTool(call.name, call.arguments, listed.inputSchema)
  }
}

async function main(): Promise<void> {
  const target = process.argv.at(-1)
  if (!scenario || !target?.startsWith('http')) {
    throw new Error('Usage: MCP_CONFORMANCE_SCENARIO=<scenario> client.ts <server-url>')
  }
  const serverUrl = toPublic(target)
  for (let attempt = 0; ; attempt++) {
    try {
      await exercise(serverUrl)
      return
    } catch (error) {
      // A refused credential: connect (again), as the person would from the Connect card.
      if (error instanceof McpClientError && error.code === 'unauthorized' && attempt < 2) {
        accessToken = await signIn(serverUrl)
        continue
      }
      throw error
    }
  }
}

/**
 * A scenario takes seconds. A known failure can wait for an answer that never comes, and the suite's own
 * limit (30 s) stops the shell around this process, not always this process.
 */
setTimeout(() => {
  console.error('gave up after 8 s')
  process.exit(1)
}, 8_000)

main().then(
  () => process.exit(0),
  error => {
    console.error(error instanceof Error ? `${error.name}: ${error.message}` : 'failed')
    process.exit(1)
  }
)
