/**
 * The CLI's `integrations list | status | test`, over the existing routes and contracts
 * (`@rocketflare/kit-contracts/routes/integrations`): the connections the key's organisation (and
 * its owner) may see, one integration's or every integration's state at a glance, and the health
 * check of one connection now. States are worded as the screens word them
 * (`INTEGRATION_STATE_LABELS`); a credential never comes back from the server, so none is printed.
 *
 * `integrations connect <id>` connects an API-key integration through the routes the screen uses
 * (`POST /api/integrations/:id/connections`, `PUT /api/integrations/:id/installation`). The key comes from stdin or
 * `--key-file`, never an argument (an argument is in the shell history and the process list), and
 * is never printed or logged.
 *
 * `integrations settings <id> [name=value …]` shows an integration's own settings, or changes them
 * as the admin's form does.
 */
import { readFile } from 'node:fs/promises'
import {
  INTEGRATION_STATE_LABELS,
  type IntegrationConnectionState,
  integrationWebhookAppPath,
} from '@rocketflare/kit-contracts/integrations'
import {
  getIntegrationOverviewRoute,
  listIntegrationConnectionsRoute,
  listIntegrationWebhookEndpointsRoute,
  startIntegrationConnectionRoute,
  testIntegrationConnectionRoute,
  updateIntegrationInstallationRoute,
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
  ctx.out.data(integrationId ? { items } : raw, () =>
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

/**
 * `integrations endpoints [<integration>]`: the address each integration's vendor sends updates to,
 * for pasting into the vendor, or for a tunnel in local development. One row per connection for an
 * integration that has an address of its own, one per integration where the whole app shares one.
 */
export async function runIntegrationsEndpoints(
  ctx: CommandContext,
  integrationId?: string
): Promise<void> {
  const client = requireClient(ctx)
  const { data: overview } = await callRoute(client, getIntegrationOverviewRoute, {})
  const items = overview.items.filter(
    i => i.integration.webhooks && (!integrationId || i.integration.id === integrationId)
  )
  if (integrationId && items.length === 0) {
    throw new CliError(`${neutralise(integrationId)} does not receive updates`, {
      hint: `Run \`${ctx.binName} integrations status\` to see the integrations.`,
    })
  }
  const origin = new URL(ctx.config.serverUrl).origin
  const rows: { integration: string; name: string; address: string; sending: string }[] = []
  for (const item of items) {
    const { integration } = item
    if (integration.webhooks?.mode === 'app') {
      rows.push({
        integration: integration.id,
        name: 'Every organisation',
        address: `${origin}${integrationWebhookAppPath(integration.id)}`,
        sending: 'Set up once by the operator',
      })
      continue
    }
    const { data } = await callRoute(client, listIntegrationWebhookEndpointsRoute, {
      query: { integrationId: integration.id },
    })
    for (const endpoint of data.items) {
      const label = [...item.organisationConnections, ...item.myConnections].find(
        c => c.id === endpoint.connectionId
      )?.label
      rows.push({
        integration: integration.id,
        name: label ?? endpoint.connectionId,
        address: endpoint.url,
        sending: !integration.webhooks?.subscribes
          ? 'Give this address to the vendor'
          : endpoint.subscriptionId
            ? 'On'
            : 'Not yet',
      })
    }
  }
  ctx.out.data({ items: rows }, () =>
    rows.length === 0
      ? 'No integration has an address for updates yet.'
      : renderTable(rows, [
          { header: 'Integration', value: r => r.integration },
          { header: 'Connection', value: r => neutralise(r.name) },
          { header: 'Address', value: r => r.address },
          { header: 'Updates', value: r => r.sending },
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

/**
 * `integrations settings <integrationId> [name=value …]`: the integration's settings, or a change to
 * those named (an empty value clears one). Changing the one its key is for removes the keys already
 * given, as in Settings, and says so. An admin's action: the server refuses anyone else.
 */
export async function runIntegrationsSettings(
  ctx: CommandContext,
  integrationId: string,
  changes: readonly string[] = []
): Promise<void> {
  const client = requireClient(ctx)
  const { data: overview } = await callRoute(client, getIntegrationOverviewRoute, {})
  const item = overview.items.find(i => i.integration.id === integrationId)
  if (!item) {
    throw new CliError(`No integration called ${neutralise(integrationId)}`, {
      hint: `Run \`${ctx.binName} integrations status\` to see them all.`,
    })
  }
  const title = neutralise(item.integration.title)
  const form = item.settingsForm
  if (!form) throw new CliError(`${title} has no settings you can change`)

  const settings: Record<string, unknown> = { ...item.installation?.settings }
  for (const change of changes) {
    const [, name = '', value = ''] = /^([^=]+)=(.*)$/s.exec(change) ?? []
    const field = form.fields.find(f => f.name === name)
    if (!field) {
      throw new CliError(`"${neutralise(change)}" is not a setting of ${title}, as name=value`, {
        hint: `Its settings: ${form.fields.map(f => f.name).join(', ')}`,
      })
    }
    if (field.kind === 'choice' && !field.options.some(o => o.value === value)) {
      throw new CliError(`${neutralise(field.label)} is one of the values it lists`, {
        hint: field.options.map(o => o.value).join(', '),
      })
    }
    if (value.trim()) settings[name] = value.trim()
    else delete settings[name]
  }
  if (changes.length === 0) {
    ctx.out.data({ settings: form }, () =>
      renderTable(
        [...form.fields],
        [
          { header: 'Name', value: f => f.name },
          { header: 'Setting', value: f => neutralise(f.label) },
          { header: 'Value', value: f => neutralise(form.values[f.name] ?? 'Not set') },
          {
            header: 'Choices',
            value: f => (f.kind === 'choice' ? f.options.map(o => o.value).join(', ') : ''),
          },
        ]
      )
    )
    return
  }
  const { raw } = await callRoute(client, updateIntegrationInstallationRoute, {
    params: { integrationId },
    body: { settings },
  })
  const follows = form.keyFollows
  const moved =
    follows !== undefined &&
    form.values[follows] !== undefined &&
    settings[follows] !== form.values[follows]
  ctx.out.data(raw, () =>
    [
      `Saved the settings of ${title}`,
      ...(moved ? ['Every key already given for it was removed. Connect it with a new one.'] : []),
    ].join('\n')
  )
}

interface ConnectOptions {
  owner?: 'org' | 'user'
  /** A file holding the key. Without it the key is read from standard input. */
  keyFile?: string
  /** Turn the integration on for the organisation when it is off. */
  enable?: boolean
  /** Where the key comes from when there is no file: standard input unless a test says. */
  readStdin?: () => Promise<string>
  /** True when standard input is a terminal (the key would be typed and echoed). */
  stdinIsTerminal?: boolean
}

async function readProcessStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * `integrations connect <integrationId> [--owner org|user] [--key-file <path>] [--enable]`: connect
 * an API-key integration. The integration must be on for the organisation: `--enable` turns it on
 * (an admin's action, as in Settings), and without it the command stops and says it is off.
 */
export async function runIntegrationsConnect(
  ctx: CommandContext,
  integrationId: string,
  options: ConnectOptions = {}
): Promise<void> {
  const owner = options.owner ?? 'org'
  if (owner !== 'org' && owner !== 'user') throw new CliError('--owner is org or user')
  if (!integrationId) {
    throw new CliError(`Give the integration: ${ctx.binName} integrations connect <integrationId>`)
  }
  const client = requireClient(ctx)
  const { data: overview } = await callRoute(client, getIntegrationOverviewRoute, {})
  const item = overview.items.find(i => i.integration.id === integrationId)
  if (!item) {
    throw new CliError(`No integration called ${neutralise(integrationId)}`, {
      hint: `Run \`${ctx.binName} integrations status\` to see them all.`,
    })
  }
  const { integration } = item
  if (!integration.auth.includes('api_key')) {
    throw new CliError(`${neutralise(integration.title)} does not connect with an API key`, {
      hint: 'Connect it in Settings, under Integrations.',
    })
  }
  if (!integration.available) {
    throw new CliError(`${neutralise(integration.title)} is not set up by the operator of this app`)
  }
  if (item.needsSetting) {
    throw new CliError(
      `Choose "${neutralise(item.needsSetting)}" for ${neutralise(integration.title)} first`,
      { hint: `Run \`${ctx.binName} integrations settings ${neutralise(integrationId)}\`.` }
    )
  }
  const fields = integration.credentialFields
  const field = fields[0]
  if (!field || fields.length !== 1) {
    throw new CliError(
      `${neutralise(integration.title)} asks for ${fields.length} fields, which a single key cannot fill`,
      { hint: 'Connect it in Settings, under Integrations.' }
    )
  }
  const turnedOn = Boolean(item.installation?.enabled)
  if (!turnedOn && !options.enable) {
    throw new CliError(`${neutralise(integration.title)} is off for your organisation`, {
      hint: `Add --enable to turn it on and connect: ${ctx.binName} integrations connect ${neutralise(integrationId)} --enable`,
    })
  }

  let raw: string
  if (options.keyFile) {
    try {
      raw = await readFile(options.keyFile, 'utf8')
    } catch {
      throw new CliError(`Cannot read the key file ${neutralise(options.keyFile)}`)
    }
  } else {
    if (options.stdinIsTerminal ?? process.stdin.isTTY) {
      throw new CliError('Give the key on standard input or with --key-file <path>', {
        hint: `For example: pbpaste | ${ctx.binName} integrations connect ${neutralise(integrationId)}`,
      })
    }
    raw = await (options.readStdin ?? readProcessStdin)()
  }
  const key = raw.replace(/\r?\n$/, '')
  if (!key.trim()) throw new CliError('The key is empty')

  if (!turnedOn) {
    await callRoute(client, updateIntegrationInstallationRoute, {
      params: { integrationId },
      body: { enabled: true },
    })
    ctx.log.info(`Turned ${neutralise(integration.title)} on for your organisation.`)
  }
  const { data, raw: body } = await callRoute(client, startIntegrationConnectionRoute, {
    params: { integrationId },
    body: { method: 'api_key', owner, fields: { [field.name]: key } },
  })
  if (data.kind !== 'connected') {
    throw new CliError('The server asked for a browser sign-in, which an API key does not need')
  }
  const { connection } = data
  ctx.out.data(body, () =>
    [
      `Connected ${neutralise(integration.title)} for ${owner === 'org' ? 'your organisation' : 'you'}`,
      `  Connection  ${connection.id}`,
      `  Status      ${word(connection.state)}`,
    ].join('\n')
  )
}
