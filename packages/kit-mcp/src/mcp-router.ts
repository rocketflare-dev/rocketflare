/**
 * `/mcp` and `/mcp/t/<slug>`: the app's MCP server — stateless Streamable HTTP, POST only, JSON
 * answers. `/mcp` serves whichever organisation the connection was made for; `/mcp/t/<slug>` is
 * the same server pinned to one organisation, for a client that keys connectors by URL and so
 * cannot hold two connections to `/mcp`. A grant is bound to the exact URL it was made on, so a
 * token never crosses from one to the other.
 *
 * Mounted in `api/index.ts` BEFORE the mount table, outside the global CORS (which allows
 * credentials) and outside `authMiddleware` (which takes cookies and API keys — neither is a
 * credential here: only an OAuth access token is). In order, per request:
 *
 * 1. the deployment gate — 404 unless the deployment ships the `mcp` feature;
 * 2. the Origin rule — absent is fine (every non-browser client), present must be ours;
 * 3. POST only — 405 for GET and DELETE (no SSE stream, no session to end);
 * 4. the caller (`caller.ts`) — 401 with the challenge, or 403 with the reason;
 * 5. one message per request — a JSON-RPC batch is refused (-32600) in every protocol era, so
 *    every call passes the call limits one at a time;
 * 6. the caller's tools: `toolsFor('mcp')` built from THEIR access scope and CASL grant, then
 *    the organisation's exposure — once, outside the SDK's server factory — and the prompts and
 *    instruction lines of the units open to them (`mcpPromptsFor`, `mcpUnitInstructionsFor`);
 * 7. the SDK's handler, on the organisation's database handle, with the response buffered so no
 *    tool runs after that handle has closed.
 *
 * The SDK and `server.ts` are imported at step 7, on the first call that reaches it, never at
 * Worker startup (CONCEPTS §10, "Worker startup"): a deployment without `mcp` never compiles them.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { shipsCoreFeature } from '@rocketflare/kit-core/features/internal/resolve'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import { scopeToTenant } from '@rocketflare/kit-core/http/middleware/auth'
import { allowedOrigins } from '@rocketflare/kit-core/http/middleware/cors'
import { isAllowedOrigin } from '@rocketflare/kit-core/http/middleware/csrf'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { makeDefer } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext, AppEnv } from '@rocketflare/kit-core/http/types'
import { platformActingAs } from '@rocketflare/kit-core/jobs/internal/job-actor'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { cors } from 'hono/cors'
import { createMiddleware } from 'hono/factory'
import { type McpCaller, McpChallengeError, resolveMcpCaller } from './internal/caller'
import { isReadOnlyConnection } from './internal/settings'
import { mcpResourceMetadataUrl, mcpResourceUrl, touchMcpGrant } from './internal/tokens'
import {
  type McpPromptSourceUnit,
  mcpPromptProblems,
  mcpPromptsFor,
  mcpToolsFor,
  mcpUnitInstructionsFor,
} from './internal/tools'

export const mcpRouter = createRouter()

/**
 * Throw, naming every problem, when a unit's `mcpPrompts` break a rule (`mcpPromptProblems`): a
 * name that is not an MCP name, one two units share, an argument named twice. The app's
 * `createApp` calls it, so a clash stops the build rather than hiding one unit's prompt.
 */
export function assertMcpPrompts(units: readonly McpPromptSourceUnit[]): void {
  const problems = mcpPromptProblems(units)
  if (problems.length === 0) return
  throw new Error(
    `MCP prompts refused:\n  ${problems.join('\n  ')}\n` +
      'A prompt name is unique across every unit and 1–64 of A–Z a–z 0–9 _ -.'
  )
}

/**
 * Any origin may call it (a client in a browser tab is a client), with NO credentials — a cookie
 * is never a credential here — and the challenge header readable, because that is how a browser
 * client finds the authorization server.
 */
const mcpCors = cors({
  origin: '*',
  credentials: false,
  allowMethods: ['POST', 'OPTIONS'],
  allowHeaders: [
    'Authorization',
    'Content-Type',
    'Accept',
    'Mcp-Protocol-Version',
    'Mcp-Method',
    'Mcp-Name',
    'Mcp-Session-Id',
    'Last-Event-ID',
  ],
  exposeHeaders: ['WWW-Authenticate', 'Mcp-Protocol-Version'],
  maxAge: 600,
})

/**
 * The kit's error envelope for what is refused before the protocol starts (no such route, a
 * foreign Origin, the wrong method) — the same shape as every other route; JSON-RPC errors are the
 * SDK's, for what it refuses inside the protocol.
 */
function refuse(c: AppContext, status: 403 | 405, code: string, error: string) {
  return c.json({ error, statusCode: status, code }, status)
}

/**
 * 404 on a deployment that does not ship the server — the surface does not exist there. The
 * authorization server's routes and documents sit behind the same gate.
 */
export const mcpDeploymentGate = createMiddleware<AppEnv>(async (c, next) => {
  if (!shipsCoreFeature(c.get('config'), unitsOf(c), 'mcp')) {
    throw new NotFoundError(`Not found: ${c.req.path}`, ERROR_CODES.featureDisabled)
  }
  await next()
})

/**
 * A browser that sends an Origin must be on our own — the DNS-rebinding and drive-by defence the
 * transport spec asks for. No Origin is every desktop, CLI and hosted client, and is allowed.
 */
const originRule = createMiddleware<AppEnv>(async (c, next) => {
  const origin = c.req.header('Origin')
  if (origin && !isAllowedOrigin(origin, allowedOrigins(c.get('config'), c.req.url))) {
    return refuse(c, 403, ERROR_CODES.forbidden, 'Origin not allowed')
  }
  await next()
})

mcpRouter.use('*', mcpCors, mcpDeploymentGate, originRule)

/**
 * What the body says before the SDK reads it. A JSON-RPC batch (an array body) is refused in every
 * protocol era: the 2026 era's SDK already refuses one; the 2025 era would dispatch its calls
 * concurrently, and the call limits count one call at a time. `method` is the message's, when it
 * names one. The body is bounded by `jsonBodyLimit`; anything that does not parse is left to the
 * SDK, which answers it with its own parse error.
 */
async function peekMessage(req: Request): Promise<{ batch: boolean; method?: string }> {
  try {
    const body: unknown = JSON.parse(await req.clone().text())
    if (Array.isArray(body)) return { batch: true }
    const method =
      typeof body === 'object' && body !== null && 'method' in body ? body.method : undefined
    return { batch: false, ...(typeof method === 'string' && { method }) }
  } catch {
    return { batch: false }
  }
}

/**
 * The messages that never reach a tool: the handshake, its notifications, a ping, the 2026 era's
 * discovery and the prompts. Their answers name no tool (the tools capability is declared, never
 * derived from the list), so the member's tool list is not built for them. Anything else, an
 * unparsed body included, builds it as every message used to.
 */
const needsNoTools = (method: string | undefined) =>
  method !== undefined &&
  (method === 'initialize' ||
    method === 'ping' ||
    method === 'server/discover' ||
    method.startsWith('notifications/') ||
    method.startsWith('prompts/'))

function batchRefused(): Response {
  return Response.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Bad Request: JSON-RPC batches are not supported' },
    },
    { status: 400 }
  )
}

async function serve(c: AppContext, slug: string | undefined): Promise<Response> {
  if (c.req.method !== 'POST') {
    c.header('Allow', 'POST')
    return refuse(c, 405, 'method_not_allowed', 'Method not allowed')
  }
  // A listen stream never ends, and the tool list is never pushed (`listChanged: false`). The
  // header must agree with the body — the SDK refuses a mismatch with -32020 — so it is enough.
  if (c.req.header('Mcp-Method')?.trim() === 'subscriptions/listen') {
    return refuse(c, 405, 'method_not_allowed', 'This server does not push list changes')
  }
  const cfg = c.get('config')
  const db = c.get('db')
  const resource = mcpResourceUrl(cfg, slug)
  // The body says whether this message needs the tool list; the caller is resolved for every
  // message whatever it says, and a batch is refused only after it.
  const message = await peekMessage(c.req.raw)
  const forTools = !needsNoTools(message.method)
  let caller: McpCaller
  try {
    caller = await resolveMcpCaller({
      db,
      cfg,
      authorization: c.req.header('Authorization'),
      resource,
      ...hostOf(c),
      forTools,
    })
  } catch (err) {
    if (err instanceof McpChallengeError) c.header('WWW-Authenticate', err.challenge)
    throw err
  }

  if (message.batch) return batchRefused()

  const defer = makeDefer(c)
  defer(() => touchMcpGrant(db, caller.grant))
  const { auth } = caller
  const tracer = (() => {
    try {
      return c.get('tracer') ?? noopTracer
    } catch {
      return noopTracer
    }
  })()

  // From here on the organisation's own handle, as `authMiddleware` does for every other request.
  scopeToTenant(c, auth.tenantId)
  const sdb = c.get('db')
  // A tool's enqueue is the caller's: stamped with the person the token was issued to.
  const platform = platformActingAs(platformOf(c), auth.actor)
  const tools = !forTools
    ? []
    : await mcpToolsFor({
        db: sdb,
        cfg,
        env: c.env,
        platform,
        ...hostOf(c),
        auth,
        settings: caller.settings,
        person: {
          platform,
          logger: c.get('logger'),
          tracer,
          defer,
          readOnly: isReadOnlyConnection(caller),
        },
      })
  // Pure, from the caller already resolved: only a message that may read the list builds it.
  const prompts =
    message.method === undefined || message.method.startsWith('prompts/')
      ? mcpPromptsFor({ units: unitsOf(c), auth })
      : []
  // On every message, not only with the tools: `initialize`, which carries the instructions,
  // builds no tool list.
  const unitInstructions = mcpUnitInstructionsFor({ units: unitsOf(c), auth })

  const [{ createMcpHandler }, { buildMcpServer }] = await Promise.all([
    import('@modelcontextprotocol/server'),
    import('./server'),
  ])
  const handler = createMcpHandler(
    () =>
      buildMcpServer(
        {
          caller,
          cfg,
          db: sdb,
          rateLimiter: platformOf(c).rateLimiter,
          logger: c.get('logger'),
          tracer,
          defer,
        },
        tools,
        prompts,
        unitInstructions
      ),
    {
      // `auto` answers one JSON body unless a handler emits a message before its result, which
      // none here does; `json` would say the same and log a warning on every request.
      responseMode: 'auto',
      onerror: err => c.get('logger').debug({ err }, 'mcp: request rejected'),
    }
  )
  const res = await handler.fetch(c.req.raw, {
    authInfo: {
      token: '',
      clientId: caller.grant.clientId,
      scopes: caller.scopes,
      resourceMetadataUrl: mcpResourceMetadataUrl(resource),
    },
  })
  // Buffered: the 2025-era leg answers as an SSE stream whose body is written as the handler
  // runs, and a tool must never run after the request's handle has closed.
  const body = await res.arrayBuffer()
  return new Response(body, { status: res.status, headers: res.headers })
}

mcpRouter.all('/', c => serve(c, undefined))
mcpRouter.all('/t/:slug', c => serve(c, c.req.param('slug')))
