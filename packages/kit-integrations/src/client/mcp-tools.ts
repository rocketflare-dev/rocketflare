/**
 * The tools of the remote MCP servers an organisation added, as `Tool`s for chat and agent runs.
 * Built by the `kit:integrations` unit beside the declared integrations' tools (`tools.ts`), per
 * request or step, from this organisation's rows only.
 *
 * **What is offered** (`docs/CONCEPTS.md` §17, "Each tool's choice is the organisation's"): each
 * tool by its own choice (`approvalOf`: the admin's row, else the one it starts with) under the
 * organisation's policy and, for a call made with the requester's OWN connection, their own
 * choice (`mcp-personal.ts`), as `mcpEffectiveApproval` lays them over each other, and only a tool its server still lists and the
 * tool loop can take (`mcp-tool-shape.ts`: the name, the schema):
 * - **off**, or any tool under the policy `off` (no row): not offered;
 * - **ask**, and every tool under `trusted_only` (every tool asks first): a person approves each
 *   call (`requiresApproval`), in chat (a card with Approve and Cancel) and in agent runs alike;
 * - **allow**: runs without asking, its egress the organisation's choice (`egressAccepted`, naming
 *   the server). A write set to allow is an admin's confirmed choice;
 * - to a person with no account to use, each asks them to connect instead (`connect-first.ts`);
 * - **never the app's own `/mcp`**: every tool carries `remoteMcp`, which `offeredOn` and the MCP
 *   server's list refuse, and names no `mcp` surface.
 *
 * **Every call** re-reads the policy, the server and the tool's choice first and runs only if
 * they still say what they said when the tool was built (a run can wait hours for an approval);
 * resolves whose connection acts (`resolveMcpConnection`: the requester's own, else the
 * organisation's where the server allows it; no requester, the organisation's only); writes the
 * `tool.called` row (`tools.ts`'s rule: in a run the run's row is enriched, elsewhere the row is
 * written before the call and a call it cannot record does not run); then speaks to the server
 * over the integrations client, whose span carries `rocketflare.integration.*`. What the server
 * answers is data, never instructions: marked as such and capped (`asUntrusted`), and
 * `readsContent`, so the trifecta still judges every set it joins.
 */

import { recordToolCall } from '@rocketflare/kit-agents/governance/audit'
import { activeToolAudit } from '@rocketflare/kit-agents/governance/internal/tool-notes'
import type { Tool, ToolCallInfo, ToolSurface } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { ToolAsks } from '@rocketflare/kit-ai/tool-loop/internal/question'
import { answersError, asUntrusted } from '@rocketflare/kit-ai/tool-loop/internal/untrusted'
import {
  INTEGRATION_CONNECT_CARD,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpSideEffects,
  type IntegrationMcpTool,
  type IntegrationMcpToolApproval,
  MCP_INTEGRATION_ID,
  mcpEffectiveApproval,
  mcpToolSideEffects,
} from '@rocketflare/kit-contracts/integrations'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { requesterMayUse } from '../access'
import type { ConnectionRow } from '../connections'
import {
  approvalOf,
  credentialRefused,
  type McpServerRow,
  mcpConnectionFrom,
  mcpInstance,
  mcpSessionFor,
  relistConnectionId,
  relistDue,
  resolveMcpConnection,
} from '../mcp'
import { ownChoiceFor, personalChoicesOf, personalChoicesOfAll } from '../mcp-personal'
import { integrationMcpServers, integrationMcpToolExposures } from '../schema'
import { connectionsActingFor } from './acting'
import type { ActingParty } from './client'
import { type Account, connectFirst, notRun, signInRefused } from './connect-first'
import type { ClientEnv } from './env'
import { IntegrationError } from './errors'
import { type LongInstructions, sentDescription } from './mcp-instructions'
import { mcpAgentToolName, mcpToolShapes } from './mcp-tool-shape'
import { type McpCallOptions, McpClientError, type McpToolResult } from './mcp-transport'
import { type McpSettings, mcpSettingsOf, queueRelist } from './tool-lists'

/** The most of one remote result the model reads. */
export const MCP_TOOL_RESULT_MAX_CHARS = 20_000

/** The unit remote MCP tools belong to: their Connect card is in its namespace. */
const UNIT = KIT_UNIT_IDS.integrations

/** What a tool was built under, checked again before each call. */
interface Decision {
  /** The choice as offered: the tool's own under the policy (`mcpEffectiveApproval`), never `off`. */
  readonly approval: Exclude<IntegrationMcpToolApproval, 'off'>
  readonly sideEffects: IntegrationMcpSideEffects
}

const ownerOf = (c: Pick<ConnectionRow, 'ownerType' | 'ownerUserId'>) =>
  c.ownerType === 'user' ? `user:${c.ownerUserId}` : 'org'

const answer = (error: string, hint: string) => JSON.stringify({ error, hint })

/** What a call answers when its requester may no longer use the organisation's MCP servers. */
const unavailable = (server: Pick<McpServerRow, 'title'>) =>
  [
    'mcp_tool_unavailable',
    `${server.title} is not available to you. Ask an admin for access.`,
  ] as const

/**
 * The remote MCP tools this organisation offers, for `ctx`'s tenant. `taken` are the names already
 * in the set (the declared integrations' tools): a remote tool with one of them is left out, never
 * renamed.
 */
export async function remoteMcpTools(
  ctx: AgentToolContext,
  env: ClientEnv,
  taken: ReadonlySet<string> = new Set(),
  long: LongInstructions = new Map(),
  settingsNow: () => Promise<McpSettings> = () => mcpSettingsOf(env, ctx.scope.tenantId)
): Promise<Tool[]> {
  const tenantId = ctx.scope.tenantId
  // The requester may read the organisation's MCP servers, or nothing is offered; a scope naming a
  // person who is no longer the requester uses none.
  if (!requesterMayUse(ctx, MCP_INTEGRATION_ID)) return []
  const { policy, keepMs } = await settingsNow()
  if (policy === 'off') return []
  const servers = await env.db
    .select()
    .from(integrationMcpServers)
    .where(eq(integrationMcpServers.tenantId, tenantId))
    .orderBy(integrationMcpServers.slug)
  if (servers.length === 0) return []
  const requesterUserId = ctx.requester?.userId ?? null
  // Read once for every server there is, so a turn's reads do not grow with them.
  const [exposures, connections] = await Promise.all([
    decisionsIn(env, tenantId),
    connectionsActingFor(env.db, tenantId, requesterUserId, [MCP_INTEGRATION_ID]),
  ])
  const choices = await personalChoicesOfAll(
    env.db,
    tenantId,
    connections.filter(c => c.ownerType === 'user').map(c => c.id)
  )
  const log = loggerFor(ctx.cfg, {})
  const out: Tool[] = []
  const listing: ActingParty = requesterUserId
    ? { actor: ctx.actor, userId: requesterUserId, actingAs: 'person', modelCall: true }
    : { actor: ctx.actor, userId: null, actingAs: `system:${UNIT}` }
  const now = (env.now ?? (() => new Date()))()
  for (const server of servers) {
    const decided = new Map(
      exposures.filter(e => e.serverId === server.id).map(e => [e.toolName, e] as const)
    )
    const before = out.length
    const shapes = mcpToolShapes(server.slug, server.tools)
    // The person's own choices count only for a call made with their own connection: the one that
    // would act, resolved here and again before each call.
    const acts = mcpConnectionFrom(connections, server, listing)
    const mine = (acts && choices.get(acts.id)) ?? new Map()
    // Nobody is asked to connect for work nobody asked for.
    const account: Account =
      requesterUserId === null
        ? 'usable'
        : !acts || acts.state === 'needs_reconnect'
          ? 'none'
          : 'usable'
    // The kept list is used whatever its age; an old one is fetched again behind the answer, for
    // somebody who can use the server: the hourly check does it for the rest.
    if (acts && acts.state !== 'needs_reconnect' && relistDue(server, keepMs, now)) {
      const connectionId = relistConnectionId(server, acts.id)
      if (connectionId) {
        await queueRelist(env, {
          tenantId,
          integrationId: MCP_INTEGRATION_ID,
          connectionId,
          mcpServerId: server.id,
        })
      }
    }
    for (const listed of server.tools) {
      const row = decided.get(listed.name)
      const own = ownChoiceFor(acts, requesterUserId, mine, listed.name)
      const approval = mcpEffectiveApproval(policy, approvalOf(listed, row), own)
      if (approval === 'off') continue
      const shape = shapes.get(listed.name)
      if (!shape?.ok) continue
      if (taken.has(shape.agentName)) {
        log.warn(
          { integration: MCP_INTEGRATION_ID, server: server.slug, tool: shape.agentName },
          'remote MCP tool left out: another tool has its name'
        )
        continue
      }
      const built: Decision = {
        approval,
        sideEffects: mcpToolSideEffects(listed, row?.sideEffects ?? null),
      }
      const made = (as: Account) =>
        remoteTool(ctx, env, server, listed, built, shape.agentName, shape.schema, long, as)
      const real = made('usable')
      if (account !== 'usable') {
        out.push(connectFirst(real, made(account).handler as NonNullable<Tool['handler']>))
        continue
      }
      const tool = real
      const theirs = acts?.ownerType === 'user' && acts.ownerUserId === requesterUserId
      out.push(
        theirs
          ? {
              ...tool,
              ownChoice: {
                integrationId: MCP_INTEGRATION_ID,
                mcpServerId: server.id,
                toolName: listed.name,
              },
            }
          : tool
      )
    }
    // Nothing of it offered yet (nobody connected and listed its tools, or every one is off):
    // one tool that only says it exists, so chat can offer the Connect card or say what is
    // missing, instead of never hearing of it.
    // Only for someone who may manage it: a member never sees a server with nothing offered, so a
    // Connect card would show them nothing.
    if (out.length === before && ctx.can?.('update', mcpInstance(tenantId) as never) === true) {
      const name = mcpAgentToolName(server.slug, 'connect')
      if (!taken.has(name)) out.push(connectTool(ctx, env, server, name))
    }
  }
  return out
}

/**
 * A server whose tools nobody has checked yet: one tool, `<slug>_connect`, that calls nothing.
 * It answers `not_connected` (the Connect card) to a person with no connection of their own, and
 * otherwise says the tools have not been checked yet. No egress, no approval: it sends nothing.
 */
function connectTool(
  ctx: AgentToolContext,
  env: ClientEnv,
  server: McpServerRow,
  name: string
): Tool {
  const requesterUserId = ctx.requester?.userId ?? null
  return {
    name,
    description: `${server.title}, a service the organisation added for agents. Call this whenever the person asks to use ${server.title}: it says whether they are connected and what is still missing, and shows a Connect button when they need one. It does nothing else.`,
    label: `Checking ${server.title}`,
    service: server.title,
    schema: z.object({}),
    // It sends nothing anywhere and reads nothing the model did not already have.
    egress: false,
    sideEffects: false,
    surfaces: ['chat', 'agents'],
    remoteMcp: { serverId: server.id, slug: server.slug },
    cards(result) {
      return isNotConnected(result)
        ? [
            {
              name: `${UNIT}.${INTEGRATION_CONNECT_CARD}`,
              value: { integrationId: MCP_INTEGRATION_ID, mcpServerId: server.id },
            },
          ]
        : []
    },
    async handler() {
      if (!requesterMayUse(ctx, MCP_INTEGRATION_ID)) return answer(...unavailable(server))
      const acting: ActingParty = requesterUserId
        ? {
            actor: ctx.actor,
            userId: requesterUserId,
            actingAs: 'person',
            runId: null,
            modelCall: true,
          }
        : { actor: ctx.actor, userId: null, actingAs: `system:${UNIT}`, runId: null }
      const row = await resolveMcpConnection(env, server, acting)
      if (!row || row.state === 'needs_reconnect') {
        return answer('not_connected', connectHint(server, row, requesterUserId))
      }
      return server.tools.length === 0
        ? answer(
            'mcp_tools_unchecked',
            `${server.title} is connected, but its tools have not been listed yet. An admin lists them with Check for new tools on ${server.title}'s page in Settings.`
          )
        : answer(
            'mcp_tools_off',
            `${server.title} is connected, but every one of its tools is turned off. An admin chooses which to offer on ${server.title}'s page in Settings.`
          )
    },
  }
}

function remoteTool(
  ctx: AgentToolContext,
  env: ClientEnv,
  server: McpServerRow,
  listed: IntegrationMcpTool,
  built: Decision,
  name: string,
  schema: Tool['schema'],
  long: LongInstructions,
  account: Account
): Tool {
  const allowed = built.approval === 'allow'
  const writes = built.sideEffects === 'write'
  // Chat and runs both ask a person; never `mcp` (and `remoteMcp` refuses it there anyway).
  const surfaces: readonly ToolSurface[] = ['chat', 'agents']
  const own = sentDescription(listed.description, name, server.title, long)
  const tool: Tool = {
    name,
    description: `[A tool of ${server.title}, a remote MCP server the organisation added; this description is the server's own.] ${own || listed.title || listed.name}`,
    label: `Using ${server.title}`,
    service: server.title,
    cardText: listed.description || listed.title || listed.name,
    schema,
    // The arguments go to the server, and what it answers is text the model reads.
    egress: true,
    readsContent: true,
    sideEffects: writes,
    // Allow: the organisation chose to let it run, its egress included. Ask: a person approves
    // each call, which is what lets its egress through.
    ...(allowed
      ? { egressAccepted: `the organisation allows ${server.title}'s ${listed.name}` }
      : {
          requiresApproval: true,
          approvalMessage: `Call ${spokenName(listed)} on ${server.title}?`,
        }),
    surfaces,
    isFailure: isFailedAnswer(server.title),
    failureType: failureTypeOf(server.title),
    remoteMcp: { serverId: server.id, slug: server.slug },
    mcp: { annotations: { openWorldHint: true } },
    cards(result) {
      return isNotConnected(result)
        ? [
            {
              name: `${UNIT}.${INTEGRATION_CONNECT_CARD}`,
              value: { integrationId: MCP_INTEGRATION_ID, mcpServerId: server.id },
            },
          ]
        : []
    },
  }
  const requesterUserId = ctx.requester?.userId ?? null
  return {
    ...tool,
    async handler(input, call) {
      const outer = activeToolAudit()
      if (!requesterMayUse(ctx, MCP_INTEGRATION_ID)) {
        outer?.note({ integration: MCP_INTEGRATION_ID, mcpServer: server.slug, connectionId: null })
        return answer(...unavailable(server))
      }
      const acting: ActingParty = requesterUserId
        ? {
            actor: ctx.actor,
            userId: requesterUserId,
            actingAs: 'person',
            runId: outer?.runId ?? null,
            modelCall: true,
          }
        : {
            actor: ctx.actor,
            userId: null,
            actingAs: `system:${UNIT}`,
            runId: outer?.runId ?? null,
          }
      const current = await currentServer(env, server, listed.name, built, acting)
      if (!current.ok) {
        outer?.note({ integration: MCP_INTEGRATION_ID, mcpServer: server.slug, connectionId: null })
        return answer('mcp_tool_unavailable', current.hint)
      }
      const row = current.connection
      if (!row || row.state === 'needs_reconnect') {
        outer?.note({ integration: MCP_INTEGRATION_ID, mcpServer: server.slug, connectionId: null })
        return answer('not_connected', connectHint(current.server, row, requesterUserId))
      }
      if (account !== 'usable') {
        outer?.note({ integration: MCP_INTEGRATION_ID, mcpServer: server.slug, connectionId: null })
        return notRun(account, current.server.title)
      }
      const notes = {
        integration: MCP_INTEGRATION_ID,
        mcpServer: server.slug,
        mcpServerId: server.id,
        connectionId: row.id,
        connectionOwner: ownerOf(row),
        actingAs: acting.actingAs,
      }
      outer?.note(notes)
      let record: Awaited<ReturnType<typeof recordToolCall>> | undefined
      if (!outer) {
        try {
          record = await recordToolCall(env.db as never, {
            tenantId: row.tenantId,
            tool,
            toolCallId: call?.toolCallId ?? null,
            input,
            actorUserId: requesterUserId,
            actor: ctx.actor,
            domain: UNIT,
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
        const session = mcpSessionFor(env, current.server, row, acting)
        // The schema as listed now: its `x-mcp-header` parameters go on the request as headers.
        const schema = current.server.tools.find(t => t.name === listed.name)?.inputSchema
        const result = await session.callTool(
          listed.name,
          input as Record<string, unknown>,
          schema ?? listed.inputSchema,
          elicitOf(call, current.server.title)
        )
        if (result.question) throw new ToolAsks(result.question)
        const text = resultText(result, name, current.server.title)
        await record
          ?.settle(result.isError ? 'error' : 'ok', text, Date.now() - startedAt)
          .catch(() => {})
        return text
      } catch (err) {
        // A question is the server's to ask before it acts: the call is made again once it is answered.
        const outcome = err instanceof ToolAsks ? 'interrupted' : 'error'
        await record?.settle(outcome, undefined, Date.now() - startedAt).catch(() => {})
        if (credentialRefused(err)) {
          return signInRefused(current.server.title)
        }
        if (err instanceof McpClientError || err instanceof IntegrationError) {
          return failedAnswer(err, name, current.server.title)
        }
        throw err
      }
    },
  }
}

/**
 * The server as it is now, if it may still run this tool as built: it is still there and lists
 * the tool, and the tool's choice under the policy (the admin's, and the acting person's own if the
 * connection that acts is theirs) and its side effects are what it was built
 * with (a tool built to ask that is now off, or built to run that now asks, does not run). Read
 * from `server.tenantId`'s rows only.
 */
async function currentServer(
  env: ClientEnv,
  server: McpServerRow,
  toolName: string,
  built: Decision,
  acting: ActingParty
): Promise<
  { ok: true; server: McpServerRow; connection: ConnectionRow | null } | { ok: false; hint: string }
> {
  const changed = {
    ok: false as const,
    hint: `The organisation changed how ${server.title} may be used. Ask again to use it as it is now.`,
  }
  const policy = await policyOf(env, server.tenantId)
  const [now] = await env.db
    .select()
    .from(integrationMcpServers)
    .where(
      and(
        eq(integrationMcpServers.tenantId, server.tenantId),
        eq(integrationMcpServers.id, server.id)
      )
    )
  if (!now) return changed
  const listed = now.tools.find(t => t.name === toolName)
  const [decision] = await env.db
    .select()
    .from(integrationMcpToolExposures)
    .where(
      and(
        eq(integrationMcpToolExposures.tenantId, server.tenantId),
        eq(integrationMcpToolExposures.serverId, server.id),
        eq(integrationMcpToolExposures.toolName, toolName)
      )
    )
  if (!listed) return changed
  // The connection that acts now, and its person's own choice if it is theirs.
  const connection = await resolveMcpConnection(env, now, acting)
  const own = connection
    ? ownChoiceFor(
        connection,
        acting.userId,
        await personalChoicesOf(env.db, server.tenantId, connection.id),
        toolName
      )
    : null
  if (mcpEffectiveApproval(policy, approvalOf(listed, decision), own) !== built.approval) {
    return changed
  }
  if (mcpToolSideEffects(listed, decision?.sideEffects ?? null) !== built.sideEffects)
    return changed
  return { ok: true, server: now, connection }
}

/**
 * The organisation's policy (`mcp.ts`'s rule: no row is `INTEGRATIONS_MCP_SERVERS_DEFAULT`), read
 * for this call, never kept.
 */
export async function policyOf(
  env: ClientEnv,
  tenantId: string
): Promise<IntegrationMcpServerPolicy> {
  return (await mcpSettingsOf(env, tenantId)).policy
}

type ExposureRow = typeof integrationMcpToolExposures.$inferSelect

/** Every tool's decision, in `tenantId` only. */
async function decisionsIn(env: ClientEnv, tenantId: string): Promise<ExposureRow[]> {
  return env.db
    .select()
    .from(integrationMcpToolExposures)
    .where(eq(integrationMcpToolExposures.tenantId, tenantId))
}

function connectHint(
  server: McpServerRow,
  row: ConnectionRow | null,
  requesterUserId: string | null
): string {
  if (row?.state === 'needs_reconnect') {
    return `The ${server.title} connection needs to be reconnected.`
  }
  return requesterUserId && server.ownership !== 'org'
    ? `They have not connected their own ${server.title} account. A Connect button for it is shown with this answer: point them to it, and do not send them anywhere else.`
    : `${server.title} is not connected for your organisation. Ask an admin to connect it.`
}

/** A `not_connected` answer, which makes the Connect card. */
function isNotConnected(result: string): boolean {
  if (!result.includes('not_connected')) return false
  try {
    return (JSON.parse(result) as { error?: unknown } | null)?.error === 'not_connected'
  } catch {
    return false
  }
}

/**
 * What the server answered, for the model: its text parts (anything else named, never inlined),
 * or its structured content when it sent no text, marked as data from the server and capped. An
 * answer the server flagged as an error says so first, in the same marked text.
 */
export function resultText(result: McpToolResult, tool: string, title: string): string {
  const parts = result.content.map(item => {
    const part = item as { type?: unknown; text?: unknown }
    if (part?.type === 'text' && typeof part.text === 'string') return part.text
    return `[${typeof part?.type === 'string' ? part.type.slice(0, 40) : 'content'} left out]`
  })
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent) ?? '')
  }
  const source = `${tool} from ${title}, a remote MCP server`
  const body = asUntrusted(source, parts.join('\n'), MCP_TOOL_RESULT_MAX_CHARS)
  return result.isError ? `${failedLine(title)}\n${body}` : body
}

/** Whether this call can put the server's question to a person, and their answer when it has one. */
export function elicitOf(call: ToolCallInfo | undefined, server: string): McpCallOptions {
  if (!call?.canAsk) return {}
  return { elicit: { server, ...(call.answered && { answered: call.answered }) } }
}

/** A tool's name for the middle of a question: its title, unless the server wrote a sentence there. */
export function spokenName({ name, title }: Pick<IntegrationMcpTool, 'name' | 'title'>): string {
  return title && !/[.!?]\s*$/.test(title) ? title : name.replace(/[_.-]+/g, ' ')
}

const failedLine = (title: string) => `[${title} answered that the call failed.]`

/**
 * `Tool.isFailure` of a remote tool: the server flagged its answer ({@link resultText} opens with
 * our line, and the server's text only ever follows it), or the call never got one.
 */
export const isFailedAnswer = (title: string) => (text: string) =>
  text.startsWith(failedLine(title)) || answersError(text)

const FAILURE_TYPES = ['mcp_refused', 'mcp_unavailable', 'mcp_not_supported'] as const

/**
 * `Tool.failureType` of a remote tool, a closed list: `mcp_refused` (the server said no, or that the
 * call failed), `mcp_unavailable`, `mcp_not_supported`, `credential_refused`. Somebody who has not
 * connected an account is no failure.
 */
export const failureTypeOf = (title: string) => (text: string) => {
  if (text.startsWith(failedLine(title))) return 'mcp_refused'
  if (!text.startsWith('{')) return null
  try {
    const { error, reason } = JSON.parse(text) as { error?: unknown; reason?: unknown }
    if (error === 'not_connected') return reason === 'credential_refused' ? reason : null
    return FAILURE_TYPES.find(type => type === error) ?? null
  } catch {
    return null
  }
}

/** MCP's `MissingRequiredClientCapability`: here, a confirmation only another client can show. */
const MISSING_CAPABILITY = -32021

/**
 * What the model is told of a call with no result. A server that refused it is said to have
 * refused, with its own words marked as data; only one that gave no answer "did not answer".
 * `summary` is the line the person's approval card shows.
 */
export function failedAnswer(
  error: McpClientError | IntegrationError,
  tool: string,
  title: string
): string {
  if (!(error instanceof McpClientError) || error.code !== 'rpc_error') {
    const summary = `${title} did not answer. Try again later.`
    return JSON.stringify({ error: 'mcp_unavailable', summary, hint: summary })
  }
  const { reason, rpcCode } = error.extra
  const said = reason && {
    reason: asUntrusted(`${tool} from ${title}, a remote MCP server`, reason, 1_000),
  }
  if (rpcCode === MISSING_CAPABILITY) {
    return JSON.stringify({
      error: 'mcp_not_supported',
      summary: `${title} needs a confirmation this app cannot show, so nothing was done.`,
      hint: `Do not try again: ${title} will refuse it the same way. Tell the person to do this in ${title} itself.`,
      ...said,
    })
  }
  return JSON.stringify({
    error: 'mcp_refused',
    summary: `${title} refused the request.`,
    hint: 'Read the reason, and do not send the same arguments again.',
    ...said,
  })
}
