/**
 * The CLI's `integrations list | status | test`, over the existing routes and contracts
 * (`@rocketflare/kit-contracts/routes/integrations`): the connections the key's organisation (and
 * its owner) may see, one integration's or every integration's state at a glance, and the health
 * check of one connection now. States are worded as the screens word them
 * (`INTEGRATION_STATE_LABELS`); a credential never comes back from the server, so none is printed.
 */
import {
  INTEGRATION_STATE_LABELS,
  type IntegrationConnectionState,
} from '@rocketflare/kit-contracts/integrations'
import {
  getIntegrationOverviewRoute,
  listIntegrationConnectionsRoute,
  testIntegrationConnectionRoute,
} from '@rocketflare/kit-contracts/routes/integrations'
import chalk from 'chalk'
import { type CommandContext, requireClient } from '../context'
import { CliError } from '../errors'
import { formatDate, formatPagination, neutralise, renderTable } from '../output'
import { callRoute } from '../routes'

const word = (state: IntegrationConnectionState) => INTEGRATION_STATE_LABELS[state]
const tint = (state: IntegrationConnectionState) => (text: string) =>
  state === 'healthy'
    ? chalk.green(text)
    : state === 'disconnected'
      ? chalk.dim(text)
      : state === 'needs_reconnect'
        ? chalk.red(text)
        : chalk.yellow(text)

interface ListOptions {
  integration?: string
  owner?: 'org' | 'mine' | 'all'
  page?: number
  pageSize?: number
}

/** `integrations list [--integration <id>] [--owner org|mine|all]`: connections, one per row. */
export async function runIntegrationsList(
  ctx: CommandContext,
  options: ListOptions = {}
): Promise<void> {
  if (options.owner && !['org', 'mine', 'all'].includes(options.owner)) {
    throw new CliError('--owner is org, mine or all')
  }
  const { data, raw } = await callRoute(requireClient(ctx), listIntegrationConnectionsRoute, {
    query: {
      integrationId: options.integration,
      owner: options.owner ?? 'all',
      page: options.page ?? 1,
      pageSize: options.pageSize ?? 25,
    },
  })
  ctx.out.data(raw, () =>
    renderTable(data.items, [
      { header: 'Id', value: c => c.id },
      { header: 'Integration', value: c => c.integrationId },
      { header: 'Name', value: c => c.label },
      { header: 'Belongs to', value: c => (c.ownerType === 'org' ? 'Organisation' : 'A person') },
      { header: 'Status', value: c => word(c.state), style: (t, c) => tint(c.state)(t) },
      { header: 'Last used', value: c => formatDate(c.lastUsedAt) },
    ])
  )
  ctx.out.text(formatPagination(data.pagination))
}

/** `integrations status [<id>]`: each integration, whether it is on, and its connections by state. */
export async function runIntegrationsStatus(
  ctx: CommandContext,
  integrationId?: string
): Promise<void> {
  const { data, raw } = await callRoute(requireClient(ctx), getIntegrationOverviewRoute, {})
  const items = integrationId
    ? data.items.filter(i => i.integration.id === integrationId)
    : data.items
  if (integrationId && items.length === 0) {
    throw new CliError(`No integration called ${neutralise(integrationId)}`, {
      hint: `Run \`${ctx.binName} integrations status\` to see them all.`,
    })
  }
  ctx.out.data(integrationId ? { ...raw, items } : raw, () =>
    renderTable(items, [
      { header: 'Integration', value: i => i.integration.id },
      { header: 'Name', value: i => i.integration.title },
      {
        header: 'Turned on',
        value: i =>
          !i.integration.available ? 'Not set up' : i.installation?.enabled ? 'Yes' : 'No',
      },
      {
        header: 'Connections',
        value: i => {
          const all = [...i.organisationConnections, ...i.myConnections]
          if (all.length === 0) return 'None'
          const tally = new Map<string, number>()
          for (const c of all) tally.set(word(c.state), (tally.get(word(c.state)) ?? 0) + 1)
          return [...tally].map(([label, n]) => `${n} ${label.toLowerCase()}`).join(', ')
        },
      },
    ])
  )
}

/** `integrations test <connectionId>`: check one connection now. Exits 1 when it is not working. */
export async function runIntegrationsTest(
  ctx: CommandContext,
  connectionId: string
): Promise<void> {
  if (!connectionId) {
    throw new CliError(`Give the connection id: ${ctx.binName} integrations test <connectionId>`)
  }
  const { data, raw } = await callRoute(requireClient(ctx), testIntegrationConnectionRoute, {
    params: { id: connectionId },
  })
  ctx.out.data(raw, () => {
    const head = `${tint(data.state)(word(data.state))}  checked ${formatDate(data.checkedAt)}`
    return data.problem ? `${head}\n${neutralise(data.problem.message)}` : head
  })
  if (data.state !== 'healthy') {
    throw new CliError(`${word(data.state)}: this connection is not working`, {
      hint: data.problem ? undefined : 'Reconnect it in Settings, then test again.',
    })
  }
}
