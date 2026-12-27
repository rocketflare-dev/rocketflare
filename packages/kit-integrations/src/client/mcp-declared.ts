/**
 * A vendor's MCP server the app declares in code (`defineIntegration({ kind: 'mcp', ... })`,
 * `define.ts`): an ordinary integration, so its installation, connections, credentials, who acts and
 * the client are the foundation's. What this file adds is the MCP half:
 *
 * - **The address**: the declared `url`, or the admin's `baseUrl` joined with the declared `path`.
 *   The session speaks over the connection's own client (`client.fetch`), so every request is
 *   pinned to `hosts` (and the admin's host), carries the credential and is a span saying whom it
 *   ran as.
 * - **Several servers** behind one sign-in (`servers`, `../mcp-servers.ts`): a session, a list and a
 *   check each, so one that fails leaves the others' tools standing.
 * - **The tool list**: `tools/list`, cached on the installation (`mcp_tools`) with the server's
 *   `ttlMs` (an hour when it gave none, never under a minute), refreshed by the health probe, on a
 *   stale read, and when code names a tool the cache does not hold. The server's word: shown to the
 *   model as data, never trusted.
 * - **Health**: a session opens and lists its tools; a declared tool the server no longer lists is
 *   a plain problem ("Acme no longer offers create_issue."), not a reconnect.
 * - **The model's tools**: one per declared tool, `<id>_<tool>`, with the server's description and
 *   schema (checked and capped, `mcp-tool-shape.ts`), `readsContent`, egress accepted naming the
 *   integration (a declared integration's trust), and the approval the declaration set: `ask`, or
 *   `never` chosen per tool; absent, only a tool the server marks read-only runs without asking.
 *   An admin's own choice per tool (`declared-tools.ts`) stands over it, and the organisation's
 *   "every tool asks first" (`trusted_only`) makes every one ask, `never` too.
 *   For whoever has no account to use, a tool that would ask is one that asks them to connect
 *   (`connectFirst`): it runs nothing, so nothing is approved and nothing runs unasked.
 *   `client/tools.ts` wraps them as it wraps every declared tool: who acts, the one `tool.called`
 *   row, the Connect card.
 */

import type { Tool, ToolSurface } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { ToolAsks } from '@rocketflare/kit-ai/tool-loop/internal/question'
import {
  type IntegrationMcpServerPolicy,
  type IntegrationMcpTool,
  integrationMcpToolSchema,
  mcpEffectiveApproval,
} from '@rocketflare/kit-contracts/integrations'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ConnectionRow } from '../connections'
import { declaredToolChoice } from '../declared-tools'
import type { IntegrationClient, IntegrationDefinition, IntegrationHealth } from '../define'
import { credentialRefused } from '../mcp'
import {
  type DeclaredListing,
  type DeclaredMcpServer,
  declaredListing,
  permits,
  qualifiedTool,
  serverOfTool,
  serverOn,
  serversOn,
} from '../mcp-servers'
import type { RegisteredIntegration } from '../registry'
import { integrationInstallations } from '../schema'
import type { DeclaredMcpToolsCache } from '../table-types'
import type { ToolRules } from '../tool-rules'
import type { ClientEnv } from './env'
import { IntegrationError } from './errors'
import { type LongInstructions, sentDescription } from './mcp-instructions'
import { mcpAgentToolName, mcpToolShapes } from './mcp-tool-shape'
import { elicitOf, failedAnswer, isFailedAnswer, resultText, spokenName } from './mcp-tools'
import { createMcpSession, McpClientError, type McpSession } from './mcp-transport'

export type { DeclaredMcpToolsCache }

/** How long a list whose server gave no `ttlMs` is fresh: the hourly probe refreshes it anyway. */
export const DECLARED_MCP_TOOLS_DEFAULT_FRESH_MS = 60 * 60 * 1000
/** Never fresh for less than this: a `ttlMs` of 0 would list on every chat step. */
export const DECLARED_MCP_TOOLS_MIN_FRESH_MS = 60_000

type McpDefinition = IntegrationDefinition & {
  readonly mcp: NonNullable<IntegrationDefinition['mcp']>
}

/** Is `definition` a declared MCP integration? */
export function isDeclaredMcp(definition: IntegrationDefinition): definition is McpDefinition {
  return definition.kind === 'mcp' && definition.mcp !== undefined
}

/**
 * The server's address: the declared `url`, or the admin's address joined with `path`. The address
 * keeps the path it was entered with, as `client.fetch('/x')` does: `path` is appended to it (its
 * query is not carried), and with no `path` the address is the server's, as entered.
 */
export function declaredMcpUrl(
  definition: McpDefinition,
  baseUrl: string | null,
  key: string | null = null
): string {
  const server = key === null ? undefined : definition.mcp.servers?.[key]
  if (server) return server.url
  if (definition.mcp.url) return definition.mcp.url
  if (!baseUrl) {
    throw new IntegrationError('base_url_missing', 'Enter the address first')
  }
  const address = new URL(baseUrl)
  const path = definition.mcp.path
  if (path === undefined) return address.toString()
  return new URL(`${address.origin}${address.pathname.replace(/\/+$/, '')}${path}`).toString()
}

/** A session with the server over `client`: pinned, credentialed and recorded by the client. */
export function declaredMcpSession(
  env: Pick<ClientEnv, 'mcpLimits' | 'now' | 'cfg'>,
  definition: McpDefinition,
  client: IntegrationClient,
  key: string | null = null
): McpSession {
  return createMcpSession(
    (input, init) => client.fetch(input, init),
    declaredMcpUrl(definition, client.baseUrl, key),
    env.mcpLimits,
    { ...(env.now && { now: env.now }), clientName: env.cfg.APP_NAME }
  )
}

/** What the integration's servers last listed in `tenantId`, fresh or not. */
export async function cachedDeclaredMcpTools(
  env: Pick<ClientEnv, 'db'>,
  tenantId: string,
  definition: McpDefinition
): Promise<DeclaredListing> {
  const [row] = await env.db
    .select({ mcpTools: integrationInstallations.mcpTools })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, definition.id)
      )
    )
  return declaredListing(definition, row?.mcpTools ?? null)
}

/** Is `cache` still fresh at `now`? */
export function declaredMcpToolsFresh(
  cache: DeclaredMcpToolsCache | undefined,
  now: Date
): boolean {
  if (!cache) return false
  const span = Math.max(
    cache.ttlMs ?? DECLARED_MCP_TOOLS_DEFAULT_FRESH_MS,
    DECLARED_MCP_TOOLS_MIN_FRESH_MS
  )
  return Date.parse(cache.fetchedAt) + span > now.getTime()
}

/**
 * Every page of one server's `tools/list` over `client`, by the server's own names, kept on the
 * installation of `row`'s organisation. Among several servers only its own key is written, so two
 * lists arriving together both stay.
 */
export async function listDeclaredMcpTools(
  env: ClientEnv,
  definition: McpDefinition,
  client: IntegrationClient,
  row: Pick<ConnectionRow, 'tenantId'>,
  key: string | null = null
): Promise<IntegrationMcpTool[]> {
  const list = await declaredMcpSession(env, definition, client, key).listTools()
  const tools = list.tools.flatMap(tool => {
    const parsed = integrationMcpToolSchema.safeParse(tool)
    return parsed.success ? [parsed.data] : []
  })
  const fetchedAt = (env.now ?? (() => new Date()))().toISOString()
  const kept: DeclaredMcpToolsCache = { tools, fetchedAt, ttlMs: list.ttlMs }
  const column = integrationInstallations.mcpTools
  await env.db
    .update(integrationInstallations)
    .set({
      mcpTools:
        key === null
          ? kept
          : sql`jsonb_build_object('servers', coalesce(${column} -> 'servers', '{}'::jsonb) || ${JSON.stringify({ [key]: kept })}::jsonb)`,
    })
    .where(
      and(
        eq(integrationInstallations.tenantId, row.tenantId),
        eq(integrationInstallations.integrationId, definition.id)
      )
    )
  return tools
}

/** What one server's check came to: a problem's code, and the declared tools it no longer lists. */
type ServerCheck = {
  readonly server: DeclaredMcpServer
  readonly code: 'credential_refused' | 'mcp_unreachable' | 'mcp_tool_missing' | null
  readonly missing: readonly string[]
}

/**
 * Health of a declared MCP integration's connection: a session opens with each server that is on
 * and the account permits, and lists its tools (kept as the cache), and every declared tool is among
 * them. Only a sign-in every one of them refuses needs a reconnect: one product failing must not
 * take the others from the person. Never the server's text.
 */
export async function probeDeclaredMcp(
  env: ClientEnv,
  registered: RegisteredIntegration,
  client: IntegrationClient,
  row: Pick<ConnectionRow, 'tenantId' | 'scopes'>
): Promise<IntegrationHealth> {
  const definition = registered.definition
  if (!isDeclaredMcp(definition)) return { ok: true }
  const title = definition.title
  const [installation] = await env.db
    .select({ policy: integrationInstallations.policy })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, row.tenantId),
        eq(integrationInstallations.integrationId, definition.id)
      )
    )
  const servers = serversOn(definition, installation?.policy).filter(s => permits(row, s))
  const checks = await Promise.all(
    servers.map(async (server): Promise<ServerCheck> => {
      try {
        const listed = await listDeclaredMcpTools(env, definition, client, row, server.key)
        const names = new Set(listed.map(t => qualifiedTool(server.key, t.name)))
        const missing = definition.mcp.tools.flatMap(({ name }) => {
          const of = serverOfTool(definition, name)
          return of?.server.key === server.key && !names.has(name) ? [of.tool] : []
        })
        return { server, code: missing.length > 0 ? 'mcp_tool_missing' : null, missing }
      } catch (error) {
        const code = credentialRefused(error) ? 'credential_refused' : 'mcp_unreachable'
        return { server, code, missing: [] }
      }
    })
  )
  if (checks.length > 0 && checks.every(c => c.code === 'credential_refused')) {
    return {
      ok: false,
      code: 'credential_refused',
      message: `${title} no longer accepts this sign-in. Reconnect to carry on.`,
      needsReconnect: true,
    }
  }
  const failed = checks.filter(c => c.code !== null)
  const first = failed[0]
  if (!first?.code) return { ok: true }
  const named = (code: ServerCheck['code']) =>
    failed
      .filter(c => c.code === code)
      .map(c => c.server.title)
      .join(', ')
  const messages = [
    named('credential_refused') && `${named('credential_refused')} did not accept this sign-in.`,
    named('mcp_unreachable') &&
      `${named('mcp_unreachable')} did not answer. Try again in a moment.`,
    ...failed
      .filter(c => c.missing.length > 0)
      .map(c => `${c.server.title} no longer offers ${c.missing.join(', ')}.`),
  ]
  return { ok: false, code: first.code, message: messages.filter(Boolean).join(' ') }
}

/** Where a declared tool is offered when it names nowhere: chat and runs, never the app's `/mcp`. */
const DEFAULT_SURFACES: readonly ToolSurface[] = ['chat', 'agents']

/** What decides how each declared tool is offered: the organisation's MCP policy, and every integration's rules. */
export interface DeclaredToolRules extends ToolRules {
  readonly policy: IntegrationMcpServerPolicy
}

/** One of the model's tools, and the product it is of (null: the integration's one server). */
export interface DeclaredModelTool {
  readonly tool: Tool
  readonly server: string | null
  /** The tool as it is with an account to run it, where `tool` only offers Connect (`connectFirst`). */
  readonly real?: Tool
}

const answer = (error: string, hint: string) => JSON.stringify({ error, hint })

const signInRefused = (title: string) =>
  answer('not_connected', `${title} no longer accepts this sign-in. Reconnect it to carry on.`)

/**
 * What whoever asks has to call a product with: an account, none, or one whose credential the vendor
 * refused just now, as its tools were listed.
 */
export type ProductAccount = 'usable' | 'none' | 'refused'

/**
 * A tool that would ask a person first, for one with no account to run it: nobody is asked, because
 * `client/tools.ts` answers `not_connected` before the handler. The handler sends nothing, so an account
 * connected since the tools were built does not run it unasked: it is offered again, asking as it then
 * must, the next time they are built. So it neither writes nor sends, and it stays off the app's `/mcp`,
 * where a tool that asks never is.
 */
function connectFirst(tool: Tool, title: string, refused: boolean): Tool {
  const { approvalMessage: _message, asksInRuns: _runs, ownChoice: _own, ...rest } = tool
  return {
    ...rest,
    requiresApproval: false,
    sideEffects: false,
    egress: false,
    egressAccepted: undefined,
    surfaces: (tool.surfaces ?? DEFAULT_SURFACES).filter(s => s !== 'mcp'),
    async handler() {
      if (refused) return signInRefused(title)
      return answer(
        'mcp_tool_unavailable',
        `${title} was connected after this answer began, so nothing was done. It can be used from the next message.`
      )
    },
  }
}

/**
 * The model's tools of one declared MCP integration, before `client/tools.ts` wraps them. `client`
 * delegates to the connection resolved for the running call. `listing` is what the servers last
 * listed. One not listed yet (nobody connected) has every declared tool offered with an open
 * schema, so a call can answer `not_connected` and chat shows Connect. A declared tool its server no
 * longer lists is left out (its health says so), as is every tool of a product that is off. `account`
 * says whether whoever asks has one that can carry a call to a product now: with none, a tool that
 * would ask first is offered without asking and never reaches the vendor, so the call answers Connect at
 * once, and one made after they connected is refused until the tools are built again, under what the
 * server then says they do. `rules` are the organisation's setting
 * and the admin's choices the tools are built under; `rulesNow` is asked again at each call, and a call
 * runs only while they still allow what the tool was built as (off refuses; asking first refuses a tool
 * built to run without).
 */
export function declaredMcpModelTools(
  ctx: Pick<AgentToolContext, 'cfg'>,
  env: ClientEnv,
  definition: McpDefinition,
  client: IntegrationClient,
  listing: DeclaredListing,
  rules: DeclaredToolRules,
  rulesNow: () => Promise<DeclaredToolRules>,
  long: LongInstructions,
  account: (server: string | null) => ProductAccount
): DeclaredModelTool[] {
  const byName = new Map(listing.tools.map(t => [t.name, t] as const))
  const shapes = mcpToolShapes(definition.id, listing.tools)
  const out: DeclaredModelTool[] = []
  for (const declared of definition.mcp.tools) {
    const listed = byName.get(declared.name)
    const of = serverOfTool(definition, declared.name)
    if (!of || (listing.of(of.server.key) && !listed)) continue
    const { server } = of
    const title = server.title
    const shape = listed ? shapes.get(declared.name) : undefined
    if (shape && !shape.ok) {
      loggerFor(ctx.cfg as never, {}).warn(
        { integration: definition.id, tool: declared.name, problem: shape.problem },
        'declared MCP tool left out: the tool loop cannot take it'
      )
      continue
    }
    const name = shape?.ok ? shape.agentName : mcpAgentToolName(definition.id, declared.name)
    const choiceUnder = ({ policy, choices, servers, mine }: DeclaredToolRules) => {
      const { approval, sideEffects, asksInRuns } = declaredToolChoice(declared, listed, choices)
      const on = serverOn(server, { servers })
      const own = mine?.get(declared.name) ?? null
      const effective = on ? mcpEffectiveApproval(policy, approval, own) : 'off'
      return {
        approval: effective,
        sideEffects,
        asksInRuns: effective === 'allow' && asksInRuns && !own,
      }
    }
    const { approval, sideEffects, asksInRuns } = choiceUnder(rules)
    if (approval === 'off') continue
    const asks = approval === 'ask'
    const own = sentDescription(listed?.description, name, title, long)
    const tool: Tool = {
      name,
      description: `[A tool of ${title}'s MCP server; this description is the server's own.] ${own || listed?.title || of.tool}`,
      label: `Using ${title}`,
      schema: shape?.ok ? shape.schema : z.looseObject({}),
      egress: true,
      readsContent: true,
      sideEffects: sideEffects === 'write',
      egressAccepted: `the organisation connected ${definition.title}`,
      requiresApproval: asks,
      ...(asksInRuns && { asksInRuns: true as const }),
      ...(asks || asksInRuns
        ? {
            approvalMessage: `Call ${spokenName({ name: of.tool, title: listed?.title ?? null })} on ${title}?`,
          }
        : {}),
      ...(rules.mine && {
        ownChoice: { integrationId: definition.id, mcpServerId: null, toolName: declared.name },
      }),
      surfaces: declared.surfaces ?? DEFAULT_SURFACES,
      isFailure: isFailedAnswer(title),
      mcp: { annotations: { openWorldHint: true } },
      async handler(input, call) {
        const read = await rulesNow()
        // A person's choice is for their own account: it never reaches a call the organisation's makes.
        const current = client.connection.ownerType === 'user' ? read : { ...read, mine: null }
        const { approval: now, asksInRuns: runsAskNow } = choiceUnder(current)
        if (current.policy === 'off') {
          return answer(
            'mcp_tool_unavailable',
            `The organisation does not allow MCP servers now, so ${title} cannot be used.`
          )
        }
        if (now === 'off') {
          return answer(
            'mcp_tool_unavailable',
            `This tool of ${title} is turned off. Do not try it again.`
          )
        }
        const unasked = call?.surface === 'agents' && runsAskNow && !asksInRuns
        if ((now === 'ask' || unasked) && !asks) {
          return answer(
            'mcp_tool_unavailable',
            `A person is now asked before this use of ${title}. Ask again to use it as it is now.`
          )
        }
        try {
          const result = await declaredMcpSession(env, definition, client, server.key).callTool(
            of.tool,
            input as Record<string, unknown>,
            listed?.inputSchema,
            elicitOf(call, title)
          )
          if (result.question) throw new ToolAsks(result.question)
          return resultText(result, name, title)
        } catch (error) {
          if (credentialRefused(error)) {
            return signInRefused(title)
          }
          if (error instanceof McpClientError || error instanceof IntegrationError) {
            if (error instanceof IntegrationError && error.code === 'not_connected') throw error
            return failedAnswer(error, name, title)
          }
          throw error
        }
      },
    }
    out.push(
      (asks || asksInRuns) && account(server.key) !== 'usable'
        ? {
            tool: connectFirst(tool, title, account(server.key) === 'refused'),
            server: server.key,
            real: tool,
          }
        : { tool, server: server.key }
    )
  }
  return out
}
