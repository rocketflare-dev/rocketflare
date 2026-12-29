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
 * - **A person with no account to use is offered Connect**, not the tool's approval
 *   (`./connect-first.ts`).
 * - **Egress** defaults to accepted: a tool that sends data out and said nothing more gets
 *   `egressAccepted: 'the organisation connected <title>'`.
 * - **A write is gated**: a `sideEffects` tool is `requiresApproval` unless the provider decided
 *   either way (`requiresApproval`, `requiresApprovalWhen`).
 * - **What an admin and the person chose** for each tool (`../native-tools.ts`) replaces that gate, and
 *   is read again before every call.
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
import { requesterMayUse } from '../access'
import { INTEGRATIONS_FEATURE } from '../connections'
import { warningOf } from '../declared-tools'
import type { IntegrationDefinition } from '../define'
import { credentialRefused } from '../mcp'
import { type DeclaredListing, permits, serversOn } from '../mcp-servers'
import {
  buildNativeTools,
  hasNativeTools,
  type NativeTool,
  nativeChoice,
  nativeToolName,
  stillAllowed,
  underChoice,
} from '../native-tools'
import { type IntegrationUnit, registeredIntegrations } from '../registry'
import { type ToolRules, toolRules } from '../tool-rules'
import {
  type ActingRequest,
  type ActingRows,
  connectionsActingFor,
  resolveConnection,
  resolveFrom,
} from './acting'
import { createIntegrationClient } from './client'
import { type Account, connectFirst, notRun } from './connect-first'
import type { ClientEnv } from './env'
import { NotConnectedError } from './errors'
import {
  cachedDeclaredListings,
  cachedDeclaredMcpTools,
  type DeclaredModelTool,
  declaredMcpModelTools,
  isDeclaredMcp,
  listDeclaredMcpTools,
  type McpDefinition,
} from './mcp-declared'
import {
  instructionsTool,
  type LongInstructions,
  MCP_INSTRUCTIONS_TOOL,
  withLongText,
} from './mcp-instructions'
import { policyOf, remoteMcpTools, spokenName } from './mcp-tools'
import { delegating, running } from './running'
import { listFresh, type McpSettings, mcpSettingsOf, queueRelist } from './tool-lists'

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
  const env: ClientEnv = {
    jobs: ctx.platform?.jobs ?? null,
    ...clientEnv,
    db,
    cfg: ctx.cfg as unknown as ClientEnv['cfg'],
    units,
  }
  // One read of the organisation's settings for the whole list.
  let reading: Promise<McpSettings> | undefined
  const settings = () => {
    reading ??= mcpSettingsOf(env, tenantId)
    return reading
  }
  const long: LongInstructions = new Map()
  const longRemote: LongInstructions = new Map()
  // Both start together, so their first reads share a round trip; a remote tool named like a
  // declared one is left out afterwards, never renamed.
  const [declared, remoteAll] = await Promise.all([
    declaredIntegrationTools(ctx, env, long, settings),
    remoteMcpTools(ctx, env, new Set([MCP_INSTRUCTIONS_TOOL]), longRemote, settings).catch(
      (err: unknown) => {
        // One organisation's servers must not take the declared tools down with them. The tool
        // checks build with no database at all, and see no remote tool (there is none to see).
        loggerFor(ctx.cfg, {}).warn({ err }, 'remote MCP tools failed; left out')
        return [] as Tool[]
      }
    ),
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
  withLongText([...declared, ...remote], long)
  const reader = instructionsTool(long)
  return [...declared, ...remote, ...(reader ? [ownTool(reader, KIT_UNIT_IDS.integrations)] : [])]
}

async function declaredIntegrationTools(
  ctx: AgentToolContext,
  env: ClientEnv,
  long: LongInstructions,
  settings: () => Promise<McpSettings>
): Promise<Tool[]> {
  const { db, units } = env
  const tenantId = ctx.scope.tenantId
  const open = new Set(openUnits(ctx).map(u => u.id))
  const declared = registeredIntegrations(units).filter(
    r => open.has(r.unit) && (hasNativeTools(r.definition) || isDeclaredMcp(r.definition))
  )
  if (declared.length === 0) return []
  const person = ctx.actAs?.userId ?? ctx.requester?.userId ?? null
  const on = await toolRules(
    db,
    tenantId,
    person,
    declared.map(r => r.definition.id)
  )
  // Read once for every integration that is on, so a turn's reads do not grow with them.
  const mcp = declared.map(r => r.definition).filter(isDeclaredMcp)
  const [connections, listings] = await Promise.all([
    connectionsActingFor(db, tenantId, person, [...on.keys()]),
    cachedDeclaredListings(
      env,
      tenantId,
      mcp.filter(d => on.has(d.id))
    ),
  ])
  const log = loggerFor(ctx.cfg, {})
  const out: Tool[] = []
  for (const registered of declared) {
    const { definition } = registered
    const rules = on.get(definition.id)
    if (!rules) continue
    // The requester's ability on this integration, as the screens ask it.
    if (!requesterMayUse(ctx, definition.id)) continue
    const rulesNow = async (): Promise<ToolRules> =>
      (await toolRules(db, tenantId, person, [definition.id])).get(definition.id) ?? {
        choices: undefined,
        mine: null,
      }
    const request: ActingRequest = {
      tenantId,
      integrationId: definition.id,
      requesterUserId: ctx.requester?.userId ?? null,
      ...(ctx.actAs && { actAs: ctx.actAs }),
      actor: ctx.actor,
      runId: activeToolAudit()?.runId ?? null,
      modelCall: true,
    }
    const acting: ActingRows = {
      installation: rules.installation,
      rows: connections.filter(c => c.integrationId === definition.id),
    }
    let built: BuiltTools
    try {
      built = isDeclaredMcp(definition)
        ? await declaredMcpTools(ctx, env, definition, request, rules, rulesNow, long, {
            settings: await settings(),
            listing: listings.get(definition.id) as DeclaredListing,
            acting,
          })
        : {
            tools: (await buildNativeTools(definition, ctx, rules)).flatMap(native => {
              const tool = nativeModelTool(native, definition, rules, rulesNow)
              return tool ? [{ tool, server: native.product }] : []
            }),
            acting,
          }
    } catch (err) {
      log.warn({ err, integration: definition.id }, 'integration tools failed; left out')
      continue
    }
    const accounts = new Map<string | null, Account>()
    for (const { tool, server } of built.tools) {
      const account = accounts.get(server) ?? (await accountOf(env, request, built, server))
      accounts.set(server, account)
      const real = wrap(tool, registered, ctx, env, server, 'usable')
      const { handler } = wrap(tool, registered, ctx, env, server, account)
      const offered = account === 'usable' || !handler ? real : connectFirst(real, handler)
      out.push(ownTool(offered, registered.unit))
    }
  }
  return out
}

/** An integration's tools before they are wrapped, and what says whose account would run each. */
interface BuiltTools {
  readonly tools: readonly DeclaredModelTool[]
  readonly acting: ActingRows
  /** The products whose vendor refused the sign-in just now. */
  readonly refused?: ReadonlySet<string | null>
}

/**
 * Does the person asking have an account to run a product's tools with (`./connect-first.ts`)? It is what
 * {@link wrap} resolves again at the call. With nobody asking, nobody could connect one.
 */
async function accountOf(
  env: ClientEnv,
  request: ActingRequest,
  { acting, refused }: BuiltTools,
  server: string | null
): Promise<Account> {
  if (request.requesterUserId === null || request.actAs) return 'usable'
  const found = await resolveFrom(env, { ...request, ...(server && { server }) }, acting)
  if (!found.ok) return 'none'
  return refused?.has(server) ? 'refused' : 'usable'
}

/**
 * A declared MCP integration's model tools (`./mcp-declared.ts`), under the organisation's MCP
 * policy: none while it is `off`. `listing` is what the installation's cache holds, used whatever its
 * age: an old one is fetched again behind the answer (`./tool-lists.ts`), and only a server never listed
 * is asked now, over the connection whoever asks would use.
 */
async function declaredMcpTools(
  ctx: AgentToolContext,
  env: ClientEnv,
  definition: McpDefinition,
  request: ActingRequest,
  rules: ToolRules,
  rulesNow: () => Promise<ToolRules>,
  long: LongInstructions,
  read: {
    readonly settings: McpSettings
    readonly listing: DeclaredListing
    readonly acting: ActingRows
  }
): Promise<BuiltTools> {
  const { tenantId } = request
  const { policy, keepMs } = read.settings
  let { listing, acting } = read
  if (policy === 'off') return { tools: [], acting }
  const now = (env.now ?? (() => new Date()))()
  const old = serversOn(definition, rules).filter(
    s => !listFresh(listing.of(s.key)?.fetchedAt, keepMs, now)
  )
  const refused = new Set<string | null>()
  const account = old.length > 0 ? await resolveFrom(env, request, acting) : null
  if (account?.ok) {
    const { row } = account
    const theirs = old.filter(s => permits(row, s))
    const unlisted = theirs.filter(s => !listing.of(s.key))
    if (theirs.length > unlisted.length) {
      const relist = { tenantId, integrationId: definition.id, connectionId: row.id }
      await queueRelist(env, relist)
    }
    let failed = false
    if (unlisted.length > 0) {
      const client = createIntegrationClient(env, account)
      await Promise.all(
        unlisted.map(s =>
          listDeclaredMcpTools(env, definition, client, row, s.key).catch((err: unknown) => {
            failed = true
            if (credentialRefused(err)) refused.add(s.key)
            loggerFor(ctx.cfg, {}).warn(
              { err, integration: definition.id, server: s.key },
              'declared MCP tools could not be listed'
            )
          })
        )
      )
      listing = await cachedDeclaredMcpTools(env, tenantId, definition)
    }
    // The vendor may have refused the sign-in, and then there is no account to use.
    if (failed) {
      const person = request.actAs?.userId ?? request.requesterUserId
      const rows = await connectionsActingFor(env.db, tenantId, person, [definition.id])
      acting = { ...acting, rows }
    }
  }
  const tools = declaredMcpModelTools(
    ctx,
    env,
    definition,
    delegating(definition.id),
    listing,
    { ...rules, policy },
    async () => {
      const [policyNow, current] = await Promise.all([policyOf(env, tenantId), rulesNow()])
      return { ...current, policy: policyNow }
    },
    long
  )
  return { tools, acting, refused }
}

/**
 * An ordinary tool as somebody's choice leaves it (`../native-tools.ts`), or null when it is Off. The
 * choice is read again at each call, once the connection is known: a tool turned off since refuses, and
 * so does one a person is now asked about, when nobody was asked about this call.
 */
function nativeModelTool(
  { tool: coded, key }: NativeTool,
  definition: IntegrationDefinition,
  rules: ToolRules,
  rulesNow: () => Promise<ToolRules>
): Tool | null {
  const choice = nativeChoice(key, rules)
  const tool = underChoice(coded, choice)
  if (!tool) return null
  const built: Tool = {
    ...tool,
    ...(choice === 'ask' &&
      !tool.approvalMessage && {
        approvalMessage: `Call ${spokenName({ name: coded.name, title: coded.mcp?.title ?? null })} on ${definition.title}?`,
      }),
    ...(rules.mine && {
      ownChoice: {
        integrationId: definition.id,
        mcpServerId: null,
        toolName: key,
        ...warningOf(coded),
      },
    }),
  }
  const handler = coded.handler
  if (!handler) return built
  return {
    ...built,
    async handler(input, call) {
      const current = await rulesNow()
      const own = running.getStore()?.client.connection.ownerType === 'user'
      const now = underChoice(coded, nativeChoice(key, own ? current : { ...current, mine: null }))
      const verdict = stillAllowed(built, now, input, call?.surface)
      if (verdict === 'ok') return handler.call(coded, input, call)
      return JSON.stringify({
        error: 'integration_tool_unavailable',
        hint:
          verdict === 'off'
            ? `This tool of ${definition.title} is turned off. Do not try it again.`
            : `A person is now asked before this use of ${definition.title}. Ask again to use it as it is now.`,
      })
    },
  }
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
  server: string | null,
  account: Account
): Tool {
  const { definition } = registered
  const handler = tool.handler
  const name = nativeToolName(definition.id, tool.name)
  const base: Tool = {
    ...tool,
    name,
    service: definition.title,
    ...(tool.egress && !tool.egressAccepted && !tool.egressGuard
      ? { egressAccepted: `the organisation connected ${definition.title}` }
      : {}),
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
        modelCall: true,
        ...(server && { server }),
      })
      if (!resolution.ok) {
        outer?.note({ integration: definition.id, connectionId: null, actingAs: null })
        return JSON.stringify({ error: resolution.error, hint: resolution.hint })
      }
      if (account !== 'usable') {
        outer?.note({ integration: definition.id, connectionId: null, actingAs: null })
        return notRun(account, definition.title)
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
