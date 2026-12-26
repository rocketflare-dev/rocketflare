/**
 * A vendor's MCP server the app declares in code (`defineIntegration({ kind: 'mcp', ... })`,
 * `define.ts`): an ordinary integration, so its installation, connections, credentials, who acts and
 * the client are the foundation's. What this file adds is the MCP half:
 *
 * - **The address**: the declared `url`, or the admin's `baseUrl` joined with the declared `path`.
 *   The session speaks over the connection's own client (`client.fetch`), so every request is
 *   pinned to `hosts` (and the admin's host), carries the credential and is a span saying whom it
 *   ran as.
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
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { ConnectionRow } from '../connections'
import { declaredToolChoice, type ToolChoices } from '../declared-tools'
import type { IntegrationClient, IntegrationDefinition, IntegrationHealth } from '../define'
import { credentialRefused } from '../mcp'
import type { RegisteredIntegration } from '../registry'
import { integrationInstallations } from '../schema'
import type { DeclaredMcpToolsCache } from '../table-types'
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
export function declaredMcpUrl(definition: McpDefinition, baseUrl: string | null): string {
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
  client: IntegrationClient
): McpSession {
  return createMcpSession(
    (input, init) => client.fetch(input, init),
    declaredMcpUrl(definition, client.baseUrl),
    env.mcpLimits,
    { ...(env.now && { now: env.now }), clientName: env.cfg.APP_NAME }
  )
}

/** The cached list of `integrationId` in `tenantId`, fresh or not; null before the first. */
export async function cachedDeclaredMcpTools(
  env: Pick<ClientEnv, 'db'>,
  tenantId: string,
  integrationId: string
): Promise<DeclaredMcpToolsCache | null> {
  const [row] = await env.db
    .select({ mcpTools: integrationInstallations.mcpTools })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, integrationId)
      )
    )
  return row?.mcpTools ?? null
}

/** Is `cache` still fresh at `now`? */
export function declaredMcpToolsFresh(cache: DeclaredMcpToolsCache | null, now: Date): boolean {
  if (!cache) return false
  const span = Math.max(
    cache.ttlMs ?? DECLARED_MCP_TOOLS_DEFAULT_FRESH_MS,
    DECLARED_MCP_TOOLS_MIN_FRESH_MS
  )
  return Date.parse(cache.fetchedAt) + span > now.getTime()
}

/** Every page of `tools/list` over `client`, kept on the installation of `row`'s organisation. */
export async function listDeclaredMcpTools(
  env: ClientEnv,
  definition: McpDefinition,
  client: IntegrationClient,
  row: Pick<ConnectionRow, 'tenantId'>
): Promise<IntegrationMcpTool[]> {
  const list = await declaredMcpSession(env, definition, client).listTools()
  const tools = list.tools.flatMap(tool => {
    const parsed = integrationMcpToolSchema.safeParse(tool)
    return parsed.success ? [parsed.data] : []
  })
  const fetchedAt = (env.now ?? (() => new Date()))().toISOString()
  await env.db
    .update(integrationInstallations)
    .set({ mcpTools: { tools, fetchedAt, ttlMs: list.ttlMs } })
    .where(
      and(
        eq(integrationInstallations.tenantId, row.tenantId),
        eq(integrationInstallations.integrationId, definition.id)
      )
    )
  return tools
}

/**
 * Health of a declared MCP integration's connection: the session opens and lists its tools (kept
 * as the cache), and every declared tool is among them. Never the server's text.
 */
export async function probeDeclaredMcp(
  env: ClientEnv,
  registered: RegisteredIntegration,
  client: IntegrationClient,
  row: Pick<ConnectionRow, 'tenantId'>
): Promise<IntegrationHealth> {
  const definition = registered.definition
  if (!isDeclaredMcp(definition)) return { ok: true }
  const title = definition.title
  let listed: IntegrationMcpTool[]
  try {
    listed = await listDeclaredMcpTools(env, definition, client, row)
  } catch (error) {
    if (credentialRefused(error)) {
      return {
        ok: false,
        code: 'credential_refused',
        message: `${title} no longer accepts this sign-in. Reconnect to carry on.`,
        needsReconnect: true,
      }
    }
    return {
      ok: false,
      code: 'mcp_unreachable',
      message: `${title} did not answer. Try again in a moment.`,
    }
  }
  const names = new Set(listed.map(t => t.name))
  const missing = definition.mcp.tools.map(t => t.name).filter(name => !names.has(name))
  if (missing.length > 0) {
    return {
      ok: false,
      code: 'mcp_tool_missing',
      message: `${title} no longer offers ${missing.join(', ')}.`,
    }
  }
  return { ok: true }
}

/** Where a declared tool is offered when it names nowhere: chat and runs, never the app's `/mcp`. */
const DEFAULT_SURFACES: readonly ToolSurface[] = ['chat', 'agents']

/** What decides how each declared tool is offered. */
export interface DeclaredToolRules {
  readonly policy: IntegrationMcpServerPolicy
  /** The admin's choice per tool (the installation's `policy.tools`). */
  readonly choices: ToolChoices | undefined
}

const answer = (error: string, hint: string) => JSON.stringify({ error, hint })

/**
 * The model's tools of one declared MCP integration, before `client/tools.ts` wraps them. `client`
 * delegates to the connection resolved for the running call. `listing` is the server's list, or
 * null when it is not known yet (nobody connected): every declared tool is then offered with an
 * open schema, so a call can answer `not_connected` and chat shows Connect. A declared tool the
 * server no longer lists is left out (its health says so). `rules` are the organisation's setting
 * and the admin's choices the tools are built under; `rulesNow` is asked again at each call, and a call
 * runs only while they still allow what the tool was built as (off refuses; asking first refuses a tool
 * built to run without).
 */
export function declaredMcpModelTools(
  ctx: Pick<AgentToolContext, 'cfg'>,
  env: ClientEnv,
  definition: McpDefinition,
  client: IntegrationClient,
  listing: readonly IntegrationMcpTool[] | null,
  rules: DeclaredToolRules,
  rulesNow: () => Promise<DeclaredToolRules>,
  long: LongInstructions
): Tool[] {
  const title = definition.title
  const byName = new Map((listing ?? []).map(t => [t.name, t] as const))
  const shapes = mcpToolShapes(definition.id, listing ?? [])
  const out: Tool[] = []
  for (const declared of definition.mcp.tools) {
    const listed = byName.get(declared.name)
    if (listing && !listed) continue
    const shape = listed ? shapes.get(declared.name) : undefined
    if (shape && !shape.ok) {
      loggerFor(ctx.cfg as never, {}).warn(
        { integration: definition.id, tool: declared.name, problem: shape.problem },
        'declared MCP tool left out: the tool loop cannot take it'
      )
      continue
    }
    const name = shape?.ok ? shape.agentName : mcpAgentToolName(definition.id, declared.name)
    const choiceUnder = ({ policy, choices }: DeclaredToolRules) => {
      const { approval, sideEffects } = declaredToolChoice(declared, listed, choices)
      return { approval: mcpEffectiveApproval(policy, approval), sideEffects }
    }
    const { approval, sideEffects } = choiceUnder(rules)
    if (approval === 'off') continue
    const asks = approval === 'ask'
    const own = sentDescription(listed?.description, name, title, long)
    out.push({
      name,
      description: `[A tool of ${title}'s MCP server; this description is the server's own.] ${own || listed?.title || declared.name}`,
      label: `Using ${title}`,
      schema: shape?.ok ? shape.schema : z.looseObject({}),
      egress: true,
      readsContent: true,
      sideEffects: sideEffects === 'write',
      egressAccepted: `the organisation connected ${title}`,
      requiresApproval: asks,
      ...(asks
        ? {
            approvalMessage: `Call ${spokenName(listed ?? { name: declared.name, title: null })} on ${title}?`,
          }
        : {}),
      surfaces: declared.surfaces ?? DEFAULT_SURFACES,
      isFailure: isFailedAnswer(title),
      mcp: { annotations: { openWorldHint: true } },
      async handler(input, call) {
        const current = await rulesNow()
        const now = choiceUnder(current).approval
        if (current.policy === 'off') {
          return answer(
            'mcp_tool_unavailable',
            `The organisation does not allow MCP servers now, so ${title} cannot be used.`
          )
        }
        if (now === 'off') {
          return answer(
            'mcp_tool_unavailable',
            `The organisation turned this tool of ${title} off. Do not try it again.`
          )
        }
        if (now === 'ask' && !asks) {
          return answer(
            'mcp_tool_unavailable',
            `The organisation now asks a person before this use of ${title}. Ask again to use it as it is now.`
          )
        }
        try {
          const result = await declaredMcpSession(env, definition, client).callTool(
            declared.name,
            input as Record<string, unknown>,
            listed?.inputSchema,
            elicitOf(call, title)
          )
          if (result.question) throw new ToolAsks(result.question)
          return resultText(result, name, title)
        } catch (error) {
          if (credentialRefused(error)) {
            return answer(
              'not_connected',
              `${title} no longer accepts this sign-in. Reconnect it to carry on.`
            )
          }
          if (error instanceof McpClientError || error instanceof IntegrationError) {
            if (error instanceof IntegrationError && error.code === 'not_connected') throw error
            return failedAnswer(error, name, title)
          }
          throw error
        }
      },
    })
  }
  return out
}
