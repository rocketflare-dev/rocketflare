/**
 * What an admin, and a person for their own account, chooses for an integration, as its page in
 * Settings and My connections do (`@rocketflare/kit-contracts/routes/integrations`):
 *
 * - `integrations tools <id> [--allow|--ask|--off|--default <tool…>] [--mine]`: Always allow, Needs
 *   approval or Off for each tool. `--mine` is the caller's own account, where `--default` goes back to
 *   the organisation's choice;
 * - `integrations products <id> [--on|--off <product…>]`;
 * - `integrations share <id> <on|off>`: whether agents use the organisation's account for people who
 *   have not connected their own.
 *
 * `<id>` is an integration, or for `tools` and `share` also an AI tool connection's short name. The
 * server decides who may change what; a refusal is its own words.
 */
import {
  type IntegrationMcpServer,
  type IntegrationMcpToolApproval,
  type IntegrationOverviewItem,
  MCP_INTEGRATION_ID,
} from '@rocketflare/kit-contracts/integrations'
import {
  getIntegrationOverviewRoute,
  listIntegrationConnectionsRoute,
  listIntegrationMcpMyToolsRoute,
  listIntegrationMcpServersRoute,
  listIntegrationMcpToolsRoute,
  updateIntegrationInstallationRoute,
  updateIntegrationMcpMyToolsRoute,
  updateIntegrationMcpServerRoute,
  updateIntegrationMcpToolsRoute,
  updateMyIntegrationToolsRoute,
} from '@rocketflare/kit-contracts/routes/integrations'
import { type CommandContext, requireClient } from '../context'
import { CliError } from '../errors'
import { neutralise, renderTable } from '../output'
import { callRoute } from '../routes'

const WORDS: Record<IntegrationMcpToolApproval, string> = {
  allow: 'Always allow',
  ask: 'Needs approval',
  off: 'Off',
}

type Found =
  | { kind: 'integration'; id: string; title: string; item: IntegrationOverviewItem }
  | { kind: 'server'; id: string; title: string; server: IntegrationMcpServer }

/** The integration called `id`, or the AI tool connection with that short name. */
async function find(ctx: CommandContext, id: string): Promise<Found> {
  const client = requireClient(ctx)
  const { data } = await callRoute(client, getIntegrationOverviewRoute, {})
  const item = data.items.find(i => i.integration.id === id)
  if (item) return { kind: 'integration', id, title: item.integration.title, item }
  const servers = await callRoute(client, listIntegrationMcpServersRoute, {})
  const server = servers.data.items.find(s => s.slug === id)
  if (server) return { kind: 'server', id: server.id, title: server.title, server }
  throw new CliError(`No integration called ${neutralise(id)}`, {
    hint: `Run \`${ctx.binName} integrations status\` to see them all.`,
  })
}

/** A person's own connection to an AI tool connection: what their choices are kept on. */
async function ownConnection(
  ctx: CommandContext,
  found: Extract<Found, { kind: 'server' }>
): Promise<string> {
  const { data } = await callRoute(requireClient(ctx), listIntegrationConnectionsRoute, {
    query: { integrationId: MCP_INTEGRATION_ID, owner: 'mine', page: 1, pageSize: 200 },
  })
  const own = data.items.find(c => c.mcpServerId === found.id)
  if (own) return own.id
  throw new CliError(`You have not connected your own ${neutralise(found.title)} account`)
}

interface ToolsOptions {
  allow?: string[]
  ask?: string[]
  off?: string[]
  /** With `mine`: back to the organisation's choice. */
  default?: string[]
  mine?: boolean
}

interface ToolRow {
  name: string
  approval: IntegrationMcpToolApproval
  asksSometimes?: true | undefined
  asksInRuns?: true | undefined
  mine?: IntegrationMcpToolApproval | null | undefined
  warning?: string | undefined
}

/** `integrations tools <id>`: each tool and its choice, after making the choices asked for. */
export async function runIntegrationsTools(
  ctx: CommandContext,
  id: string,
  options: ToolsOptions = {}
): Promise<void> {
  const chosen: { name: string; approval: IntegrationMcpToolApproval | null }[] = [
    ...(options.allow ?? []).map(name => ({ name, approval: 'allow' as const })),
    ...(options.ask ?? []).map(name => ({ name, approval: 'ask' as const })),
    ...(options.off ?? []).map(name => ({ name, approval: 'off' as const })),
    ...(options.default ?? []).map(name => ({ name, approval: null })),
  ]
  const twice = chosen.find((c, i) => chosen.findIndex(o => o.name === c.name) !== i)
  if (twice) throw new CliError(`${neutralise(twice.name)} is given twice`)
  if (options.default?.length && !options.mine) {
    throw new CliError('--default goes with --mine: it puts your own choice back', {
      hint: 'For the organisation, choose --allow, --ask or --off.',
    })
  }
  const client = requireClient(ctx)
  const found = await find(ctx, id)
  const choices = chosen.filter(
    (c): c is { name: string; approval: IntegrationMcpToolApproval } => c.approval !== null
  )

  if (chosen.length > 0) {
    if (found.kind === 'integration') {
      await (options.mine
        ? callRoute(client, updateMyIntegrationToolsRoute, {
            params: { integrationId: found.id },
            body: { tools: chosen },
          })
        : callRoute(client, updateIntegrationInstallationRoute, {
            params: { integrationId: found.id },
            body: {
              policy: {
                tools: Object.fromEntries(choices.map(c => [c.name, { approval: c.approval }])),
              },
            },
          }))
    } else {
      await (options.mine
        ? callRoute(client, updateIntegrationMcpMyToolsRoute, {
            params: { id: await ownConnection(ctx, found) },
            body: { tools: chosen },
          })
        : callRoute(client, updateIntegrationMcpToolsRoute, {
            params: { id: found.id },
            body: { tools: choices },
          }))
    }
  }

  const tools = await listTools(ctx, found, chosen.length > 0, options.mine ?? false)
  // What the page says before Always allow is chosen, said of the tools it was just chosen for.
  const allowed = new Set(options.allow)
  const warnings = tools.flatMap(t =>
    t.warning && allowed.has(t.name) ? [`${neutralise(t.name)}: ${neutralise(t.warning)}`] : []
  )
  ctx.out.data({ items: tools }, () =>
    tools.length === 0
      ? `${neutralise(found.title)} has no tools to choose for.`
      : [
          renderTable(tools, [
            { header: 'Tool', value: t => t.name },
            { header: 'Organisation', value: organisationWord },
            ...(tools.some(t => t.mine !== undefined)
              ? [{ header: 'Yours', value: (t: ToolRow) => (t.mine ? WORDS[t.mine] : '') }]
              : []),
          ]),
          ...warnings,
        ].join('\n')
  )
}

const organisationWord = (tool: ToolRow) =>
  tool.asksSometimes
    ? `${WORDS.ask}, for some uses`
    : tool.asksInRuns
      ? `${WORDS.allow}, asks in agent runs`
      : WORDS[tool.approval]

async function listTools(
  ctx: CommandContext,
  found: Found,
  changed: boolean,
  mine: boolean
): Promise<ToolRow[]> {
  const client = requireClient(ctx)
  if (found.kind === 'integration') {
    const again = changed ? await find(ctx, found.id) : found
    return (again.kind === 'integration' && again.item.declaredTools?.tools) || []
  }
  const { data } = mine
    ? await callRoute(client, listIntegrationMcpMyToolsRoute, {
        params: { id: await ownConnection(ctx, found) },
      })
    : await callRoute(client, listIntegrationMcpToolsRoute, { params: { id: found.id } })
  return data.tools
}

/** `integrations products <id>`: each product and whether it is on, after turning those named. */
export async function runIntegrationsProducts(
  ctx: CommandContext,
  id: string,
  options: { on?: string[]; off?: string[] } = {}
): Promise<void> {
  const both = options.on?.find(key => options.off?.includes(key))
  if (both) throw new CliError(`${neutralise(both)} is given twice`)
  let found = await find(ctx, id)
  if (found.kind === 'server' || !found.item.products) {
    throw new CliError(`${neutralise(found.title)} has no products to turn on or off`)
  }
  const servers = Object.fromEntries([
    ...(options.on ?? []).map(key => [key, true]),
    ...(options.off ?? []).map(key => [key, false]),
  ])
  if (Object.keys(servers).length > 0) {
    await callRoute(requireClient(ctx), updateIntegrationInstallationRoute, {
      params: { integrationId: found.id },
      body: { policy: { servers } },
    })
    found = await find(ctx, id)
  }
  const items = (found.kind === 'integration' && found.item.products) || []
  ctx.out.data({ items }, () =>
    renderTable(items, [
      { header: 'Product', value: p => p.key },
      { header: 'Name', value: p => p.title },
      { header: 'Turned on', value: p => (p.on ? 'Yes' : 'No') },
      { header: 'It may', value: p => p.permissions.join('; ') },
    ])
  )
}

/** `integrations share <id> on|off`: sharing it says what that opens, as the page does. */
export async function runIntegrationsShare(
  ctx: CommandContext,
  id: string,
  to: string
): Promise<void> {
  if (to !== 'on' && to !== 'off') {
    throw new CliError(`Say on or off: ${ctx.binName} integrations share <id> on`)
  }
  const shareOrganisationAccount = to === 'on'
  const client = requireClient(ctx)
  const found = await find(ctx, id)
  const { raw } =
    found.kind === 'integration'
      ? await callRoute(client, updateIntegrationInstallationRoute, {
          params: { integrationId: found.id },
          body: { policy: { shareOrganisationAccount } },
        })
      : await callRoute(client, updateIntegrationMcpServerRoute, {
          params: { id: found.id },
          body: { shareOrganisationAccount },
        })
  const title = neutralise(found.title)
  ctx.out.data(raw, () =>
    shareOrganisationAccount
      ? `The organisation's ${title} account is shared. Anyone who can use ${title} here can ask an agent to read and change whatever that account can.`
      : `The organisation's ${title} account is not shared. Agents ask each person to connect their own.`
  )
}
