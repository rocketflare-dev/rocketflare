/**
 * An integration's tools, wired for chat, agent runs and the MCP server. The kit unit
 * `kit:integrations` builds them (`unit.ts`: `tools`) for every integration a plugin or domain
 * declares (`define.ts`: `tools(ctx, client)`), and the one tool list every surface reads
 * (`buildAgentTools`) carries them, so a provider writes its tools once.
 *
 * What the kit adds to what the provider wrote:
 * - **The name** gets the integration id as a namespace (`xero_list_invoices`).
 * - **Who acts is resolved per call** (`acting.ts`), not when the list is built: the person's own
 *   connection, the organisation's, or none, which answers `{ error: 'not_connected', hint }`
 *   without running the handler. The `client` the provider's builder was handed delegates to the
 *   connection resolved for the running call.
 * - **Egress** defaults to accepted: a tool that sends data out and said nothing more gets
 *   `egressAccepted: 'the organisation connected <title>'`.
 * - **A write is gated**: a `sideEffects` tool is `requiresApproval` unless the provider decided
 *   either way (`requiresApproval`, `requiresApprovalWhen`).
 * - **The record is one thread.** Inside a run the existing `tool.called` row is enriched with
 *   `integration`, `connectionId`, `connectionOwner` and `actingAs` (and the run's `tool.end`
 *   event with the same). Where nothing records the call (chat, MCP) the same `tool.called` row
 *   is written with `runId` null before the handler runs, and a call whose row cannot be written
 *   does not run. Never a second row.
 *
 * A declared MCP integration's tools are the server's, named in its declaration
 * (`./mcp-declared.ts`), built here under the organisation's MCP policy and wrapped the same way.
 * The remote MCP servers an organisation added are built beside them (`./mcp-tools.ts`), under the
 * same record and the organisation's own policy and each tool's choice.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { recordToolCall } from '@rocketflare/kit-agents/governance/audit'
import { activeToolAudit } from '@rocketflare/kit-agents/governance/internal/tool-notes'
import { openUnits, ownTool } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { ToolAsks } from '@rocketflare/kit-ai/tool-loop/internal/question'
import { INTEGRATION_CONNECT_CARD } from '@rocketflare/kit-contracts/integrations'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import { requesterMayUse } from '../access'
import { INTEGRATIONS_FEATURE } from '../connections'
import type { IntegrationClient } from '../define'
import { ownDeclaredChoices } from '../mcp-personal'
import { permits, serversOn } from '../mcp-servers'
import { type IntegrationUnit, registeredIntegrations } from '../registry'
import { integrationInstallations } from '../schema'
import { resolveConnection } from './acting'
import { createIntegrationClient } from './client'
import type { ClientEnv } from './env'
import { IntegrationError, NotConnectedError } from './errors'
import {
  cachedDeclaredMcpTools,
  type DeclaredModelTool,
  declaredMcpModelTools,
  declaredMcpToolsFresh,
  isDeclaredMcp,
  listDeclaredMcpTools,
} from './mcp-declared'
import { instructionsTool, type LongInstructions, MCP_INSTRUCTIONS_TOOL } from './mcp-instructions'
import { policyOf, remoteMcpTools } from './mcp-tools'

/** The connection a running tool call resolved: what the provider's `client` delegates to. */
const running = new AsyncLocalStorage<{ client: IntegrationClient }>()

function delegating(integrationId: string): IntegrationClient {
  const current = () => {
    const store = running.getStore()
    if (!store) {
      throw new IntegrationError(
        'not_connected',
        `The ${integrationId} client is only usable while one of its tools runs`
      )
    }
    return store.client
  }
  return {
    fetch: (input, init) => current().fetch(input, init),
    credentials: () => current().credentials(),
    sdk: factory => current().sdk(factory),
    get connection() {
      return current().connection
    },
    get actingAs() {
      return current().actingAs
    },
    get baseUrl() {
      return current().baseUrl
    },
    get environment() {
      return current().environment
    },
    settings: () => current().settings(),
  }
}

/** What a call answers when its requester may no longer use the integration. */
const UNAVAILABLE_HINT = 'This integration is not available to you. Ask an admin for access.'

const ownerOf = (c: { ownerType: 'org' | 'user'; ownerUserId: string | null }) =>
  c.ownerType === 'user' ? `user:${c.ownerUserId}` : 'org'

/**
 * The tools of every integration the open units declare and this organisation has turned on, then
 * those of the remote MCP servers it added (`./mcp-tools.ts`). Behind the `integrations` flag.
 */
export async function integrationTools(
  ctx: AgentToolContext,
  clientEnv: Omit<ClientEnv, 'db' | 'cfg' | 'units'> = {}
): Promise<Tool[]> {
  const units = ctx.units as unknown as readonly IntegrationUnit[]
  const tenantId = ctx.scope.tenantId
  const features = ctx.features ?? (await tenantFeatures(ctx.db, ctx.cfg, ctx, tenantId))
  if (!features.includes(INTEGRATIONS_FEATURE)) return []
  const db = ctx.db as unknown as ClientEnv['db']
  const env: ClientEnv = { ...clientEnv, db, cfg: ctx.cfg as unknown as ClientEnv['cfg'], units }
  // Both start together, so their first reads share a round trip; a remote tool named like a
  // declared one is left out afterwards, never renamed.
  const long: LongInstructions = new Map()
  const longRemote: LongInstructions = new Map()
  const [declared, remoteAll] = await Promise.all([
    declaredIntegrationTools(ctx, env, long),
    remoteMcpTools(ctx, env, new Set([MCP_INSTRUCTIONS_TOOL]), longRemote).catch((err: unknown) => {
      // One organisation's servers must not take the declared tools down with them. The tool
      // checks build with no database at all, and see no remote tool (there is none to see).
      loggerFor(ctx.cfg, {}).warn({ err }, 'remote MCP tools failed; left out')
      return [] as Tool[]
    }),
  ])
  const taken = new Set(declared.map(t => t.name))
  const remote = remoteAll.filter(tool => {
    if (!taken.has(tool.name)) return true
    loggerFor(ctx.cfg, {}).warn(
      { tool: tool.name },
      'remote MCP tool left out: another tool has its name'
    )
    return false
  })
  for (const { name } of remote) {
    const text = longRemote.get(name)
    if (text) long.set(name, text)
  }
  const reader = instructionsTool(long)
  return [...declared, ...remote, ...(reader ? [ownTool(reader, KIT_UNIT_IDS.integrations)] : [])]
}

async function declaredIntegrationTools(
  ctx: AgentToolContext,
  env: ClientEnv,
  long: LongInstructions
): Promise<Tool[]> {
  const { db, units } = env
  const tenantId = ctx.scope.tenantId
  const open = new Set(openUnits(ctx).map(u => u.id))
  const declared = registeredIntegrations(units).filter(
    r => open.has(r.unit) && (r.definition.tools || isDeclaredMcp(r.definition))
  )
  if (declared.length === 0) return []
  const on = new Set(
    (
      await db
        .select({ id: integrationInstallations.integrationId })
        .from(integrationInstallations)
        .where(
          and(
            eq(integrationInstallations.tenantId, tenantId),
            eq(integrationInstallations.enabled, true)
          )
        )
    ).map(r => r.id)
  )
  const log = loggerFor(ctx.cfg, {})
  const out: Tool[] = []
  for (const registered of declared) {
    const { definition } = registered
    if (!on.has(definition.id)) continue
    // The requester's ability on this integration, as the screens ask it.
    if (!requesterMayUse(ctx, definition.id)) continue
    let built: readonly { readonly tool: Tool; readonly server: string | null }[]
    try {
      built = isDeclaredMcp(definition)
        ? await declaredMcpTools(ctx, env, registered, long)
        : ((await definition.tools?.(ctx, delegating(definition.id))) ?? []).map(tool => ({
            tool,
            server: null,
          }))
    } catch (err) {
      log.warn({ err, integration: definition.id }, 'integration tools failed; left out')
      continue
    }
    for (const { tool, server } of built) {
      out.push(ownTool(wrap(tool, registered, ctx, env, server), registered.unit))
    }
  }
  return out
}

/**
 * A declared MCP integration's model tools (`./mcp-declared.ts`), under the organisation's MCP
 * policy: none while it is `off`. The server's list comes from the installation's cache; a stale or
 * missing one is listed again over the connection whoever asks would use, and a failure falls back
 * to what the cache held.
 */
async function declaredMcpTools(
  ctx: AgentToolContext,
  env: ClientEnv,
  registered: ReturnType<typeof registeredIntegrations>[number],
  long: LongInstructions
): Promise<DeclaredModelTool[]> {
  const { definition } = registered
  if (!isDeclaredMcp(definition)) return []
  const tenantId = ctx.scope.tenantId
  const rulesNow = async () => {
    const [policy, [row], mine] = await Promise.all([
      policyOf(env, tenantId),
      env.db
        .select({ policy: integrationInstallations.policy })
        .from(integrationInstallations)
        .where(
          and(
            eq(integrationInstallations.tenantId, tenantId),
            eq(integrationInstallations.integrationId, definition.id)
          )
        ),
      ownDeclaredChoices(
        env.db,
        tenantId,
        ctx.actAs?.userId ?? ctx.requester?.userId ?? null,
        definition.id
      ),
    ])
    return { policy, choices: row?.policy.tools, servers: row?.policy.servers, mine }
  }
  const rules = await rulesNow()
  if (rules.policy === 'off') return []
  const now = (env.now ?? (() => new Date()))()
  let listing = await cachedDeclaredMcpTools(env, tenantId, definition)
  const stale = serversOn(definition, rules).filter(
    s => !declaredMcpToolsFresh(listing.of(s.key), now)
  )
  if (stale.length > 0) {
    const resolution = await resolveConnection(env, {
      tenantId,
      integrationId: definition.id,
      requesterUserId: ctx.requester?.userId ?? null,
      ...(ctx.actAs && { actAs: ctx.actAs }),
      actor: ctx.actor,
      runId: activeToolAudit()?.runId ?? null,
    })
    if (resolution.ok) {
      const client = createIntegrationClient(env, resolution)
      const { row } = resolution
      await Promise.all(
        stale
          .filter(s => permits(row, s))
          .map(s =>
            listDeclaredMcpTools(env, definition, client, row, s.key).catch((err: unknown) => {
              loggerFor(ctx.cfg, {}).warn(
                { err, integration: definition.id, server: s.key },
                'declared MCP tools could not be listed; the cached list stands'
              )
            })
          )
      )
      listing = await cachedDeclaredMcpTools(env, tenantId, definition)
    }
  }
  return declaredMcpModelTools(
    ctx,
    env,
    definition,
    delegating(definition.id),
    listing,
    rules,
    rulesNow,
    long
  )
}

function isNotConnected(result: string): boolean {
  if (!result.includes('not_connected')) return false
  try {
    return (JSON.parse(result) as { error?: unknown } | null)?.error === 'not_connected'
  } catch {
    return false
  }
}

function wrap(
  tool: Tool,
  registered: ReturnType<typeof registeredIntegrations>[number],
  ctx: AgentToolContext,
  env: ClientEnv,
  server: string | null
): Tool {
  const { definition } = registered
  const handler = tool.handler
  const name = tool.name.startsWith(`${definition.id}_`)
    ? tool.name
    : `${definition.id}_${tool.name}`
  const gated =
    tool.sideEffects === true &&
    tool.requiresApproval === undefined &&
    tool.requiresApprovalWhen === undefined
  const base: Tool = {
    ...tool,
    name,
    ...(tool.egress && !tool.egressAccepted && !tool.egressGuard
      ? { egressAccepted: `the organisation connected ${definition.title}` }
      : {}),
    ...(gated ? { requiresApproval: true } : {}),
    // The provider's own cards stay; a `not_connected` answer adds the Connect card.
    cards(result, input) {
      const own = tool.cards?.(result, input) ?? []
      return isNotConnected(result)
        ? [
            ...own,
            {
              name: `${registered.unit}.${INTEGRATION_CONNECT_CARD}`,
              value: { integrationId: definition.id },
            },
          ]
        : own
    },
  }
  if (!handler) return base
  const requesterUserId = ctx.requester?.userId ?? null
  return {
    ...base,
    async handler(input, call) {
      const outer = activeToolAudit()
      if (!requesterMayUse(ctx, definition.id)) {
        outer?.note({ integration: definition.id, connectionId: null, actingAs: null })
        return JSON.stringify({ error: 'integration_unavailable', hint: UNAVAILABLE_HINT })
      }
      const resolution = await resolveConnection(env, {
        tenantId: ctx.scope.tenantId,
        integrationId: definition.id,
        requesterUserId,
        ...(ctx.actAs && { actAs: ctx.actAs }),
        actor: ctx.actor,
        runId: outer?.runId ?? null,
        ...(server && { server }),
      })
      if (!resolution.ok) {
        outer?.note({ integration: definition.id, connectionId: null, actingAs: null })
        return JSON.stringify({ error: resolution.error, hint: resolution.hint })
      }
      const { row, acting } = resolution
      const notes = {
        integration: definition.id,
        connectionId: row.id,
        connectionOwner: ownerOf(row),
        actingAs: acting.actingAs,
      }
      outer?.note(notes)
      const client = createIntegrationClient(env, resolution)
      let record: Awaited<ReturnType<typeof recordToolCall>> | undefined
      if (!outer) {
        try {
          record = await recordToolCall(env.db as never, {
            tenantId: row.tenantId,
            tool: base,
            toolCallId: call?.toolCallId ?? null,
            input,
            actorUserId: requesterUserId,
            actor: ctx.actor,
            domain: registered.unit,
            fullArgs:
              (ctx.cfg as { AGENT_AUDIT_FULL_ARGS?: boolean }).AGENT_AUDIT_FULL_ARGS === true,
            data: notes,
          })
        } catch (err) {
          loggerFor(ctx.cfg, {}).error({ err, tool: name }, 'audit: could not record a tool call')
          throw new Error('This call could not be recorded in the audit log, so it did not run.')
        }
      }
      const startedAt = Date.now()
      try {
        const text = await running.run({ client }, () => handler.call(tool, input, call))
        await record?.settle('ok', text, Date.now() - startedAt).catch(() => {})
        return text
      } catch (err) {
        const outcome = err instanceof ToolAsks ? 'interrupted' : 'error'
        await record?.settle(outcome, undefined, Date.now() - startedAt).catch(() => {})
        if (err instanceof NotConnectedError) {
          return JSON.stringify({ error: 'not_connected', hint: err.hint })
        }
        throw err
      }
    },
  }
}
