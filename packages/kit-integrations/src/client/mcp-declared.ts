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
 * - **The tool list**: `tools/list`, kept on the installation (`mcp_tools`) for as long as the
 *   organisation's setting says (`tool-lists.ts`), fetched again by a job, by the hourly check, by a
 *   person's Test connection, and when code names a tool it does not hold. The server's word: shown
 *   to the model as data, never trusted.
 * - **Health**: a session opens and lists its tools; a declared tool the server no longer lists is
 *   a plain problem ("Acme no longer offers create_issue."), not a reconnect.
 * - **The model's tools**: one per declared tool, `<id>_<tool>`, with the server's description and
 *   schema (checked and capped, `mcp-tool-shape.ts`), `readsContent`, egress accepted naming the
 *   integration (a declared integration's trust), and the approval the declaration set: `ask`, or
 *   `never` chosen per tool; absent, only a tool the server marks read-only runs without asking.
 *   An admin's own choice per tool (`declared-tools.ts`) stands over it, and the organisation's
 *   "every tool asks first" (`trusted_only`) makes every one ask, `never` too.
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
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ConnectionRow } from '../connections'
import { declaredToolChoice, warningOf } from '../declared-tools'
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
import { signInRefused } from './connect-first'
import type { ClientEnv } from './env'
import { IntegrationError } from './errors'
import { type LongInstructions, sentDescription } from './mcp-instructions'
import { mcpAgentToolName, mcpToolShapes } from './mcp-tool-shape'
import {
  elicitOf,
  failedAnswer,
  failureTypeOf,
  isFailedAnswer,
  resultText,
  spokenName,
} from './mcp-tools'
import { createMcpSession, McpClientError, type McpSession } from './mcp-transport'
import { listFresh, mcpSettingsOf } from './tool-lists'

export type { DeclaredMcpToolsCache }

export type McpDefinition = IntegrationDefinition & {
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
    // One product's server failing says nothing of the others behind the sign-in; the check names it.
    (input, init) =>
      client.fetch(input, key === null ? init : { ...init, countsForHealth: false, product: key }),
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
  return (await cachedDeclaredListings(env, tenantId, [definition])).get(
    definition.id
  ) as DeclaredListing
}

/** {@link cachedDeclaredMcpTools} of several integrations, by id, in one query. */
export async function cachedDeclaredListings(
  env: Pick<ClientEnv, 'db'>,
  tenantId: string,
  definitions: readonly McpDefinition[]
): Promise<Map<string, DeclaredListing>> {
  const rows =
    definitions.length === 0
      ? []
      : await env.db
          .select({
            id: integrationInstallations.integrationId,
            mcpTools: integrationInstallations.mcpTools,
          })
          .from(integrationInstallations)
          .where(
            and(
              eq(integrationInstallations.tenantId, tenantId),
              inArray(
                integrationInstallations.integrationId,
                definitions.map(d => d.id)
              )
            )
          )
  const kept = new Map(rows.map(r => [r.id, r.mcpTools]))
  return new Map(definitions.map(d => [d.id, declaredListing(d, kept.get(d.id) ?? null)]))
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
          : sql`(coalesce(${column}, '{}'::jsonb) - 'tools' - 'fetchedAt' - 'ttlMs') || jsonb_build_object('servers', coalesce(${column} -> 'servers', '{}'::jsonb) || ${JSON.stringify({ [key]: kept })}::jsonb)`,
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
 *
 * `scheduled` (the hourly check) asks only for the lists older than the organisation keeps them, so a
 * workspace's many connections do not each fetch the same ones; with none old it opens one session,
 * which proves the sign-in. A declared tool missing from a kept list is still said.
 */
export async function probeDeclaredMcp(
  env: ClientEnv,
  registered: RegisteredIntegration,
  client: IntegrationClient,
  row: Pick<ConnectionRow, 'tenantId' | 'scopes'>,
  options: { readonly scheduled?: boolean } = {}
): Promise<IntegrationHealth> {
  const definition = registered.definition
  if (!isDeclaredMcp(definition)) return { ok: true }
  const title = definition.title
  const [[installation], settings] = await Promise.all([
    env.db
      .select({
        policy: integrationInstallations.policy,
        mcpTools: integrationInstallations.mcpTools,
      })
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, row.tenantId),
          eq(integrationInstallations.integrationId, definition.id)
        )
      ),
    options.scheduled ? mcpSettingsOf(env, row.tenantId) : null,
  ])
  const servers = serversOn(definition, installation?.policy).filter(s => permits(row, s))
  const checked = (server: DeclaredMcpServer, listed: readonly IntegrationMcpTool[]) => {
    const names = new Set(listed.map(t => qualifiedTool(server.key, t.name)))
    const missing = definition.mcp.tools.flatMap(({ name }) => {
      const of = serverOfTool(definition, name)
      return of?.server.key === server.key && !names.has(name) ? [of.tool] : []
    })
    return { server, code: missing.length > 0 ? ('mcp_tool_missing' as const) : null, missing }
  }
  const attempt = async (
    server: DeclaredMcpServer,
    ask: () => Promise<readonly IntegrationMcpTool[]>
  ): Promise<ServerCheck> => {
    try {
      return checked(server, await ask())
    } catch (error) {
      const code = credentialRefused(error) ? 'credential_refused' : 'mcp_unreachable'
      return { server, code, missing: [] }
    }
  }
  const list = (server: DeclaredMcpServer) =>
    attempt(server, () => listDeclaredMcpTools(env, definition, client, row, server.key))
  let checks: ServerCheck[]
  if (settings) {
    const kept = declaredListing(definition, installation?.mcpTools ?? null)
    const now = (env.now ?? (() => new Date()))()
    const old = servers.filter(s => !listFresh(kept.of(s.key)?.fetchedAt, settings.keepMs, now))
    const fresh = servers.filter(s => !old.includes(s))
    checks = await Promise.all(old.map(list))
    // One session is enough to prove the sign-in; the next server is asked only when one fails.
    for (const server of fresh) {
      const tools = kept.of(server.key)?.tools ?? []
      const proven = checks.some(c => c.code === null || c.code === 'mcp_tool_missing')
      checks.push(
        proven
          ? checked(server, tools)
          : await attempt(server, async () => {
              await declaredMcpSession(env, definition, client, server.key).open()
              return tools
            })
      )
    }
  } else {
    checks = await Promise.all(servers.map(list))
  }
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
}

const answer = (error: string, hint: string) => JSON.stringify({ error, hint })

/**
 * The model's tools of one declared MCP integration, before `client/tools.ts` wraps them. `client`
 * delegates to the connection resolved for the running call. `listing` is what the servers last
 * listed. One not listed yet (nobody connected) has every declared tool offered with an open
 * schema, so a call can answer `not_connected` and chat shows Connect. A declared tool its server no
 * longer lists is left out (its health says so), as is every tool of a product that is off. `rules` are the organisation's setting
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
  long: LongInstructions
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
      cardText: listed?.description || listed?.title || of.tool,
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
        ownChoice: {
          integrationId: definition.id,
          mcpServerId: null,
          toolName: declared.name,
          ...warningOf(declared),
        },
      }),
      surfaces: declared.surfaces ?? DEFAULT_SURFACES,
      isFailure: isFailedAnswer(title),
      failureType: failureTypeOf(title),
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
    out.push({ tool, server: server.key })
  }
  return out
}
